/**
 * eTimeTrack Lite (eSSL) Web API helpers for the attendance-sync Edge Function.
 * This mirrors attendance-bridge/src/essl-client.js and transactions-parser.js, so the
 * cloud sync and the office bridge read the server the same way. Keep the two in step.
 */

/** One punch row, in the shape attendance_ingest_batch expects. */
export type Punch = {
  device_user_id: string
  punched_at: string
  punch_state: null
  verify_mode: null
  raw: { line: string }
}

/** Connection settings for one eTimeTrack Lite server. */
export type EsslConfig = {
  baseUrl: string
  user: string
  password: string
  strDataList: string
}

const SOAP_ACTION = '"http://tempuri.org/GetTransactionsLog"'
const REQUEST_TIMEOUT_MS = 30000

// The vendor document names the date elements two ways; the schema name is tried first
const DATE_ELEMENT_STYLES = [
  { fromTag: "FromDateTime", toTag: "ToDateTime" },
  { fromTag: "FromDate", toTag: "ToDate" },
]

// The server always sends this line with the record count, e.g. "Logs Count:63"
const COUNT_PATTERN = /Logs Count:\s*(\d+)/i
// Strict shape check so a bad row fails the whole batch instead of storing a wrong time
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

/**
 * Escapes characters that would break the SOAP body.
 * @param value - Text to embed in XML
 * @returns XML-safe text
 */
function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

/**
 * Reverses the XML entities the server may use in text nodes.
 * @param text - Raw element text
 * @returns Decoded text
 */
function xmlUnescape(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

/**
 * Reads one element's text from the envelope. A self-closing tag is an empty value.
 * @param xml - Full SOAP envelope
 * @param tag - Element name without brackets
 * @returns Decoded text, or null when the element is missing
 */
function extractElement(xml: string, tag: string): string | null {
  if (new RegExp(`<${tag}\\s*/>`).test(xml)) {
    return ""
  }
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))
  return match ? xmlUnescape(match[1]) : null
}

/**
 * Formats a Date as the server's "yyyy/MM/dd HH:mm" in IST. The device clocks and the
 * server run on IST, so the query window is built in IST rather than UTC.
 * @param date - Instant to format
 * @returns Window boundary string
 */
export function formatEsslTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? ""
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`
}

/**
 * Builds the GetTransactionsLog SOAP envelope.
 * @param p - Window, device, login, and the date element names to use
 * @returns XML request body
 */
export function buildTransactionsLogEnvelope(p: {
  from: string
  to: string
  fromTag: string
  toTag: string
  serial: string
  user: string
  password: string
  strDataList: string
}): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetTransactionsLog xmlns="http://tempuri.org/">
      <${p.fromTag}>${xmlEscape(p.from)}</${p.fromTag}>
      <${p.toTag}>${xmlEscape(p.to)}</${p.toTag}>
      <SerialNumber>${xmlEscape(p.serial)}</SerialNumber>
      <UserName>${xmlEscape(p.user)}</UserName>
      <UserPassword>${xmlEscape(p.password)}</UserPassword>
      <strDataList>${xmlEscape(p.strDataList)}</strDataList>
    </GetTransactionsLog>
  </soap:Body>
</soap:Envelope>`
}

/**
 * Detects the login rejection. It arrives as HTTP 200 with "Unathorised User" (vendor spelling).
 * @param text - Raw SOAP response
 * @returns True when the API login was rejected
 */
export function isAuthFailure(text: string): boolean {
  return /<GetTransactionsLogResult>[^<]*(unauthori[sz]ed|unathori[sz]ed|authentication)[^<]*<\/GetTransactionsLogResult>/i.test(
    text,
  )
}

/**
 * Fetches the raw GetTransactionsLog response for one device and window.
 * A login rejection stops at once, because the date-element style cannot fix it.
 * @param config - Server URL and login
 * @param serial - Device serial number
 * @param from - Window start in "yyyy/MM/dd HH:mm" IST
 * @param to - Window end in the same format
 * @returns Raw SOAP response text
 * @throws When the login is rejected or every date-element style fails
 */
export async function fetchTransactionsRaw(
  config: EsslConfig,
  serial: string,
  from: string,
  to: string,
): Promise<string> {
  const endpoint = `${config.baseUrl.replace(/\/$/, "")}/iclock/WebAPIService.asmx`
  let lastText = ""

  for (const style of DATE_ELEMENT_STYLES) {
    const body = buildTransactionsLogEnvelope({
      from,
      to,
      serial,
      user: config.user,
      password: config.password,
      strDataList: config.strDataList,
      ...style,
    })

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: SOAP_ACTION,
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await res.text()

    if (res.status === 200 && isAuthFailure(text)) {
      throw new Error("eTimeTrack Lite rejected the API login (Unathorised User).")
    }
    if (res.status === 200 && !text.includes("Fault")) {
      return text
    }
    lastText = text
  }

  throw new Error(
    `eTimeTrack Lite rejected GetTransactionsLog for ${serial}: ${lastText.slice(0, 300)}`,
  )
}

/**
 * Converts a GetTransactionsLog response into punch rows.
 * The layout is "Logs Count:N" plus one tab-separated record per line. The count is checked
 * so a cut-off reply can't pass as complete, and an empty window is zero records.
 * @param rawSoap - Full SOAP envelope text
 * @returns Punch rows with times in IST (+05:30)
 * @throws When the result is not a count line, a row is malformed, or the count is wrong
 */
export function parseTransactionsLog(rawSoap: string): Punch[] {
  const result = extractElement(rawSoap, "GetTransactionsLogResult")
  if (result === null) {
    throw new Error("Response has no GetTransactionsLogResult element")
  }

  // An empty window: empty result with "Blank" in strDataList and no count line
  const listText = (extractElement(rawSoap, "strDataList") ?? "").trim()
  if (result.trim() === "" && listText === "Blank") {
    return []
  }

  // Anything else that isn't a count line (such as a rejection) is not data
  const countMatch = result.match(COUNT_PATTERN)
  if (!countMatch) {
    throw new Error(`Unexpected GetTransactionsLogResult: "${result.slice(0, 120)}"`)
  }
  const expected = Number(countMatch[1])

  const list = extractElement(rawSoap, "strDataList") ?? ""
  const lines = list
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const punches = lines.map((line, index) => {
    const [userId, dateTime] = line.split("\t").map((field) => field.trim())
    if (!userId || !DATETIME_PATTERN.test(dateTime ?? "")) {
      throw new Error(`Malformed transaction record at row ${index + 1}: "${line}"`)
    }
    return {
      device_user_id: userId,
      punched_at: `${dateTime.replace(" ", "T")}+05:30`,
      punch_state: null,
      verify_mode: null,
      raw: { line },
    }
  })

  if (punches.length !== expected) {
    throw new Error(
      `Record count mismatch: server reported ${expected}, parsed ${punches.length}`,
    )
  }
  return punches
}

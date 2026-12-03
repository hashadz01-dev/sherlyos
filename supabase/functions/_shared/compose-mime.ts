/**
 * Builds the RFC 5322 / MIME message the gmail-inbox Edge Function sends through Gmail.
 * Pure functions only (no Deno or browser APIs beyond btoa/TextEncoder), so the same file is
 * unit tested in Node and runs unchanged inside the Edge Function.
 *
 * No From or Date header is written on purpose: Gmail fills both in from the signed-in mailbox,
 * so a caller can never send as someone else.
 */

export type ComposeAttachment = {
  filename: string
  mimeType: string
  /** Standard base64 (not base64url), as produced by FileReader/btoa in the browser. */
  data: string
}

export type ComposeMessage = {
  to: string[]
  cc: string[]
  subject: string
  /** Plain-text body. Line breaks are normalised to CRLF. */
  text: string
  attachments: ComposeAttachment[]
}

/** Gmail accepts up to 35 MB on the upload endpoint; stay well inside it. */
export const MAX_COMPOSE_ATTACHMENT_BYTES = 10_000_000
export const MAX_COMPOSE_RECIPIENTS = 20
export const MAX_COMPOSE_ATTACHMENTS = 10

/** Deliberately plain: name@domain.tld with no spaces, quotes, angle brackets or separators. */
const ADDRESS_PATTERN = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/

/**
 * Split a typed recipient list (commas, semicolons or new lines) into valid and invalid entries.
 * Duplicates are dropped (case-insensitive) so one person is never addressed twice.
 */
export function parseAddressList(raw: string) {
  const valid: string[] = []
  const invalid: string[] = []
  const seen = new Set<string>()
  for (const part of raw.split(/[,;\n]+/)) {
    const address = part.trim()
    if (!address) continue
    if (!ADDRESS_PATTERN.test(address) || address.length > 320) {
      invalid.push(address)
      continue
    }
    const key = address.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    valid.push(address)
  }
  return { valid, invalid }
}

/** base64 of a UTF-8 string, safe for large inputs (btoa alone breaks on non-Latin-1 text). */
function utf8ToBase64(value: string) {
  const bytes = new TextEncoder().encode(value)
  let binary = ""
  // Chunked so String.fromCharCode never receives an argument list large enough to overflow the stack.
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

/** Wrap base64 at 76 characters per line, as MIME requires. */
function wrapBase64(base64: string) {
  return base64.replace(/(.{76})/g, "$1\r\n").replace(/\r\n$/, "")
}

/** Header values must stay on one line, or a caller could inject extra headers. */
function singleLine(value: string) {
  return value.replace(/[\r\n]+/g, " ").trim()
}

/**
 * Encode a header value. Pure ASCII is left alone. Anything else becomes RFC 2047 encoded-words,
 * split by code point so no word passes 75 characters and no character is cut in half.
 */
export function encodeHeaderValue(value: string) {
  const clean = singleLine(value)
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(clean)) return clean
  const words: string[] = []
  let chunk = ""
  for (const char of clean) {
    // 45 source bytes encode to 60 base64 characters, leaving room for the =?UTF-8?B?...?= wrapper.
    if (new TextEncoder().encode(chunk + char).length > 45) {
      words.push(`=?UTF-8?B?${utf8ToBase64(chunk)}?=`)
      chunk = ""
    }
    chunk += char
  }
  if (chunk) words.push(`=?UTF-8?B?${utf8ToBase64(chunk)}?=`)
  return words.join("\r\n ")
}

/** A safe file name: no path parts, quotes or control characters. */
export function safeFilename(name: string) {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim()
  return (cleaned || "attachment").slice(0, 150)
}

/** Content-Type values are echoed into a header, so only a conventional type/subtype is allowed. */
function safeMimeType(value: string) {
  return /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(value)
    ? value.toLowerCase()
    : "application/octet-stream"
}

/** True when the string is canonical-looking standard base64 (whitespace is ignored). */
export function isBase64(value: string) {
  const compact = value.replace(/\s+/g, "")
  return compact.length > 0 && compact.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)
}

/** Decoded byte size of a base64 string, without decoding it. */
export function base64ByteLength(value: string) {
  const compact = value.replace(/\s+/g, "")
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0
  return Math.floor((compact.length * 3) / 4) - padding
}

/** Quote-safe ASCII fallback plus RFC 2231 UTF-8 form, so every mail client shows the real name. */
function dispositionFilename(name: string) {
  const clean = safeFilename(name)
  // eslint-disable-next-line no-control-regex
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_")
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`
}

/** Build the complete message. `boundary` is injectable so tests can compare exact output. */
export function buildMimeMessage(
  message: ComposeMessage,
  boundary = `sherlys_${crypto.randomUUID().replace(/-/g, "")}`,
) {
  const headers = [
    `To: ${message.to.map(singleLine).join(", ")}`,
    ...(message.cc.length > 0 ? [`Cc: ${message.cc.map(singleLine).join(", ")}`] : []),
    `Subject: ${encodeHeaderValue(message.subject)}`,
    "MIME-Version: 1.0",
  ]

  const bodyText = message.text.replace(/\r\n|\r|\n/g, "\r\n")
  const textPart = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(utf8ToBase64(bodyText)),
  ]

  if (message.attachments.length === 0) {
    return [...headers, ...textPart].join("\r\n")
  }

  const parts = [
    `--${boundary}`,
    ...textPart,
    ...message.attachments.flatMap((attachment) => [
      `--${boundary}`,
      `Content-Type: ${safeMimeType(attachment.mimeType)}`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; ${dispositionFilename(attachment.filename)}`,
      "",
      wrapBase64(attachment.data.replace(/\s+/g, "")),
    ]),
    `--${boundary}--`,
  ]
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    ...parts,
  ].join("\r\n")
}

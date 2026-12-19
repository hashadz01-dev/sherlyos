/**
 * Read purchase-order fields from plain text.
 * The text comes from a PDF, spreadsheet, Word file, or a photo read by OCR.
 * No paid model is called. Missing values stay null so Accounts can fill them in review.
 */
import { normalizePoExtract, type PoExtract, type PoLineExtract } from "./po-schema.ts"

const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]\b/gi
const UNITS = "cases?|cs|ctns?|cartons?|boxes|box|nos|pcs?|pieces?|packs?|ea|each|kg|g|ltr|l"
const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
}

function firstMatch(text: string, pattern: RegExp) {
  const match = text.match(pattern)
  return match?.[1]?.trim() || null
}

function money(value: string | undefined | null) {
  if (!value) return null
  const parsed = Number(value.replace(/,/g, ""))
  return Number.isFinite(parsed) ? parsed : null
}

/** Indian PO dates arrive as 03-DEC-2026 or 03/12/2026. Store YYYY-MM-DD. */
function toIsoDate(raw: string | null) {
  if (!raw) return null
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (iso) return raw
  const named = raw.match(/^(\d{1,2})[\/.\-\s]([A-Za-z]{3,9})[\/.\-\s](\d{2,4})$/)
  if (named) {
    const month = MONTHS[named[2].slice(0, 3).toLowerCase()]
    if (!month) return null
    const year = named[3].length === 2 ? `20${named[3]}` : named[3]
    return `${year}-${month}-${named[1].padStart(2, "0")}`
  }
  const numeric = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/)
  if (!numeric) return null
  const year = numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]
  return `${year}-${numeric[2].padStart(2, "0")}-${numeric[1].padStart(2, "0")}`
}

function labeledDate(text: string, label: RegExp) {
  const match = text.match(
    new RegExp(
      `${label.source}\\s*[:;\\-]?\\s*(\\d{1,2}[\\/.\\-\\s][A-Za-z]{3,9}[\\/.\\-\\s]\\d{2,4}|\\d{1,2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2})`,
      "i",
    ),
  )
  return toIsoDate(match?.[1] ?? null)
}

/**
 * WhatsApp OCR often drops the decimal point on rupee amounts.
 * A 6+ digit integer next to other amounts that still have paise is read as rupees and paise.
 */
function restorePaise(raw: string | null, pageHasPaise: boolean) {
  const value = money(raw)
  if (value == null || !raw || raw.includes(".") || raw.includes(",") || !pageHasPaise) return value
  const digits = raw.replace(/\D/g, "")
  if (digits.length < 6) return value
  return value / 100
}

/** A product line has a name and a quantity. Header and total rows are left out. */
function parseLine(raw: string, lineNo: number): PoLineExtract | null {
  const line = raw.replace(/\s+/g, " ").trim()
  if (line.length < 4) return null
  if (/^(purchase\s*order|po\s*(no|number)|gstin|total|grand\s*total|sub\s*total|buyer|supplier|date|qty|quantity|description|item)\b/i.test(line)) {
    return null
  }

  const coded = line.match(
    new RegExp(
      `^(?:\\d+[.)]\\s*)?(?:([A-Z0-9][A-Z0-9\\-\\/]{2,})\\s+)?(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s*(${UNITS})?\\b(?:\\s+(\\d+(?:\\.\\d+)?))?(?:\\s+(\\d+(?:\\.\\d+)?))?$`,
      "i",
    ),
  )
  if (!coded) return null
  const description = coded[2]?.trim() ?? ""
  if (!readableDescription(description)) return null
  return {
    line_no: lineNo,
    buyer_item_code: coded[1] && /[A-Z]/i.test(coded[1]) ? coded[1] : null,
    ean: description.match(/\b\d{8,14}\b/)?.[0] ?? null,
    hsn: null,
    description,
    quantity: money(coded[3]),
    uom_raw: coded[4] ?? null,
    units_per_pack: null,
    rate: money(coded[5]),
    amount: money(coded[6]),
  }
}

/** OCR noise is mostly symbols. A purchase line needs a real product name. */
function readableDescription(value: string) {
  const letters = value.match(/[A-Za-z]/g)?.length ?? 0
  return letters >= 8 && letters / Math.max(value.length, 1) >= 0.45
}

function nameBits(line: string) {
  return line
    .replace(/\b(?:sgst|cgst|igst)\b.*$/i, " ")
    .replace(/\b\d{5,}\b/g, " ")
    .replace(/\b\d+\.\d+\b/g, " ")
    .replace(/[^A-Za-z0-9+./ -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function isQuantityRow(line: string) {
  return /\b(EA|CS|NOS|PCS)\s+\d+(?:\.\d+)?/i.test(line)
}

/** A new item starts with its serial number and the product name. */
function startsNextItem(line: string) {
  return /^\s*\d+\s+/.test(line) && /[A-Za-z]{3,}/.test(line)
}

/**
 * Collect the product name printed above the quantity row, on it, and just below it.
 * Tax rows and the next item's name are left out.
 */
function tableDescription(rows: string[], index: number, quantity: string) {
  const bits: string[] = []
  for (let back = index - 1; back >= 0 && back >= index - 3; back -= 1) {
    const line = rows[back] ?? ""
    if (isQuantityRow(line)) break
    const name = nameBits(line)
    if (/[A-Za-z]{3,}/.test(name) && !/^(purchase|billing|shipping|supplier|total|status|tax)\b/i.test(name)) {
      bits.unshift(name)
      break
    }
  }
  const own = nameBits(rows[index] ?? "")
    .replace(/\b(?:EA|CS|NOS|PCS)\b/gi, "")
    .replace(new RegExp(`\\b${quantity.replace(".", "\\.")}\\b`), "")
    .replace(/\s+/g, " ")
    .trim()
  if (/[A-Za-z]{3,}/.test(own)) bits.push(own)
  const next = rows[index + 1] ?? ""
  if (next && !isQuantityRow(next) && !startsNextItem(next) && !/^total\b/i.test(next.trim())) {
    const name = nameBits(next)
    if (/[A-Za-z]{3,}/.test(name)) bits.push(name)
  }
  return bits
    .join(" ")
    .replace(/(?:^|\s)\.\d+/g, " ")
    .replace(/^\d+\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Retail PO tables print the product name above and below the quantity row.
 * The quantity sits just before EA, and the line amount is the last rupee value.
 */
function parseTableLines(text: string, pageHasPaise: boolean): PoLineExtract[] {
  const rows = text.split(/\r?\n/)
  const lines: PoLineExtract[] = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? ""
    const qty = row.match(/\b(EA|CS|NOS|PCS)\s+(\d+(?:\.\d+)?)/i)
    if (!qty) continue
    const description = tableDescription(rows, index, qty[2])
    if (!readableDescription(description)) continue
    const amounts = Array.from(row.matchAll(/\b(\d+\.\d+|\d{6,})\b/g), (match) => match[1])
    const amountRaw = amounts.at(-1) ?? null
    const codes = Array.from(`${rows[index - 1] ?? ""} ${row}`.matchAll(/\b(\d{8,9})\b/g), (match) => match[1])
    const ean = row.match(/\b(\d{12,14})\b/)?.[1] ?? null
    lines.push({
      line_no: lines.length + 1,
      buyer_item_code: codes.find((code) => code.startsWith("1000")) ?? codes[0] ?? null,
      ean,
      hsn: row.match(/\b(\d{8})\b/)?.[1] ?? null,
      description,
    quantity: money(qty[2]),
    // Keep the printed token so a lost decimal can be restored later. 1080.0 must stay 1080.
    uom_raw: qty[2].includes(".") ? `${qty[1].toUpperCase()}|decimal` : qty[1].toUpperCase(),
      units_per_pack: null,
      rate: null,
      amount: restorePaise(amountRaw, pageHasPaise),
    })
  }
  return lines
}

/** If every bare quantity is ten times the printed total, the decimal point was lost. */
function restoreQuantities(lines: PoLineExtract[], text: string) {
  const total = money(firstMatch(text, /total\s*q(?:ty|uantity)\s*[:\-]?\s*([\d,.]+)/i))
  const cleaned = lines.map((line) => ({
    ...line,
    uom_raw: line.uom_raw?.replace(/\|decimal$/, "") ?? null,
  }))
  if (!total || lines.length === 0) return cleaned
  const sum = lines.reduce((acc, line) => acc + (line.quantity ?? 0), 0)
  if (Math.abs(sum - total) <= 1) return cleaned
  // Divide only the quantities whose OCR token had no decimal point.
  const adjusted = lines.reduce((acc, line) => {
    const keptDecimal = line.uom_raw?.includes("|decimal")
    const quantity = line.quantity ?? 0
    return acc + (keptDecimal ? quantity : quantity / 10)
  }, 0)
  if (Math.abs(adjusted - total) > 1) return cleaned
  return lines.map((line) => {
    const keptDecimal = line.uom_raw?.includes("|decimal")
    return {
      ...line,
      uom_raw: line.uom_raw?.replace(/\|decimal$/, "") ?? null,
      quantity: keptDecimal || line.quantity == null ? line.quantity : line.quantity / 10,
    }
  })
}

function buyerName(text: string) {
  const labeled = firstMatch(text, /(?:buyer|bill\s*to|customer|shop|store)\s*[:\-]\s*([^\n]{2,80})/i)
  if (labeled) return labeled
  const company = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find((line) => /[A-Za-z]{3,}/.test(line) && /\b(?:private\s+limited|pvt\.?\s*ltd\.?|limited)\b/i.test(line))
  return company?.replace(/^[^A-Za-z]+/, "").trim() ?? null
}

/** Turn OCR or document text into the same extract shape the review screen already stores. */
export function extractPurchaseOrderFromText(
  raw: string,
  hints: { subject?: string; filename?: string } = {},
): PoExtract {
  const text = raw.replace(/\u00a0/g, " ").trim()
  // The filename is only a hint that this is a PO. A WhatsApp date in the name is not the PO date.
  const haystack = `${hints.subject ?? ""}\n${text}`
  const pageHasPaise = /\d+\.\d{1,2}\b/.test(text)
  const gstins = Array.from(text.matchAll(GSTIN), (match) => match[0].toUpperCase())
  const labeledGstin = firstMatch(text, /(?:more\s+)?gstin(?:\s*number)?\s*[:\-]?\s*([0-9A-Z]{15})/i)
  const tableLines = parseTableLines(text, pageHasPaise)
  const simpleLines: PoLineExtract[] = []
  if (tableLines.length === 0) {
    for (const row of text.split(/\r?\n/)) {
      const parsed = parseLine(row, simpleLines.length + 1)
      if (parsed) simpleLines.push(parsed)
    }
  }
  const lines = restoreQuantities(tableLines.length > 0 ? tableLines : simpleLines, text)
  const grandRaw = firstMatch(text, /grand\s*t[oa]u?t?a?l?\s*(?:\(\s*inr\s*\))?\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i)

  const looksLikePo =
    /\bpurchase[\s_-]*orders?\b/i.test(haystack) ||
    /\b(?:p\.?\s*o\.?)\s*(?:no\.?|number|#)\b/i.test(haystack) ||
    lines.length > 0

  const letters = text.match(/[A-Za-z]/g)?.length ?? 0

  return normalizePoExtract({
    is_purchase_order: looksLikePo && text.length >= 8 && letters >= 12,
    legibility: letters < 12 ? "unreadable" : lines.length > 0 ? "good" : "partial",
    po_number:
      firstMatch(haystack, /(?:purchase\s*order|p\.?\s*o\.?)\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/]{1,30})/i) ??
      firstMatch(haystack, /\bPO[\s\-]*([0-9][A-Z0-9\-\/]{1,30})/i),
    po_date: labeledDate(text, /(?:po\s*date|order\s*date)/) ?? labeledDate(text, /\bdate\b/),
    delivery_date: labeledDate(text, /(?:delivery(?:\s*date)?|deliver(?:y)?\s*date|required\s*by)/),
    expiry_date: labeledDate(text, /(?:expiry(?:\s*date)?|valid(?:ity)?(?:\s*till|\s*until)?)/),
    buyer_name: buyerName(text),
    buyer_gstin: labeledGstin?.toUpperCase() ?? gstins[0] ?? null,
    buyer_email: firstMatch(text, /\b([A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,})\b/i),
    shipping_address: firstMatch(text, /(?:ship\s*to|deliver(?:y)?\s*to|shipping\s*address)\s*[:\-]\s*([^\n]{4,160})/i),
    supplier_gstin: gstins.find((gstin) => gstin !== (labeledGstin?.toUpperCase() ?? gstins[0])) ?? null,
    grand_total: restorePaise(grandRaw, pageHasPaise),
    lines,
    warnings: lines.length === 0 ? ["No product lines were found in the file text."] : [],
  })
}

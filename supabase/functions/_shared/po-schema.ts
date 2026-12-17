/**
 * Purchase-order extraction schema and normalisation.
 * Gemini fills this shape; SherlysOS then matches shops, products, and cases.
 * Plain TypeScript so the Edge Function and Vitest run the same code.
 */

export const PO_SCHEMA_VERSION = 1
export const SHERLYS_GSTIN = "32ADUPT5554F1Z4"

export type PoLineExtract = {
  line_no: number
  buyer_item_code: string | null
  ean: string | null
  hsn: string | null
  description: string
  quantity: number | null
  uom_raw: string | null
  units_per_pack: number | null
  rate: number | null
  amount: number | null
}

export type PoExtract = {
  is_purchase_order: boolean
  legibility: "good" | "partial" | "unreadable"
  po_number: string | null
  po_date: string | null
  delivery_date: string | null
  expiry_date: string | null
  buyer_name: string | null
  buyer_gstin: string | null
  buyer_email: string | null
  shipping_address: string | null
  supplier_gstin: string | null
  grand_total: number | null
  lines: PoLineExtract[]
  warnings: string[]
}

/**
 * Gemini structured-output schema.
 * Optional fields stay off `required` so a missing print value can be omitted.
 */
export const PO_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    is_purchase_order: { type: "boolean" },
    legibility: { type: "string", enum: ["good", "partial", "unreadable"] },
    po_number: { type: "string" },
    po_date: { type: "string" },
    delivery_date: { type: "string" },
    expiry_date: { type: "string" },
    buyer_name: { type: "string" },
    buyer_gstin: { type: "string" },
    buyer_email: { type: "string" },
    shipping_address: { type: "string" },
    supplier_gstin: { type: "string" },
    grand_total: { type: "number" },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          line_no: { type: "integer" },
          buyer_item_code: { type: "string" },
          ean: { type: "string" },
          hsn: { type: "string" },
          description: { type: "string" },
          quantity: { type: "number" },
          uom_raw: { type: "string" },
          units_per_pack: { type: "number" },
          rate: { type: "number" },
          amount: { type: "number" },
        },
        required: ["line_no", "description"],
      },
    },
    warnings: { type: "array", items: { type: "string" } },
  },
  required: ["is_purchase_order", "legibility", "lines"],
} as const

function asText(value: unknown) {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed === "" ? null : trimmed
}

function asNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/,/g, ""))
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function asGstin(value: unknown) {
  const text = asText(value)
  return text ? text.replace(/\s+/g, "").toUpperCase() : null
}

/** Turn a model payload into a stable extract, dropping empty lines. */
export function normalizePoExtract(raw: unknown): PoExtract {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const legibilityRaw = asText(source.legibility)?.toLowerCase()
  const legibility =
    legibilityRaw === "partial" || legibilityRaw === "unreadable" ? legibilityRaw : "good"
  const linesIn = Array.isArray(source.lines) ? source.lines : []
  const lines: PoLineExtract[] = []

  linesIn.forEach((item, index) => {
    if (!item || typeof item !== "object") return
    const line = item as Record<string, unknown>
    const description = asText(line.description)
    if (!description) return
    lines.push({
      line_no: asNumber(line.line_no) ?? index + 1,
      buyer_item_code: asText(line.buyer_item_code),
      ean: asText(line.ean),
      hsn: asText(line.hsn),
      description,
      quantity: asNumber(line.quantity),
      uom_raw: asText(line.uom_raw),
      units_per_pack: asNumber(line.units_per_pack),
      rate: asNumber(line.rate),
      amount: asNumber(line.amount),
    })
  })

  return {
    is_purchase_order: source.is_purchase_order === true,
    legibility,
    po_number: asText(source.po_number),
    po_date: asText(source.po_date),
    delivery_date: asText(source.delivery_date),
    expiry_date: asText(source.expiry_date),
    buyer_name: asText(source.buyer_name),
    buyer_gstin: asGstin(source.buyer_gstin),
    buyer_email: asText(source.buyer_email)?.toLowerCase() ?? null,
    shipping_address: asText(source.shipping_address),
    supplier_gstin: asGstin(source.supplier_gstin),
    grand_total: asNumber(source.grand_total),
    lines,
    warnings: Array.isArray(source.warnings)
      ? source.warnings.filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : [],
  }
}

export const PO_EXTRACT_PROMPT = `You extract Indian retail purchase orders sent to Sherlys Distributors And Agents.
Sherlys is always the supplier. Supplier GSTIN is ${SHERLYS_GSTIN}. The buyer is the shop or chain that issued the PO.
Copy numbers exactly as printed. Do not invent missing values; use null.
Keep the buyer's item code and EAN verbatim. Keep dates as printed.
quantity is the ordered quantity. uom_raw is the printed unit such as EA, CAR, CAR=20EA, CS, NOS.
units_per_pack is the pack size when printed, for example 20 in CAR=20EA.
If the file is not a purchase order, set is_purchase_order false and lines to [].
If the photo is too blurry to read, set legibility to unreadable.`

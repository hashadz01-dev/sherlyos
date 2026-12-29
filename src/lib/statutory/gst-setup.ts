/**
 * GST setup: HSN codes, GST rates, and shop states filled in many at a time.
 * The server keeps versions and approvals; nothing here suggests a code or a rate.
 */
import { callRpc } from "@/lib/masters/api"

export const gstSetupKey = ["statutory-gst-setup"] as const

export type GstSetupStatus = "missing" | "waiting" | "approved"

export type GstSetupProduct = {
  id: string
  sku: string
  name: string
  hsn: string | null
  gst_rate: number | string | null
  status: GstSetupStatus
}

export type GstSetupShop = {
  id: string
  name: string
  address: string | null
  state_code: string | null
  gstin: string | null
  status: GstSetupStatus
}

export type GstSetup = {
  business_code: string | null
  seller_ready: boolean
  pricing: {
    value: "inclusive" | "exclusive"
    status: GstSetupStatus
  } | null
  /** Records Accounts sent that Admin has not approved yet. */
  waiting: number
  products: GstSetupProduct[]
  shops: GstSetupShop[]
}

export type GstSetupChanges = {
  effectiveFrom: string
  pricesIncludeGst: boolean | null
  products: { product_id: string; hsn: string; gst_rate: string }[]
  shops: {
    shop_id: string
    address: string
    state_code: string
    gstin: string
  }[]
}

export const getGstSetup = () => callRpc<GstSetup>("get_gst_setup", {})

export const approveGstSetup = () => callRpc<GstSetup>("approve_gst_setup", {})

export const saveGstSetup = (changes: GstSetupChanges) =>
  callRpc<GstSetup>("save_gst_setup", {
    p_effective_from: changes.effectiveFrom,
    p_prices_include_gst: changes.pricesIncludeGst,
    p_products: changes.products,
    p_shops: changes.shops,
  })

/** 1 April of the current Indian financial year. */
export function financialYearStart(now = new Date()) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  })
    .format(now)
    .split("-")
    .map(Number)
  return `${month >= 4 ? year : year - 1}-04-01`
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "")

/**
 * Reads rows copied from Excel or Tally: product name or code, then HSN, then GST %.
 * Extra columns are ignored. Names must match exactly apart from case and punctuation,
 * so a similar product never receives the wrong code.
 */
export function readPastedGst(
  text: string,
  products: Pick<GstSetupProduct, "id" | "sku" | "name">[],
) {
  const byName = new Map<string, Set<string>>()
  for (const product of products) {
    for (const key of new Set([plain(product.sku), plain(product.name)])) {
      byName.set(key, (byName.get(key) ?? new Set()).add(product.id))
    }
  }
  const matched: { id: string; hsn: string; rate: string }[] = []
  const unmatched: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const cells = line
      .split(line.includes("\t") ? "\t" : ",")
      .map((cell) => cell.trim())
    const hsnAt = cells.findIndex(
      (cell, index) => index > 0 && /^\d{4,8}$/.test(cell),
    )
    const rate = cells
      .slice(hsnAt + 1)
      .map((cell) => /^(\d{1,2}(?:\.\d+)?)\s*%?$/.exec(cell)?.[1])
      .find(Boolean)
    const ids = cells
      .slice(0, Math.max(hsnAt, 0))
      .map((cell) => byName.get(plain(cell)))
      .find((found) => found?.size === 1)
    if (hsnAt > 0 && rate && ids) {
      matched.push({ id: [...ids][0], hsn: cells[hsnAt], rate })
    } else {
      unmatched.push(cells.filter(Boolean).join(" · "))
    }
  }
  return { matched, unmatched }
}

/** GST state codes, as printed at the start of a GSTIN. */
export const gstStates: [string, string][] = [
  ["32", "Kerala"],
  ["33", "Tamil Nadu"],
  ["29", "Karnataka"],
  ["35", "Andaman and Nicobar Islands"],
  ["37", "Andhra Pradesh"],
  ["12", "Arunachal Pradesh"],
  ["18", "Assam"],
  ["10", "Bihar"],
  ["04", "Chandigarh"],
  ["22", "Chhattisgarh"],
  ["26", "Dadra and Nagar Haveli and Daman and Diu"],
  ["07", "Delhi"],
  ["30", "Goa"],
  ["24", "Gujarat"],
  ["06", "Haryana"],
  ["02", "Himachal Pradesh"],
  ["01", "Jammu and Kashmir"],
  ["20", "Jharkhand"],
  ["38", "Ladakh"],
  ["31", "Lakshadweep"],
  ["23", "Madhya Pradesh"],
  ["27", "Maharashtra"],
  ["14", "Manipur"],
  ["17", "Meghalaya"],
  ["15", "Mizoram"],
  ["13", "Nagaland"],
  ["21", "Odisha"],
  ["34", "Puducherry"],
  ["03", "Punjab"],
  ["08", "Rajasthan"],
  ["11", "Sikkim"],
  ["36", "Telangana"],
  ["16", "Tripura"],
  ["09", "Uttar Pradesh"],
  ["05", "Uttarakhand"],
  ["19", "West Bengal"],
]

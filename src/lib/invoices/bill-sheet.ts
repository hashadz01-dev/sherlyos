/**
 * The bill layout Sherly's customers know from TallyPrime, as plain data.
 * The tax invoice and the delivery note both fill this in, and the page and
 * the PDF both draw it, so the two documents cannot drift apart.
 */
import type {
  ShopTaxIdentity,
  StatutorySellerIdentity,
} from "@/lib/statutory/api"

export type BillField = { label: string; value: string | null }

export type BillRow = {
  id: string
  serial: number
  name: string
  /** Small second line. The godown picks by SKU, so delivery notes print it. */
  detail?: string | null
  hsn: string | null
  gstRate: string | null
  shipped: string
  billed: string
  rate: string
  per: string
  amount: string
}

export type BillTaxSummary = {
  /** Empty when the whole bill is 0%, as Tally prints it. */
  kinds: string[]
  rows: {
    hsn: string
    taxable: string
    taxes: { rate: string; amount: string }[]
    total: string
  }[]
  totals: { taxable: string; taxes: string[]; total: string }
}

export type BillSheet = {
  title: string
  watermark: string | null
  numberLabel: string
  number: string | null
  reference: string | null
  dated: string
  seller: { name: string; lines: string[] }
  party: { name: string; lines: string[]; state: string | null }
  rows: BillRow[]
  /** GST and round-off lines between the goods and the total. */
  adjustments: { label: string; amount: string }[]
  totals: {
    shipped: string
    billed: string
    amount: string | null
    words: string | null
  }
  taxSummary: BillTaxSummary | null
  taxWords: string | null
  note: string | null
  pan: string | null
  bank: BillField[]
  paymentQr: string | null
  declaration: string
  signature: string
  footer: string
}

type Amount = number | string | null | undefined

export function toNumber(value: Amount) {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Indian digit grouping without a currency symbol. */
export function formatBillAmount(value: Amount) {
  if (value == null || value === "" || !Number.isFinite(Number(value)))
    return "—"
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))
}

/** "5 %", or null when no rate is approved. */
export function formatBillRate(value: Amount) {
  if (value == null || value === "" || !Number.isFinite(Number(value)))
    return null
  return `${Number(Number(value).toFixed(2))} %`
}

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")

/** Tally's short date in Indian time, such as 6-Oct-26. */
export function formatBillDate(value: string | null | undefined) {
  if (!value) return "—"
  // Business dates have no time; pinning them to IST keeps the day unchanged.
  const date = new Date(value.includes("T") ? value : `${value}T00:00:00+05:30`)
  if (Number.isNaN(date.getTime())) return value
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  })
    .format(date)
    .split("-")
  return `${Number(day)}-${months[Number(month) - 1]}-${year.slice(-2)}`
}

const ones =
  " One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen".split(
    " ",
  )
const tens = "  Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split(
  " ",
)

function integerWords(value: number): string {
  if (value < 20) return ones[value]
  if (value < 100)
    return `${tens[Math.floor(value / 10)]} ${ones[value % 10]}`.trim()
  for (const [size, name] of [
    [10_000_000, "Crore"],
    [100_000, "Lakh"],
    [1_000, "Thousand"],
    [100, "Hundred"],
  ] as const) {
    if (value >= size) {
      const rest = integerWords(value % size)
      return `${integerWords(Math.floor(value / size))} ${name}${rest ? ` ${rest}` : ""}`
    }
  }
  return ""
}

/** "Indian Rupees One Thousand Three Hundred Sixty Only" */
export function rupeesInWords(value: Amount) {
  if (
    value == null ||
    value === "" ||
    !Number.isFinite(Number(value)) ||
    Number(value) < 0
  ) {
    return "—"
  }
  const totalPaise = Math.round(Number(value) * 100)
  const rupees = Math.floor(totalPaise / 100)
  const paise = totalPaise % 100
  return `Indian Rupees ${integerWords(rupees) || "Zero"}${
    paise ? ` And ${integerWords(paise)} Paise` : ""
  } Only`
}

function stateLine(name?: string | null, code?: string | null) {
  const parts = [name, code && `Code : ${code}`].filter(Boolean)
  return parts.length ? parts.join(", ") : null
}

const addressLines = (address: string | null | undefined) =>
  (address ?? "").split(/\s*\n\s*/).filter(Boolean)

const present = (lines: (string | false | null | undefined)[]) =>
  lines.filter((line): line is string => Boolean(line))

/**
 * Company details printed on Sherly's Tally invoice and the matching sample bills.
 * A saved Statutory seller row replaces any field it already fills.
 */
export const companyPrintDetails = {
  legal_name: "Sherly's Distributors & Agents",
  registered_address: "20/191, Kochupally Road, Thoppumpady\nKochi 682 005",
  state_name: "Kerala",
  state_code: "32",
  gstin: "32ADUPT5554F1Z4",
  pan: "ADUPT5554F",
  fssai_license: "11320007000167",
  msme_registration: "UDYAM-KL-02-0010185",
  contact_phone: "0484-2230111, 9496003332",
  contact_email: "sherlysdistributors@gmail.com",
  bank_name: "Axis Bank (India)",
  bank_account_number: "920030003835195",
  bank_ifsc: "UTIB0004260",
  bank_branch: "THOPPUMPADY",
  signature_caption: "Authorised Signatory",
  /** Bank payment QR text read from the Tally invoice. */
  payment_qr:
    "000201010211021646049010838468170415512260008384680061661000200838468280826UTIB000426092002001481226726460010A0000005240128MAB.037349042600121@AXISBANK27490010A000000524013103734904260012161000200838468285204533153033565802IN5923SHERLYS DISTRIBUTORS AN6009ERNAKULAM610668200562120708083846826304F3A8",
} as const

type SellerPrint = {
  legal_name?: string | null
  registered_address?: string | null
  state_name?: string | null
  state_code?: string | null
  gstin?: string | null
  pan?: string | null
  fssai_license?: string | null
  msme_registration?: string | null
  contact_phone?: string | null
  contact_email?: string | null
  bank_name?: string | null
  bank_account_number?: string | null
  bank_ifsc?: string | null
  signature_caption?: string | null
}

function filled(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

/** Saved seller fields win. Empty fields use the company details from the Tally bill. */
export function sellerForPrint(
  seller: SellerPrint | null | undefined,
): SellerPrint {
  const saved = seller ?? {}
  return {
    legal_name: filled(saved.legal_name) ?? companyPrintDetails.legal_name,
    registered_address:
      filled(saved.registered_address) ?? companyPrintDetails.registered_address,
    state_name: filled(saved.state_name) ?? companyPrintDetails.state_name,
    state_code: filled(saved.state_code) ?? companyPrintDetails.state_code,
    gstin: filled(saved.gstin) ?? companyPrintDetails.gstin,
    pan: filled(saved.pan) ?? companyPrintDetails.pan,
    fssai_license:
      filled(saved.fssai_license) ?? companyPrintDetails.fssai_license,
    msme_registration:
      filled(saved.msme_registration) ?? companyPrintDetails.msme_registration,
    contact_phone:
      filled(saved.contact_phone) ?? companyPrintDetails.contact_phone,
    contact_email:
      filled(saved.contact_email) ?? companyPrintDetails.contact_email,
    bank_name: filled(saved.bank_name) ?? companyPrintDetails.bank_name,
    bank_account_number:
      filled(saved.bank_account_number) ??
      companyPrintDetails.bank_account_number,
    bank_ifsc: filled(saved.bank_ifsc) ?? companyPrintDetails.bank_ifsc,
    signature_caption:
      filled(saved.signature_caption) ?? companyPrintDetails.signature_caption,
  }
}

/** Sherly's letterhead, line by line in Tally's order. Missing details drop out. */
export function billSeller(
  seller: StatutorySellerIdentity | null | undefined,
  fallback: {
    name?: string | null
    address?: string | null
    gstin?: string | null
    stateCode?: string | null
  },
) {
  const printed = sellerForPrint(seller)
  const state = stateLine(
    printed.state_name,
    printed.state_code || fallback.stateCode,
  )
  const address = addressLines(
    printed.registered_address || fallback.address,
  )
  if (printed.contact_phone) {
    const last = address.pop()
    address.push(present([last, `Ph: ${printed.contact_phone}`]).join(", "))
  }
  const gstin = printed.gstin || fallback.gstin
  return {
    name:
      printed.legal_name || fallback.name || "Sherly's Distributors & Agents",
    lines: present([
      ...address,
      printed.fssai_license && `FSSAI LIC NO.${printed.fssai_license}`,
      printed.pan && `PAN No.${printed.pan}`,
      printed.msme_registration && `MSME Regn No.${printed.msme_registration}`,
      gstin && `GSTIN/UIN: ${gstin}`,
      state && `State Name : ${state}`,
      printed.contact_email && `E-Mail : ${printed.contact_email}`,
    ]),
  }
}

export function billParty(
  shopTax: ShopTaxIdentity | null | undefined,
  shop: { name: string; address?: string | null; phone?: string | null },
  gstin?: string | null,
) {
  const partyGstin = shopTax?.gstin || gstin
  return {
    name: shopTax?.billing_name || shop.name,
    lines: present([
      ...addressLines(shopTax?.billing_address || shop.address),
      shop.phone && `MOB:${shop.phone}`,
      partyGstin && `GSTIN/UIN: ${partyGstin}`,
    ]),
    state: stateLine(shopTax?.state_name, shopTax?.state_code),
  }
}

/** Every label prints, so a detail still to be set up shows as a gap. */
export function billBank(
  seller: StatutorySellerIdentity | null | undefined,
  branch?: string | null,
): BillField[] {
  const printed = sellerForPrint(seller)
  return [
    { label: "Bank Name", value: printed.bank_name || null },
    { label: "A/C No", value: printed.bank_account_number || null },
    { label: "IFSC No", value: printed.bank_ifsc || null },
    ...(branch ? [{ label: "Branch", value: branch }] : []),
  ]
}

export const cases = (count: number) =>
  `${count} ${count === 1 ? "case" : "cases"}`

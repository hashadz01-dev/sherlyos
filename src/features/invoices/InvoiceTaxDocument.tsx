/**
 * Tally-style TAX INVOICE layout for the invoice-note page.
 * Uses priced snapshot + optional statutory/tax-preview fields only — never invents GST or a legal number.
 */
import type { InvoiceNoteDetail } from "@/lib/invoices/api"
import type { InvoiceTaxPreview } from "@/lib/invoices/tax-preview"
import type { ShopTaxIdentity, StatutorySellerIdentity } from "@/lib/statutory/api"
import { INVOICE_DRAFT_WATERMARK } from "@/lib/invoices/rules"

function dash(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : "—"
}

/** Indian amount without currency symbol — matches the sample Sales invoice cells. */
function formatAmount(amount: number | string | null | undefined) {
  const value = typeof amount === "number" ? amount : Number(amount ?? Number.NaN)
  if (!Number.isFinite(value)) return "—"
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatInvoiceDate(value: string | null | undefined) {
  if (!value) return "—"
  const raw = value.includes("T") ? value : `${value}T00:00:00`
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return value
  return date
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" })
    .replace(/ /g, "-")
}

function num(amount: number | string | null | undefined) {
  const value = typeof amount === "number" ? amount : Number(amount ?? 0)
  return Number.isFinite(value) ? value : 0
}

export type InvoiceTaxDocumentProps = {
  note: InvoiceNoteDetail
  /** Verified/active seller row when present — fills PAN, FSSAI, bank, etc. */
  seller?: StatutorySellerIdentity | null
  shopTax?: ShopTaxIdentity | null
  taxPreview?: InvoiceTaxPreview | null
}

export function InvoiceTaxDocument({
  note,
  seller = null,
  shopTax = null,
  taxPreview = null,
}: InvoiceTaxDocumentProps) {
  const taxReady = Boolean(taxPreview?.calculated && !taxPreview.stale)
  const sellerName =
    seller?.legal_name ||
    note.seller_identity?.legal_name ||
    note.company.legal_name ||
    "Sherly's Distributors & Agents"
  const sellerAddress =
    seller?.registered_address ||
    note.seller_identity?.registered_address ||
    note.company.registered_address
  const sellerGstin =
    seller?.gstin || note.seller_identity?.gstin || note.company.tax_id || null
  const sellerState = seller?.state_name || null
  const sellerStateCode = seller?.state_code || note.seller_identity?.state_code || null
  const partyName =
    shopTax?.billing_name ||
    note.customer_identity?.billing_name ||
    note.shop.name
  const partyAddress =
    shopTax?.billing_address ||
    note.customer_identity?.billing_address ||
    note.shop.address
  const partyGstin = shopTax?.gstin || note.customer_identity?.gstin || null
  const partyState = shopTax?.state_name || null
  const partyStateCode = shopTax?.state_code || null
  const invoiceNo = note.legal_invoice_number || note.note_number
  const invoiceDate = formatInvoiceDate(note.as_of_date ?? note.dispatch_confirmed_at)
  const watermark = note.watermark || INVOICE_DRAFT_WATERMARK
  const grandTotal = taxReady
    ? taxPreview?.invoice_total ?? note.grand_total
    : note.grand_total
  const amountWords = note.amount_in_words || "—"

  // Roll HSN rows from priced lines; prefer tax-preview taxable values when current.
  const hsnRows = (() => {
    const map = new Map<string, number>()
    for (const line of note.lines) {
      const code = dash(line.hsn_sac_code)
      const previewLine = taxPreview?.lines?.find(
        (row) => row.invoice_note_line_id === line.id,
      )
      const taxable = taxReady
        ? num(previewLine?.taxable_value ?? line.line_amount)
        : num(line.line_amount)
      map.set(code, (map.get(code) ?? 0) + taxable)
    }
    return [...map.entries()]
  })()

  const taxAmount = taxReady ? num(taxPreview?.tax_amount) : 0
  const taxWords = taxAmount === 0 ? "NIL" : formatAmount(taxAmount)

  return (
    <article className="invoice-tax-print relative mx-auto max-w-[210mm] border border-black bg-white text-black">
      <div
        aria-hidden="true"
        className="invoice-tax-watermark pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <p className="rotate-[-24deg] text-center text-2xl font-semibold tracking-widest text-red-500/20 uppercase">
          {watermark}
        </p>
      </div>

      <div className="relative border-b border-black px-3 py-1 text-[10px] tracking-wide text-neutral-700">
        (ORIGINAL FOR RECIPIENT)
      </div>

      <div className="relative grid grid-cols-[1fr_auto] gap-3 border-b border-black px-3 py-2 text-xs">
        <div>
          <p className="text-[11px] font-semibold leading-tight">{sellerName}</p>
          {sellerAddress ? (
            <p className="mt-0.5 whitespace-pre-wrap leading-snug text-neutral-800">
              {sellerAddress}
            </p>
          ) : null}
          {seller?.contact_phone ? (
            <p className="leading-snug">Ph: {seller.contact_phone}</p>
          ) : null}
          {seller?.fssai_license ? (
            <p className="leading-snug">FSSAI LIC NO.{seller.fssai_license}</p>
          ) : null}
          {seller?.pan ? <p className="leading-snug">PAN No.{seller.pan}</p> : null}
          {seller?.msme_registration ? (
            <p className="leading-snug">MSME Regn No.{seller.msme_registration}</p>
          ) : null}
          {sellerGstin ? <p className="leading-snug">GSTIN/UIN: {sellerGstin}</p> : null}
          {sellerState || sellerStateCode ? (
            <p className="leading-snug">
              State Name : {dash(sellerState)}
              {sellerStateCode ? `, Code : ${sellerStateCode}` : ""}
            </p>
          ) : null}
          {seller?.contact_email ? (
            <p className="leading-snug">E-Mail : {seller.contact_email}</p>
          ) : null}
        </div>
        <div className="min-w-[42mm] text-right">
          <p className="text-sm font-bold tracking-wide">TAX INVOICE</p>
          <p className="mt-2">
            <span className="text-neutral-600">Invoice No.</span>{" "}
            <span className="font-semibold">{invoiceNo}</span>
          </p>
          <p>
            <span className="text-neutral-600">Dated</span>{" "}
            <span className="font-semibold">{invoiceDate}</span>
          </p>
          <p className="mt-1">
            <span className="text-neutral-600">Ref. No.</span> {dash(note.dispatch_number)}
          </p>
        </div>
      </div>

      <div className="relative border-b border-black px-3 py-2 text-xs">
        <p>
          <span className="font-semibold">Party :</span> {partyName}
        </p>
        {partyAddress ? (
          <p className="mt-0.5 whitespace-pre-wrap leading-snug">{partyAddress}</p>
        ) : null}
        {note.shop.phone ? <p className="leading-snug">MOB:{note.shop.phone}</p> : null}
        {partyGstin ? <p className="leading-snug">GSTIN/UIN: {partyGstin}</p> : null}
        {partyState || partyStateCode ? (
          <p className="leading-snug">
            State Name : {dash(partyState)}
            {partyStateCode ? `, Code : ${partyStateCode}` : ""}
          </p>
        ) : null}
      </div>

      <table className="relative w-full border-collapse text-left text-[10px]">
        <thead>
          <tr className="border-b border-black bg-neutral-50">
            <th className="border-r border-black px-1.5 py-1 font-semibold">Sl No.</th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">
              Description of Goods
            </th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">HSN/SAC</th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">GST Rate</th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">
              Quantity
              <br />
              Billed
            </th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">
              Quantity
              <br />
              Shipped
            </th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">Rate</th>
            <th className="border-r border-black px-1.5 py-1 font-semibold">per</th>
            <th className="px-1.5 py-1 font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {note.lines.map((line, index) => {
            const previewLine = taxPreview?.lines?.find(
              (row) => row.invoice_note_line_id === line.id,
            )
            const lineTax = taxReady ? num(previewLine?.tax_amount) : 0
            const taxable = taxReady
              ? num(previewLine?.taxable_value ?? line.line_amount)
              : num(line.line_amount)
            const gstRate =
              taxReady && taxable > 0
                ? `${((lineTax / taxable) * 100).toFixed(0)} %`
                : "—"
            return (
              <tr key={line.id} className="align-top border-b border-black/30">
                <td className="border-r border-black px-1.5 py-1 tabular-nums">{index + 1}</td>
                <td className="border-r border-black px-1.5 py-1">
                  <span className="font-medium">{line.product_name}</span>
                  <span className="mt-0.5 block text-neutral-600">{line.product_sku}</span>
                </td>
                <td className="border-r border-black px-1.5 py-1">{dash(line.hsn_sac_code)}</td>
                <td className="border-r border-black px-1.5 py-1">{gstRate}</td>
                <td className="border-r border-black px-1.5 py-1">
                  {String(line.billed_quantity)} {line.billing_unit}
                </td>
                <td className="border-r border-black px-1.5 py-1">
                  {line.shipped_cases} cases
                </td>
                <td className="border-r border-black px-1.5 py-1 tabular-nums">
                  {formatAmount(line.unit_amount)}
                </td>
                <td className="border-r border-black px-1.5 py-1">{line.billing_unit}</td>
                <td className="px-1.5 py-1 text-right tabular-nums">
                  {formatAmount(line.line_amount)}
                </td>
              </tr>
            )
          })}
          <tr className="border-b border-black font-semibold">
            <td className="border-r border-black px-1.5 py-1" colSpan={8}>
              Total
            </td>
            <td className="px-1.5 py-1 text-right tabular-nums">
              {formatAmount(grandTotal)}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="relative border-b border-black px-3 py-2 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-neutral-600">Amount Chargeable (in words)</p>
            <p className="font-medium">{amountWords}</p>
          </div>
          <p className="text-[10px] text-neutral-600">E. &amp; O.E</p>
        </div>
      </div>

      <table className="relative w-full border-collapse border-b border-black text-[10px]">
        <thead>
          <tr className="border-b border-black bg-neutral-50">
            <th className="border-r border-black px-1.5 py-1 font-semibold">HSN/SAC</th>
            <th className="px-1.5 py-1 text-right font-semibold">Taxable Value</th>
          </tr>
        </thead>
        <tbody>
          {hsnRows.map(([code, taxable]) => (
            <tr key={code} className="border-b border-black/20">
              <td className="border-r border-black px-1.5 py-1">{code}</td>
              <td className="px-1.5 py-1 text-right tabular-nums">{formatAmount(taxable)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="border-r border-black px-1.5 py-1">Total</td>
            <td className="px-1.5 py-1 text-right tabular-nums">
              {formatAmount(
                taxReady ? taxPreview?.taxable_value ?? note.subtotal_amount : note.grand_total,
              )}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="relative border-b border-black px-3 py-2 text-xs">
        <p>
          <span className="font-semibold">Tax Amount (in words) :</span> {taxWords}
        </p>
      </div>

      <div className="relative grid grid-cols-1 gap-3 border-b border-black px-3 py-2 text-xs sm:grid-cols-2">
        <div>
          <p>
            <span className="font-semibold">Company&apos;s PAN :</span> {dash(seller?.pan)}
          </p>
          <p className="mt-3 font-semibold">Declaration</p>
          <p className="mt-1 leading-snug text-neutral-800">
            We declare that this invoice shows the actual price of the goods described and that
            all particulars are true and correct.
          </p>
        </div>
        <div>
          <p className="font-semibold">Company&apos;s Bank Details</p>
          <p className="mt-1">Bank Name : {dash(seller?.bank_name)}</p>
          <p>A/c No. : {dash(seller?.bank_account_number)}</p>
          <p>IFSC Code : {dash(seller?.bank_ifsc)}</p>
          <p>A/c Name : {dash(seller?.bank_account_name)}</p>
        </div>
      </div>

      <div className="relative flex flex-col items-end gap-8 px-3 py-3 text-xs">
        <p className="self-end font-semibold">for {sellerName}</p>
        <div className="min-h-[28px] w-[48mm] border-b border-black/50" />
        <p className="self-end">
          {seller?.signature_caption?.trim() || "Authorised Signatory"}
        </p>
      </div>

      <p className="relative border-t border-black px-3 py-1 text-center text-[10px] text-neutral-600">
        This is a Computer Generated Invoice
      </p>
    </article>
  )
}

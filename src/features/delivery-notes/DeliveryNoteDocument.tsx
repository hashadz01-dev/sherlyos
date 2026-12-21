/**
 * Invoice-style DELIVERY NOTE layout (same chrome as InvoiceTaxDocument).
 * Case rates and amounts come from the catalog price. GST rate is shown only
 * when a verified schedule exists. Missing values stay blank.
 */
import type {
  CompanyPrintIdentity,
  DeliveryNoteDetail,
  DeliveryNotePrintPayload,
} from "@/lib/delivery-notes/api"
import type { ShopTaxIdentity, StatutorySellerIdentity } from "@/lib/statutory/api"

function dash(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : "—"
}

/** Indian amount without a currency symbol, matching the invoice note cells. */
function formatAmount(amount: number | string | null | undefined) {
  const value = typeof amount === "number" ? amount : Number(amount ?? Number.NaN)
  if (!Number.isFinite(value)) return "—"
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatGstRate(rate: number | string | null | undefined) {
  const value = typeof rate === "number" ? rate : Number(rate ?? Number.NaN)
  if (!Number.isFinite(value)) return "—"
  const text = Number.isInteger(value) ? String(value) : value.toFixed(2)
  return `${text} %`
}

/** Print date as DD-MMM-YY (e.g. 11-Nov-26). */
function formatNoteDate(value: string | null | undefined) {
  if (!value) return "—"
  const raw = value.includes("T") ? value : `${value}T00:00:00`
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return value
  const day = String(date.getDate()).padStart(2, "0")
  const month = date.toLocaleDateString("en-GB", { month: "short" })
  const year = String(date.getFullYear()).slice(-2)
  return `${day}-${month}-${year}`
}

export type DeliveryNoteDocumentProps = {
  detail: DeliveryNoteDetail | DeliveryNotePrintPayload
  company?: CompanyPrintIdentity | null
  seller?: StatutorySellerIdentity | null
  shopTax?: ShopTaxIdentity | null
  /** Resolved display name when the note is scheduled on a route day. */
  deliveryPersonName?: string | null
  /** Planned or confirmed vehicle label (registration / display name). */
  vehicleLabel?: string | null
  /** Route-day date shown while the note is still being reviewed on the plan. */
  deliveryDate?: string | null
}

export function DeliveryNoteDocument({
  detail,
  company = null,
  seller = null,
  shopTax = null,
  deliveryPersonName = null,
  vehicleLabel = null,
  deliveryDate = null,
}: DeliveryNoteDocumentProps) {
  const note = detail.delivery_note
  const lines = detail.lines
  const totalCases =
    "total_cases" in detail
      ? detail.total_cases
      : lines.reduce((sum, line) => sum + line.requested_cases, 0)
  const pricedTotal =
    detail.total_amount ??
    (lines.every((line) => line.line_amount != null && line.line_amount !== "")
      ? lines.reduce((sum, line) => sum + Number(line.line_amount), 0)
      : null)

  const sellerName =
    seller?.legal_name ||
    company?.legal_name ||
    "Sherly's Distributors & Agents"
  const sellerAddress =
    seller?.registered_address || company?.registered_address || null
  const sellerGstin = seller?.gstin || company?.tax_id || null
  const partyName = shopTax?.billing_name || detail.shop.name
  const partyAddress = shopTax?.billing_address || detail.shop.address
  const partyGstin = shopTax?.gstin || null
  const noteDate = formatNoteDate(
    note.generated_at ?? note.sent_at ?? note.created_at,
  )
  const isAcknowledged = note.status === "acknowledged"

  return (
    <article className="delivery-note-print relative mx-auto max-w-[210mm] border border-black bg-white text-black">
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
          {seller?.state_name || seller?.state_code ? (
            <p className="leading-snug">
              State Name : {dash(seller?.state_name)}
              {seller?.state_code ? `, Code : ${seller.state_code}` : ""}
            </p>
          ) : null}
          {seller?.contact_email ? (
            <p className="leading-snug">E-Mail : {seller.contact_email}</p>
          ) : null}
        </div>
        <div className="min-w-[42mm] text-right">
          <p className="text-sm font-bold tracking-wide">DELIVERY NOTE</p>
          {/* Stacked one-per-line for Accounts and Store Keeper views. */}
          <p className="mt-2">
            <span className="text-neutral-600">Dated</span>{" "}
            <span className="font-semibold">{noteDate}</span>
          </p>
          <p className="mt-1">
            <span className="text-neutral-600">Note No.</span>{" "}
            <span className="font-semibold">{note.delivery_note_number}</span>
          </p>
          <p className="mt-1">
            <span className="text-neutral-600">Ref. No.</span>{" "}
            <span className="font-semibold">{dash(detail.order.order_number)}</span>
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
        {detail.shop.phone ? <p className="leading-snug">MOB:{detail.shop.phone}</p> : null}
        {partyGstin ? <p className="leading-snug">GSTIN/UIN: {partyGstin}</p> : null}
        {shopTax?.state_name || shopTax?.state_code ? (
          <p className="leading-snug">
            State Name : {dash(shopTax?.state_name)}
            {shopTax?.state_code ? `, Code : ${shopTax.state_code}` : ""}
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
          {lines.map((line, index) => (
            <tr key={line.id} className="align-top border-b border-black/30">
              <td className="border-r border-black px-1.5 py-1 tabular-nums">{index + 1}</td>
              <td className="border-r border-black px-1.5 py-1">
                <span className="font-medium">{line.product_name}</span>
                <span className="mt-0.5 block text-neutral-600">{line.sku}</span>
              </td>
              <td className="border-r border-black px-1.5 py-1">{dash(line.hsn_sac_code)}</td>
              <td className="border-r border-black px-1.5 py-1">{formatGstRate(line.gst_rate)}</td>
              <td className="border-r border-black px-1.5 py-1">
                {line.requested_cases} cases
              </td>
              <td className="border-r border-black px-1.5 py-1">
                {line.requested_cases} cases
              </td>
              <td className="border-r border-black px-1.5 py-1 tabular-nums">
                {formatAmount(line.case_rate)}
              </td>
              <td className="border-r border-black px-1.5 py-1">cases</td>
              <td className="px-1.5 py-1 text-right tabular-nums">
                {formatAmount(line.line_amount)}
              </td>
            </tr>
          ))}
          <tr className="border-b border-black font-semibold">
            <td className="border-r border-black px-1.5 py-1" colSpan={8}>
              Total cases
            </td>
            <td className="px-1.5 py-1 text-right tabular-nums">{totalCases}</td>
          </tr>
          <tr className="border-b border-black font-semibold">
            <td className="border-r border-black px-1.5 py-1" colSpan={8}>
              Total amount
            </td>
            <td className="px-1.5 py-1 text-right tabular-nums">
              {formatAmount(pricedTotal)}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="relative border-b border-black px-3 py-2 text-xs">
        <p className="text-neutral-600">Delivery quantity</p>
        <p className="font-medium">{totalCases} cases</p>
      </div>

      {/* Route logistics: the plan can show the route day before the note is scheduled. */}
      <div className="relative grid grid-cols-1 gap-1 border-b border-black px-3 py-2 text-xs sm:grid-cols-3">
        <p>
          <span className="font-semibold">Delivery date :</span>{" "}
          {deliveryDate || note.delivery_date
            ? formatNoteDate(deliveryDate || note.delivery_date)
            : "—"}
        </p>
        <p>
          <span className="font-semibold">Delivery person :</span>{" "}
          {dash(deliveryPersonName ?? note.delivery_person_name)}
        </p>
        <p>
          <span className="font-semibold">Vehicle :</span> {dash(vehicleLabel)}
        </p>
      </div>

      <div className="relative grid grid-cols-1 gap-3 border-b border-black px-3 py-2 text-xs sm:grid-cols-2">
        <div>
          <p>
            <span className="font-semibold">Company&apos;s PAN :</span> {dash(seller?.pan)}
          </p>
          <p className="mt-3 font-semibold">Declaration</p>
          <p className="mt-1 leading-snug text-neutral-800">
            We declare that this delivery note shows the goods described for handover and that
            all particulars are true and correct. This document is not a tax invoice.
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

      <div className="relative grid grid-cols-1 gap-6 px-3 py-3 text-xs sm:grid-cols-2">
        <div className="relative min-h-[56px]">
          {/* Stamp appears only after the Store Keeper accepts the run sheet carrying the note. */}
          {isAcknowledged ? (
            <div
              aria-label="Received verified"
              className="pointer-events-none absolute left-2 top-0 z-10 flex h-[46px] w-[118px] -rotate-12 flex-col items-center justify-center rounded-sm border-[2.5px] border-emerald-700/80 bg-emerald-50/40 px-1 text-center leading-tight text-emerald-800 shadow-sm print:bg-transparent"
            >
              <span className="text-[10px] font-bold tracking-[0.12em]">RECEIVED</span>
              <span className="text-[9px] font-semibold tracking-[0.18em]">VERIFIED</span>
              {note.acknowledged_at ? (
                <span className="mt-0.5 text-[8px] tabular-nums">
                  {formatNoteDate(note.acknowledged_at)}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="min-h-[28px] border-b border-black/50" />
          <p className="mt-1">Receiver signature</p>
        </div>
        <div className="flex flex-col items-end gap-8">
          <p className="self-end font-semibold">for {sellerName}</p>
          <div className="min-h-[28px] w-[48mm] border-b border-black/50" />
          <p className="self-end">
            {seller?.signature_caption?.trim() || "Authorised Signatory"}
          </p>
        </div>
      </div>

      <p className="relative border-t border-black px-3 py-1 text-center text-[10px] text-neutral-600">
        This is a Computer Generated Delivery Note
      </p>
    </article>
  )
}

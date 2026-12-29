/**
 * DELIVERY NOTE in the same Tally-style layout as the tax invoice, plus the
 * route details and the receiver's signature. Case rates and amounts come from
 * the catalog price. GST rate is shown only when a verified schedule exists.
 */
import { BillSheetDocument } from "@/features/invoices/BillSheetDocument"
import { BillSheetFit } from "@/features/invoices/BillSheetFit"
import type {
  CompanyPrintIdentity,
  DeliveryNoteDetail,
  DeliveryNotePrintPayload,
} from "@/lib/delivery-notes/api"
import {
  billBank,
  billParty,
  billSeller,
  companyPrintDetails,
  sellerForPrint,
  cases,
  formatBillAmount,
  formatBillDate,
  formatBillRate,
  rupeesInWords,
} from "@/lib/invoices/bill-sheet"
import type { CompanyBillDetails } from "@/lib/invoices/tally-invoice"
import type {
  ShopTaxIdentity,
  StatutorySellerIdentity,
} from "@/lib/statutory/api"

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
  /** Saved bank QR. The Tally bank QR prints when Statutory has not saved one. */
  billDetails?: CompanyBillDetails | null
}

export function DeliveryNoteDocument({
  detail,
  company = null,
  seller = null,
  shopTax = null,
  deliveryPersonName = null,
  vehicleLabel = null,
  deliveryDate = null,
  billDetails = null,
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

  return (
    <BillSheetFit>
      <BillSheetDocument
        className="delivery-note-print"
        copyLabel="ORIGINAL FOR RECIPIENT"
        sheet={{
          title: "DELIVERY NOTE",
          watermark: null,
          numberLabel: "Note No.",
          number: note.delivery_note_number,
          reference: detail.order.order_number,
          dated: formatBillDate(
            note.generated_at ?? note.sent_at ?? note.created_at,
          ),
          seller: billSeller(seller, {
            name: company?.legal_name,
            address: company?.registered_address,
            gstin: company?.tax_id,
          }),
          party: billParty(shopTax, detail.shop),
          rows: lines.map((line, index) => ({
            id: line.id,
            serial: index + 1,
            name: line.product_name,
            detail: line.sku,
            hsn: line.hsn_sac_code || null,
            gstRate: formatBillRate(line.gst_rate),
            shipped: cases(line.requested_cases),
            billed: cases(line.requested_cases),
            rate: formatBillAmount(line.case_rate),
            per: "case",
            amount: formatBillAmount(line.line_amount),
          })),
          adjustments: [],
          totals: {
            shipped: cases(totalCases),
            billed: cases(totalCases),
            amount: pricedTotal == null ? null : formatBillAmount(pricedTotal),
            words: pricedTotal == null ? null : rupeesInWords(pricedTotal),
          },
          taxSummary: null,
          taxWords: null,
          note: null,
          pan: sellerForPrint(seller).pan || null,
          bank: billBank(seller),
          // Same bank payment QR the tax invoice prints, so the shop can pay from this note.
          paymentQr: billDetails?.payment_qr?.trim() || companyPrintDetails.payment_qr,
          declaration:
            "We declare that this delivery note shows the goods described for handover and that all particulars are true and correct. This document is not a tax invoice.",
          signature:
            sellerForPrint(seller).signature_caption?.trim() ||
            "Authorised Signatory",
          footer: "This is a Computer Generated Delivery Note",
        }}
        logistics={
          <dl className="mt-2 grid grid-cols-3 border border-black">
            {[
              {
                label: "Delivery Date",
                value: formatBillDate(deliveryDate || note.delivery_date),
              },
              {
                label: "Delivery Person",
                value: deliveryPersonName ?? note.delivery_person_name,
              },
              { label: "Vehicle", value: vehicleLabel },
            ].map((field) => (
              <div
                key={field.label}
                className="border-l border-black px-1 py-1 first:border-l-0"
              >
                <dt className="text-[11px]">{field.label}</dt>
                <dd className="font-bold">{field.value?.trim() || "—"}</dd>
              </div>
            ))}
          </dl>
        }
        receiver={
          <div className="mt-3 flex items-end gap-4">
            <p className="mt-9 w-[50mm] border-t border-black pt-0.5">
              Receiver signature
            </p>
            {/* Stamp appears only after the Store Keeper accepts the run sheet carrying the note. */}
            {note.status === "acknowledged" ? (
              <div
                aria-label="Received verified"
                className="mb-1 flex h-[46px] w-[104px] shrink-0 -rotate-6 flex-col items-center justify-center rounded-sm border-2 border-emerald-700 text-center leading-tight text-emerald-800"
              >
                <span className="text-[10px] font-bold tracking-[0.12em]">
                  RECEIVED
                </span>
                <span className="text-[9px] font-semibold tracking-[0.18em]">
                  VERIFIED
                </span>
                {note.acknowledged_at ? (
                  <span className="mt-0.5 text-[8px] tabular-nums">
                    {formatBillDate(note.acknowledged_at)}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        }
      />
    </BillSheetFit>
  )
}

import type { DebitNoteDetail } from "@/lib/invoices/debit-notes-api"
import {
  debitNoteStatusLabel,
  formatInr,
  isDebitNoteStatus,
} from "@/lib/invoices/rules"

function stamp(value: string | null | undefined) {
  if (!value) return "—"
  return value.replace("T", " ").slice(0, 19)
}

function dash(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : "—"
}

/** Printable Debit Note for the shopkeeper after a verified shop return. */
export function DebitNoteDocument({ row }: { row: DebitNoteDetail }) {
  const issued = row.status === "issued"

  return (
    <article className="debit-note-print relative mx-auto max-w-[210mm] bg-white px-[12mm] py-[10mm] text-black">
      {!issued ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <p className="rotate-[-24deg] text-center text-2xl font-semibold tracking-widest text-amber-600/30 uppercase">
            Draft — not issued
          </p>
        </div>
      ) : null}

      <header className="relative mb-4 border-b border-black/20 pb-3">
        <p className="text-[10px] tracking-[0.18em] text-neutral-600 uppercase">
          Debit note · shop return
        </p>
        <h1 className="mt-1 text-xl font-semibold">{dash(row.shop_name)}</h1>
        <p className="mt-1 text-sm text-neutral-700">
          Acknowledgment of product returned by the shop. Priced from reviewed
          invoice notes (same document family as invoice notes).
        </p>
      </header>

      <dl className="relative mb-4 grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
        <div>
          <dt className="text-neutral-600">Debit note</dt>
          <dd className="font-medium">{row.note_number}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">Status</dt>
          <dd>
            {isDebitNoteStatus(row.status)
              ? debitNoteStatusLabel[row.status]
              : row.status}
          </dd>
        </div>
        <div>
          <dt className="text-neutral-600">Shop return report</dt>
          <dd>{dash(row.damage_report_number)}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">Receive godown</dt>
          <dd>{dash(row.godown_name)}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">Returned cases</dt>
          <dd>{row.returned_cases}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">Prepared by</dt>
          <dd>{dash(row.created_by_name)}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">Created</dt>
          <dd>{stamp(row.created_at)}</dd>
        </div>
        <div>
          <dt className="text-neutral-600">Issued</dt>
          <dd>
            {issued
              ? `${stamp(row.issued_at)} · ${dash(row.issued_by_name)}`
              : "—"}
          </dd>
        </div>
      </dl>

      <table className="relative mb-4 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-black/30 text-left">
            <th className="py-1 pr-2">Product</th>
            <th className="py-1 pr-2">Cases</th>
            <th className="py-1 pr-2">Invoice note</th>
            <th className="py-1 pr-2">Unit</th>
            <th className="py-1">Amount</th>
          </tr>
        </thead>
        <tbody>
          {row.lines.map((line) => (
            <tr key={line.id} className="border-b border-black/10 align-top">
              <td className="max-w-[56mm] py-1 pr-2">
                <span className="font-medium">{dash(line.product_name)}</span>
                <span className="mt-0.5 block text-[10px] text-neutral-600">
                  {dash(line.product_sku)}
                  {line.billing_unit
                    ? ` · ${line.billing_unit} × ${String(line.billed_units_per_case ?? "")}`
                    : ""}
                </span>
              </td>
              <td className="py-1 pr-2">{line.quantity_cases}</td>
              <td className="py-1 pr-2">{dash(line.invoice_note_number)}</td>
              <td className="py-1 pr-2">{formatInr(line.unit_amount)}</td>
              <td className="py-1">{formatInr(line.line_amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="relative ml-auto grid max-w-[70mm] gap-1 text-xs">
        <div className="flex justify-between gap-4">
          <dt className="text-neutral-600">Subtotal</dt>
          <dd className="font-medium">{formatInr(row.subtotal_amount)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-neutral-600">Tax</dt>
          <dd className="font-medium">{formatInr(row.tax_amount)}</dd>
        </div>
        <div className="flex justify-between gap-4 border-t border-black/20 pt-1 text-sm">
          <dt className="font-semibold">Grand total</dt>
          <dd className="font-semibold">{formatInr(row.grand_total)}</dd>
        </div>
      </dl>

      <p className="relative mt-6 text-[10px] leading-4 text-neutral-600">
        This debit note confirms returned goods for the shop named above. Line
        prices follow reviewed invoice notes for those products. Give the issued
        copy to the shopkeeper.
      </p>
    </article>
  )
}

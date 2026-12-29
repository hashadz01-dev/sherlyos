/**
 * SALES INVOICE NOTE: every shop's invoice on a driver's run on one A4 landscape
 * sheet, with HSN, GST rate, and CGST/SGST/IGST. The official tax invoice each shop
 * receives is still the one TallyPrime numbers.
 */
import {
  RunSheetLayout,
  sheetCell as cell,
  sheetHead as head,
  type RunSheetHeader,
} from "@/features/delivery-notes/RunSheetLayout"
import { cases, formatBillAmount } from "@/lib/invoices/bill-sheet"
import { dayTotal, type DayInvoice } from "@/lib/invoices/day-invoice-note"

export type ConsolidatedInvoiceNoteProps = RunSheetHeader & {
  date: string
  invoices: DayInvoice[]
  /** Shops on the run still without an invoice note. */
  missing: string[]
}

export function ConsolidatedInvoiceNote({
  date,
  invoices,
  missing,
  ...header
}: ConsolidatedInvoiceNoteProps) {
  const count = `${invoices.length} ${invoices.length === 1 ? "invoice" : "invoices"}`
  const total = dayTotal(invoices)
  const withoutGst = invoices.filter((invoice) => !invoice.hasGst)

  return (
    <RunSheetLayout
      {...header}
      title="SALES INVOICE NOTE"
      dateLabel="Delivery Date"
      date={date}
      reference={["Invoices", String(invoices.length)]}
    >
      <table className="mt-3 w-full table-fixed border-collapse tabular-nums">
        <colgroup>
          {[7, 34, 42, 17, 12, 16, 17, 14, 21, 26, 0, 13, 23, 15].map(
            (width, index) => (
              <col
                key={index}
                style={width ? { width: `${width}mm` } : undefined}
              />
            ),
          )}
        </colgroup>
        <thead>
          <tr>
            <th className={head}>No</th>
            <th className={head}>Invoice Number</th>
            <th className={head}>Description</th>
            <th className={head}>HSN/SAC</th>
            <th className={head}>GST Rate</th>
            <th className={head}>Shipped</th>
            <th className={head}>Billed</th>
            <th className={head}>Rate</th>
            <th className={head}>Amount</th>
            <th className={head}>Customer Name</th>
            <th className={head}>Place of Delivery</th>
            <th className={head}>PIN Code</th>
            <th className={head}>Customer Signature</th>
            <th className={head}>Delivery Status</th>
          </tr>
        </thead>
        {/* One body per shop, so a shop is not split across two pages. */}
        {invoices.map((invoice, index) => {
          // A single untaxed line already shows its own total.
          const summary =
            invoice.lines.length > 1 || invoice.adjustments.length > 0
              ? [
                  ...invoice.adjustments,
                  { label: "Invoice Total", amount: invoice.total ?? "—" },
                ]
              : []
          const span = invoice.lines.length + summary.length
          return (
            <tbody key={invoice.noteId} className="break-inside-avoid">
              {invoice.lines.map((line, row) => (
                <tr key={line.id} className="h-[9mm]">
                  {row === 0 ? (
                    <>
                      <td rowSpan={span} className={`${cell} text-center`}>
                        {index + 1}
                      </td>
                      <td rowSpan={span} className={cell}>
                        <span className="block font-bold whitespace-nowrap">
                          {invoice.number}
                        </span>
                        <span className="block text-[10px] whitespace-nowrap">
                          {invoice.orderNumber}
                        </span>
                      </td>
                    </>
                  ) : null}
                  <td className={cell}>
                    {line.name}
                    <span className="block text-[9px]">{line.sku}</span>
                  </td>
                  <td className={`${cell} text-center`}>{line.hsn ?? "—"}</td>
                  <td className={`${cell} text-center whitespace-nowrap`}>
                    {line.gstRate ?? "—"}
                  </td>
                  <td className={`${cell} text-right`}>{line.shipped}</td>
                  <td className={`${cell} text-right`}>{line.billed}</td>
                  <td className={`${cell} text-right`}>{line.rate}</td>
                  <td className={`${cell} text-right font-bold`}>
                    {line.amount}
                  </td>
                  {row === 0 ? (
                    <>
                      <td rowSpan={span} className={`${cell} font-bold`}>
                        {invoice.customerName}
                      </td>
                      <td
                        rowSpan={span}
                        className={`${cell} whitespace-pre-line`}
                      >
                        {invoice.place}
                      </td>
                      <td rowSpan={span} className={`${cell} text-center`}>
                        {invoice.pinCode}
                      </td>
                      <td rowSpan={span} className={cell} />
                      <td rowSpan={span} className={cell} />
                    </>
                  ) : null}
                </tr>
              ))}
              {summary.map((row) => (
                <tr key={row.label} className="text-right font-bold">
                  <td colSpan={6} className={`${cell} !py-0`}>
                    {row.label}
                  </td>
                  <td className={`${cell} !py-0`}>{row.amount}</td>
                </tr>
              ))}
            </tbody>
          )
        })}
        <tbody>
          <tr className="text-right font-bold whitespace-nowrap">
            <td colSpan={5} className={cell}>
              Day Total ({count})
            </td>
            <td className={cell}>
              {cases(invoices.reduce((sum, invoice) => sum + invoice.cases, 0))}
            </td>
            <td colSpan={3} className={cell}>
              {total == null ? "—" : `₹ ${formatBillAmount(total)}`}
            </td>
            <td colSpan={5} className={cell} />
          </tr>
        </tbody>
      </table>
      {missing.length > 0 ? (
        <p className="mt-2 font-bold">
          Not included, no invoice yet: {missing.join(", ")}
        </p>
      ) : null}
      {withoutGst.length > 0 ? (
        <p className="mt-2 font-bold">
          GST not worked out yet for:{" "}
          {withoutGst.map((invoice) => invoice.customerName).join(", ")}
        </p>
      ) : null}
      <p className="mt-2 text-[10px]">
        Office and driver copy. Each shop&apos;s tax invoice is the one issued
        in Tally.
      </p>
    </RunSheetLayout>
  )
}

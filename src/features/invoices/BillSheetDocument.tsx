/**
 * One printed copy of a bill in Sherly's TallyPrime layout, with the logo added.
 * Shared by the tax invoice and the delivery note.
 */
import { useMemo, type ReactNode } from "react"
import { brandLogoSrc } from "@/components/layout/BrandMark"
import type { BillSheet, BillTaxSummary } from "@/lib/invoices/bill-sheet"
import { invoiceQrCells } from "@/lib/invoices/invoice-qr"
import { cn } from "cn"

function PaymentQr({ text }: { text: string }) {
  const { size, cells } = useMemo(() => invoiceQrCells(text), [text])
  return (
    <svg
      role="img"
      aria-label="Payment QR code"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-[30mm]"
    >
      <path d={cells.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")} />
    </svg>
  )
}

/**
 * Whether the bill safely fits one page, in rough millimetres of goods, party
 * and GST rows. Only then does the goods box stretch down the page: browsers
 * misplace a stretched table that breaks across printed pages.
 */
function fitsOnePage(sheet: BillSheet) {
  const goods = sheet.rows.reduce(
    (sum, row) =>
      sum + Math.ceil(row.name.length / 26) * 4.6 + (row.detail ? 5 : 1),
    0,
  )
  const extra =
    sheet.adjustments.length +
    sheet.party.lines.length +
    (sheet.taxSummary?.rows.length ?? 0)
  return goods + extra * 5.5 <= 65
}

const head = "border border-black px-1 py-0.5 text-center font-normal"
const cell = "border-x border-black px-1 py-0.5"
const sum = "border border-black px-1 py-1"

function TaxSummary({ summary }: { summary: BillTaxSummary }) {
  const taxed = summary.kinds.length > 0
  return (
    <table className="mt-2 w-full border-collapse text-[11px]">
      <thead>
        <tr>
          <th rowSpan={taxed ? 2 : 1} className={head}>
            HSN/SAC
          </th>
          <th rowSpan={taxed ? 2 : 1} className={cn(head, "w-[26mm]")}>
            Taxable Value
          </th>
          {summary.kinds.map((kind) => (
            <th key={kind} colSpan={2} className={head}>
              {kind}
            </th>
          ))}
          {taxed ? (
            <th rowSpan={2} className={cn(head, "w-[26mm]")}>
              Total Tax Amount
            </th>
          ) : null}
        </tr>
        {taxed ? (
          <tr>
            {summary.kinds.flatMap((kind) => [
              <th key={`${kind}-rate`} className={cn(head, "w-[14mm]")}>
                Rate
              </th>,
              <th key={`${kind}-amount`} className={cn(head, "w-[24mm]")}>
                Amount
              </th>,
            ])}
          </tr>
        ) : null}
      </thead>
      <tbody>
        {summary.rows.map((row, index) => (
          <tr key={index} className="text-right">
            <td className={cn(cell, "text-left")}>{row.hsn}</td>
            <td className={cell}>{row.taxable}</td>
            {row.taxes.flatMap((tax, kind) => [
              <td key={`${kind}-rate`} className={cell}>
                {tax.rate}
              </td>,
              <td key={`${kind}-amount`} className={cell}>
                {tax.amount}
              </td>,
            ])}
            {taxed ? <td className={cell}>{row.total}</td> : null}
          </tr>
        ))}
        <tr className="text-right font-bold">
          <td className={sum}>Total</td>
          <td className={sum}>{summary.totals.taxable}</td>
          {summary.totals.taxes.flatMap((amount, kind) => [
            <td key={`${kind}-rate`} className={sum} />,
            <td key={`${kind}-amount`} className={sum}>
              {amount}
            </td>,
          ])}
          {taxed ? <td className={sum}>{summary.totals.total}</td> : null}
        </tr>
      </tbody>
    </table>
  )
}

export function BillSheetDocument({
  sheet,
  copyLabel,
  className,
  logistics,
  receiver,
}: {
  sheet: BillSheet
  copyLabel: string
  className: string
  /** Delivery details, printed under the amount in words. */
  logistics?: ReactNode
  /** Receiver's signature area, beside the company signature. */
  receiver?: ReactNode
}) {
  const stretch = fitsOnePage(sheet)
  return (
    <article
      className={cn(
        "relative mx-auto w-[210mm] bg-white p-[12mm] font-[Arial,Helvetica,sans-serif] text-[12px] leading-[1.3] text-black ring-1 ring-slate-200 print:w-auto print:ring-0",
        stretch && "flex min-h-[297mm] flex-col print:min-h-[271mm]",
        className,
      )}
    >
      {sheet.watermark ? (
        <div
          aria-hidden="true"
          className="invoice-tax-watermark pointer-events-none absolute inset-0 flex items-center justify-center print:fixed"
        >
          <p className="rotate-[-24deg] text-center text-2xl font-semibold tracking-widest text-red-500/20 uppercase">
            {sheet.watermark}
          </p>
        </div>
      ) : null}

      <p className="text-center font-bold italic">({copyLabel})</p>
      <div className="flex justify-between">
        <p>
          {sheet.numberLabel}{" "}
          <span className="ml-2 font-bold">{sheet.number}</span>
        </p>
        <p>
          Dated <span className="ml-2 font-bold">{sheet.dated}</span>
        </p>
      </div>
      <p>
        Ref. No. <span className="ml-2">{sheet.reference}</span>
      </p>

      <header className="text-center">
        <img
          src={brandLogoSrc}
          alt="Sherly's"
          className="mx-auto -mt-4 mb-1 h-[17mm] w-auto"
        />
        <p className="text-[13px] font-bold">{sheet.seller.name}</p>
        {sheet.seller.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <h2 className="mt-3 text-[15px] font-bold">{sheet.title}</h2>
      </header>

      <dl className="mx-auto my-2 grid w-fit max-w-[120mm] grid-cols-[auto_1fr] gap-x-2">
        <dt>Party</dt>
        <dd>
          : <span className="font-bold">{sheet.party.name}</span>
          {sheet.party.lines.map((line) => (
            <span key={line} className="block pl-2">
              {line}
            </span>
          ))}
        </dd>
        {sheet.party.state ? (
          <>
            <dt>State Name</dt>
            <dd>: {sheet.party.state}</dd>
          </>
        ) : null}
      </dl>

      {/* The goods box grows to fill the page, as it does on the Tally bill. */}
      <div className={cn("px-px", stretch && "grid flex-1")}>
        <table
          className={cn(
            "w-full border-collapse border border-black tabular-nums",
            stretch && "h-full",
          )}
        >
          <thead>
            <tr>
              <th rowSpan={2} className={cn(head, "w-[8mm]")}>
                Sl No.
              </th>
              <th rowSpan={2} className={head}>
                Description of Goods
              </th>
              <th rowSpan={2} className={cn(head, "w-[18mm]")}>
                HSN/SAC
              </th>
              <th rowSpan={2} className={cn(head, "w-[11mm]")}>
                GST Rate
              </th>
              <th colSpan={2} className={head}>
                Quantity
              </th>
              <th rowSpan={2} className={cn(head, "w-[19mm]")}>
                Rate
              </th>
              <th rowSpan={2} className={cn(head, "w-[10mm]")}>
                per
              </th>
              <th rowSpan={2} className={cn(head, "w-[27mm]")}>
                Amount
              </th>
            </tr>
            <tr>
              <th className={cn(head, "w-[17mm]")}>Shipped</th>
              <th className={cn(head, "w-[18mm]")}>Billed</th>
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row) => (
              <tr key={row.id} className="h-px align-top">
                <td className={cn(cell, "text-right")}>{row.serial}</td>
                <td className={cell}>
                  <span className="font-bold">{row.name}</span>
                  {row.detail ? (
                    <span className="block text-[10px]">{row.detail}</span>
                  ) : null}
                </td>
                <td className={cell}>{row.hsn ?? "—"}</td>
                <td className={cn(cell, "text-right")}>{row.gstRate ?? "—"}</td>
                <td className={cn(cell, "text-right")}>{row.shipped}</td>
                <td className={cn(cell, "text-right font-bold")}>
                  {row.billed}
                </td>
                <td className={cn(cell, "text-right")}>{row.rate}</td>
                <td className={cn(cell, "text-right")}>{row.per}</td>
                <td className={cn(cell, "text-right font-bold")}>
                  {row.amount}
                </td>
              </tr>
            ))}
            {sheet.adjustments.map((row) => (
              <tr key={row.label} className="h-px align-top">
                <td className={cell} />
                <td className={cn(cell, "text-right font-bold italic")}>
                  {row.label}
                </td>
                {Array.from({ length: 6 }, (_, index) => (
                  <td key={index} className={cell} />
                ))}
                <td className={cn(cell, "text-right font-bold")}>
                  {row.amount}
                </td>
              </tr>
            ))}
            {stretch ? (
              <tr aria-hidden="true" className="h-full">
                {Array.from({ length: 9 }, (_, index) => (
                  <td key={index} className={cell} />
                ))}
              </tr>
            ) : null}
            <tr className="h-px border-b-2 border-black text-right font-bold">
              <td className={sum} />
              <td className={cn(sum, "font-normal")}>Total</td>
              <td className={sum} />
              <td className={sum} />
              <td className={sum}>{sheet.totals.shipped}</td>
              <td className={sum}>{sheet.totals.billed}</td>
              <td className={sum} />
              <td className={sum} />
              <td className={cn(sum, "text-[13px] whitespace-nowrap")}>
                {sheet.totals.amount ? `₹ ${sheet.totals.amount}` : "—"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="break-inside-avoid">
        <div className="mt-1 flex justify-between text-[11px]">
          <p>Amount Chargeable (in words)</p>
          <p className="italic">E. &amp; O.E</p>
        </div>
        <p className="font-bold">{sheet.totals.words ?? "—"}</p>

        {sheet.taxSummary ? <TaxSummary summary={sheet.taxSummary} /> : null}
        {sheet.taxWords ? (
          <p className="mt-2">
            Tax Amount (in words) :{" "}
            <span className="ml-2 font-bold">{sheet.taxWords}</span>
          </p>
        ) : null}
        {sheet.note ? <p className="mt-1 text-[11px]">{sheet.note}</p> : null}
        {logistics}

        <div className="mt-2 grid grid-cols-[1fr_1fr_30mm] gap-3">
          <p>
            Company&apos;s PAN :{" "}
            <span className="ml-2 font-bold">{sheet.pan ?? "—"}</span>
          </p>
          <div>
            <p className="mb-1 font-bold">Company&apos;s Bank Details</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3">
              {sheet.bank.map((field) => (
                <div key={field.label} className="contents">
                  <dt>{field.label}</dt>
                  <dd>
                    : <span className="font-bold">{field.value ?? "—"}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          {sheet.paymentQr ? <PaymentQr text={sheet.paymentQr} /> : null}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-8">
          <div>
            <p className="text-[11px] underline underline-offset-2">
              Declaration
            </p>
            <p>{sheet.declaration}</p>
            {receiver}
          </div>
          <div className="flex flex-col items-end justify-between gap-10">
            <p className="font-bold">for {sheet.seller.name}</p>
            <p>{sheet.signature}</p>
          </div>
        </div>
        <p className="mt-3 text-center text-[11px]">
          <span className="border-b border-black px-1">{sheet.footer}</span>
        </p>
      </div>
    </article>
  )
}

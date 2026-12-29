/**
 * CONSOLIDATED DELIVERY NOTE: the sheet a driver carries for the whole run.
 * One numbered block per shop, on A4 landscape, with room for the customer's
 * signature and the delivery status. No prices: the tax invoice carries those.
 */
import {
  RunSheetLayout,
  sheetCell as cell,
  sheetHead as head,
  type RunSheetHeader,
} from "@/features/delivery-notes/RunSheetLayout"
import type { DayStop } from "@/lib/delivery-notes/day-delivery-note"
import { cases } from "@/lib/invoices/bill-sheet"

export type ConsolidatedDeliveryNoteProps = RunSheetHeader & {
  deliveryDate: string | null
  runNumber: string | null
  stops: DayStop[]
}

export function ConsolidatedDeliveryNote({
  deliveryDate,
  runNumber,
  stops,
  ...header
}: ConsolidatedDeliveryNoteProps) {
  const totalCases = stops.reduce((sum, stop) => sum + stop.cases, 0)

  return (
    <RunSheetLayout
      {...header}
      title="CONSOLIDATED DELIVERY NOTE"
      dateLabel="Dispatch Date"
      date={deliveryDate}
      reference={["Run Sheet No", runNumber]}
    >
      <table className="mt-3 w-full table-fixed border-collapse tabular-nums">
        <colgroup>
          {[8, 35, 60, 16, 36, 0, 15, 32, 22].map((width, index) => (
            <col
              key={index}
              style={width ? { width: `${width}mm` } : undefined}
            />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className={head}>No</th>
            <th className={head}>Delivery Number</th>
            <th className={head}>Description</th>
            <th className={head}>Qty (cases)</th>
            <th className={head}>Customer Name</th>
            <th className={head}>Place of Delivery</th>
            <th className={head}>PIN Code</th>
            <th className={head}>Customer Signature</th>
            <th className={head}>Delivery Status</th>
          </tr>
        </thead>
        {/* One body per shop, so a shop is not split across two pages. */}
        {stops.map((stop, index) => {
          const span = Math.max(stop.lines.length, 1)
          return (
            <tbody key={stop.noteId} className="break-inside-avoid">
              {(stop.lines.length ? stop.lines : [null]).map((line, row) => (
                <tr key={line?.id ?? "empty"} className="h-[9mm]">
                  {row === 0 ? (
                    <>
                      <td rowSpan={span} className={`${cell} text-center`}>
                        {index + 1}
                      </td>
                      <td rowSpan={span} className={cell}>
                        <span className="block font-bold whitespace-nowrap">
                          {stop.noteNumber}
                        </span>
                        <span className="block text-[10px] whitespace-nowrap">
                          {stop.orderNumber}
                        </span>
                        {stop.lines.length > 1 ? (
                          <span className="mt-1 block font-bold">
                            {cases(stop.cases)}
                          </span>
                        ) : null}
                      </td>
                    </>
                  ) : null}
                  <td className={cell}>
                    {line?.name}
                    <span className="block text-[9px]">{line?.sku}</span>
                  </td>
                  <td className={`${cell} text-center font-bold`}>
                    {line?.cases}
                  </td>
                  {row === 0 ? (
                    <>
                      <td rowSpan={span} className={cell}>
                        <span className="block font-bold">
                          {stop.customerName}
                        </span>
                        {stop.customerPhone}
                      </td>
                      <td
                        rowSpan={span}
                        className={`${cell} whitespace-pre-line`}
                      >
                        {stop.place}
                      </td>
                      <td rowSpan={span} className={`${cell} text-center`}>
                        {stop.pinCode}
                      </td>
                      <td rowSpan={span} className={cell} />
                      <td rowSpan={span} className={cell} />
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          )
        })}
        <tbody>
          <tr className="font-bold">
            <td colSpan={3} className={`${cell} text-right`}>
              Total ({stops.length}{" "}
              {stops.length === 1 ? "delivery" : "deliveries"})
            </td>
            <td className={`${cell} text-center`}>{totalCases}</td>
            <td colSpan={5} className={cell} />
          </tr>
        </tbody>
      </table>
    </RunSheetLayout>
  )
}

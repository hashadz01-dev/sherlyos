import { useState } from "react"
import { Link } from "react-router"
import {
  formatAccountsMoney,
  waitLabel,
  type AccountsBillsDetail,
} from "@/lib/reports/accounts-overview"

const PAGE = 10

/** Unfinished bills, longest wait first, beside records that can stop a bill. */
export function AccountsBillsTab({ detail }: { detail: AccountsBillsDetail }) {
  const [page, setPage] = useState(0)
  if (!detail.visible) {
    return <p className="text-[13px] text-[#51607a]">Bills are not available.</p>
  }
  const pages = Math.max(Math.ceil(detail.bills.length / PAGE), 1)
  const slice = detail.bills.slice(page * PAGE, page * PAGE + PAGE)
  const blockers = detail.blockers
  const priceOpen = blockers != null && blockers.with_price < blockers.active_items
  const hsnOpen = blockers != null && blockers.with_hsn < blockers.active_items

  return (
    <div className="grid gap-3 xl:grid-cols-12">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-8">
        <h2 className="text-base font-semibold text-[#0f1b33]">Deliveries with an unfinished bill</h2>
        <p className="mb-2 text-[13px] text-[#51607a]">Longest wait first</p>
        {detail.bills.length === 0 ? (
          <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
            No records in this period. Try a longer period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[14px]">
              <thead>
                <tr className="text-[13px] text-[#51607a]">
                  <th className="sticky left-0 bg-white py-2 text-left font-medium">Shop</th>
                  <th className="py-2 text-left font-medium">Next step</th>
                  <th className="py-2 text-left font-medium">With</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                  <th className="py-2 text-right font-medium">Waiting</th>
                </tr>
              </thead>
              <tbody>
                {slice.map((row) => (
                  <tr key={row.dispatch_id} className="border-t border-[#e3e8f1]">
                    <td className="sticky left-0 bg-white py-2">
                      <Link
                        to={row.note_id ? `/invoices/${row.note_id}` : "/invoices"}
                        className="font-semibold hover:underline"
                      >
                        {row.shop_name}
                      </Link>
                    </td>
                    <td className="py-2">
                      <span
                        className={`inline-block rounded-lg px-2 py-0.5 text-[14px] ${
                          row.step === "tally_number"
                            ? "bg-[#fffbeb] text-[#92400e]"
                            : "bg-[#eff6ff] text-[#1d4ed8]"
                        }`}
                      >
                        {row.next_step}
                      </span>
                    </td>
                    <td className="py-2">{row.holder}</td>
                    <td className="py-2 text-right tabular-nums">
                      {row.amount == null ? "Amount not known" : formatAccountsMoney(row.amount)}
                      {row.no_price ? (
                        <span className="mt-0.5 block text-[13px] text-[#51607a]">
                          {(row.missing_prices ?? []).length > 0
                            ? row.missing_prices?.join(", ")
                            : "No price yet"}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 text-right">{waitLabel(row.wait_days)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 ? (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="min-h-9 rounded-lg border border-[#e3e8f1] px-3 text-[13px]"
              disabled={page === 0}
              onClick={() => setPage((value) => Math.max(value - 1, 0))}
            >
              Previous
            </button>
            <button
              type="button"
              className="min-h-9 rounded-lg border border-[#e3e8f1] px-3 text-[13px]"
              disabled={page >= pages - 1}
              onClick={() => setPage((value) => Math.min(value + 1, pages - 1))}
            >
              Next
            </button>
          </div>
        ) : null}
      </section>
      <section className="self-start rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-4">
        <h2 className="text-base font-semibold text-[#0f1b33]">What can stop a bill</h2>
        <p className="text-[13px] text-[#51607a]">Records to complete</p>
        {!blockers ? (
          <p className="mt-3 text-[13px] text-[#51607a]">Item records could not be read.</p>
        ) : !priceOpen && !hsnOpen ? (
          <p className="mt-3 text-[13px] text-[#51607a]">Every active item has a price and an HSN code.</p>
        ) : (
          <div className="mt-3 grid gap-3">
            {priceOpen ? (
              <div>
                <p className="text-[14px]">
                  <b>
                    {blockers.with_price} of {blockers.active_items}
                  </b>{" "}
                  items with a selling price
                </p>
                <div className="mt-2 h-2 rounded bg-[#dfe9fb]">
                  <span
                    className="block h-2 rounded bg-[#2f6fe0]"
                    style={{
                      width: `${blockers.active_items ? (blockers.with_price / blockers.active_items) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
            {hsnOpen ? (
              <div>
                <p className="text-[14px]">
                  <b>
                    {blockers.with_hsn} of {blockers.active_items}
                  </b>{" "}
                  items with an HSN code
                </p>
                <div className="mt-2 h-2 rounded bg-[#dfe9fb]">
                  <span
                    className="block h-2 rounded bg-[#2f6fe0]"
                    style={{
                      width: `${blockers.active_items ? (blockers.with_hsn / blockers.active_items) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
            <p className="text-[13px] text-[#51607a]">
              A bill cannot be prepared without a price. A Tally number cannot be added without GST details.
            </p>
          </div>
        )}
      </section>
    </div>
  )
}

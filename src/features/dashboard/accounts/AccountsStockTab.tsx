import { Link } from "react-router"
import {
  ACCOUNTS_UPDATE_PENDING,
  STOCK_BUY_COVER_DAYS,
  STOCK_BUY_DELIVERY_DAYS,
  STOCK_BUY_ROUND_TO,
  STOCK_BUY_SAFETY_DAYS,
  accountsCountPhrase,
  waitLabel,
  type AccountsStockDetail,
} from "@/lib/reports/accounts-overview"

/** Items to buy. Always the last 30 days, whatever the period button says. */
export function AccountsStockTab({ detail }: { detail: AccountsStockDetail }) {
  if (!detail.visible) {
    return <p className="text-[13px] text-[#51607a]">Stock is not available.</p>
  }
  const delivery = detail.delivery_days ?? STOCK_BUY_DELIVERY_DAYS
  const safety = detail.safety_days ?? STOCK_BUY_SAFETY_DAYS
  const cover = detail.cover_days ?? STOCK_BUY_COVER_DAYS
  const roundTo = detail.round_to ?? STOCK_BUY_ROUND_TO

  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <h2 className="text-base font-semibold text-[#0f1b33]">Items to buy</h2>
      <p className="mb-2 text-[13px] text-[#51607a]">
        Sales per day use cases delivered in the last 30 days. Buy when stock covers {delivery + safety} days
        or less, up to {cover} days of stock, in {roundTo}s.
      </p>
      {detail.unavailable ? (
        <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
          {ACCOUNTS_UPDATE_PENDING}
        </p>
      ) : detail.items.length === 0 ? (
        <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
          No records in this period. Try a longer period.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="text-[13px] text-[#51607a]">
                <th className="sticky left-0 bg-white py-2 text-left font-medium">Item</th>
                <th className="py-2 text-right font-medium">Free cases</th>
                <th className="py-2 text-right font-medium">Sold per day</th>
                <th className="py-2 text-right font-medium">Lasts</th>
                <th className="py-2 text-right font-medium">Buy</th>
              </tr>
            </thead>
            <tbody>
              {detail.items.map((item) => (
                <tr key={item.product_id} className="border-t border-[#e3e8f1]">
                  <td className="sticky left-0 bg-white py-2 font-semibold">{item.name}</td>
                  <td className="py-2 text-right tabular-nums">{item.free_cases}</td>
                  <td className="py-2 text-right tabular-nums">{item.sold_per_day.toFixed(2)}</td>
                  <td className="py-2 text-right">
                    {item.lasts_days == null ? "—" : waitLabel(Math.floor(item.lasts_days))}
                  </td>
                  <td className="py-2 text-right">
                    {item.too_few ? (
                      <span className="text-[13px] text-[#51607a]">Too few sales to tell</span>
                    ) : item.should_buy && item.buy_cases ? (
                      <span className="rounded-lg bg-[#fffbeb] px-2 py-0.5 text-[13px] text-[#92400e]">
                        {accountsCountPhrase(item.buy_cases ?? 0, "case", "cases")}
                      </span>
                    ) : (
                      <span className="rounded-lg bg-[#ecfdf5] px-2 py-0.5 text-[13px] text-[#047857]">
                        Enough
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-[13px]">
        <Link to="/inventory" className="underline">
          Open inventory
        </Link>
      </p>
    </section>
  )
}

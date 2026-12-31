import { useState } from "react"
import { Link } from "react-router"
import {
  formatAccountsDay,
  formatAccountsMoney,
  shopOwesInGroup,
  waitLabel,
  type AccountsAgeGroup,
  type AccountsShopsDetail,
} from "@/lib/reports/accounts-overview"

const PAGE = 10

const GROUP_LABEL: Record<AccountsAgeGroup, string> = {
  "0-7": "0 to 7 days",
  "8-15": "8 to 15 days",
  "16-30": "16 to 30 days",
  "over-30": "over 30 days",
  "no-date": "no delivery date",
}

/** Shops that still owe. A paid-in-full shop is already omitted by the loader. */
export function AccountsShopsTab({
  detail,
  group,
  onClear,
}: {
  detail: AccountsShopsDetail
  group: AccountsAgeGroup | null
  onClear: () => void
}) {
  const [page, setPage] = useState(0)
  if (!detail.visible) {
    return <p className="text-[13px] text-[#51607a]">Shop collections are not available.</p>
  }
  const rows = detail.shops
    .map((shop) => ({ shop, owes: shopOwesInGroup(shop, group) }))
    .filter((row) => row.owes > 0)
    .sort((left, right) => right.owes - left.owes)
  const pages = Math.max(Math.ceil(rows.length / PAGE), 1)
  const slice = rows.slice(page * PAGE, page * PAGE + PAGE)

  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">
          {group ? `Shops with unpaid deliveries from ${GROUP_LABEL[group]} ago` : "Shops that owe money"}
        </h2>
        {group ? (
          <button
            type="button"
            className="min-h-8 rounded-lg bg-[#dfe9fb] px-3 text-[13px] font-medium"
            onClick={onClear}
          >
            Show all shops
          </button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
          No records in this period. Try a longer period.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="text-[13px] text-[#51607a]">
                <th className="sticky left-0 bg-white py-2 text-left font-medium">Shop</th>
                <th className="py-2 text-left font-medium">Route</th>
                <th className="py-2 text-right font-medium">Owes</th>
                <th className="py-2 text-right font-medium">Oldest unpaid</th>
                <th className="py-2 text-right font-medium">Last payment</th>
              </tr>
            </thead>
            <tbody>
              {slice.map(({ shop, owes }) => (
                <tr key={shop.shop_id} className="border-t border-[#e3e8f1]">
                  <td className="sticky left-0 bg-white py-2">
                    <Link to={`/collections/${shop.shop_id}`} className="font-semibold hover:underline">
                      {shop.shop_name}
                    </Link>
                  </td>
                  <td className="py-2">{shop.route_name ?? "—"}</td>
                  <td className="py-2 text-right font-semibold tabular-nums">{formatAccountsMoney(owes)}</td>
                  <td className="py-2 text-right">
                    {shop.oldest_unpaid_days != null && shop.oldest_unpaid_days > 30 ? (
                      <span className="inline-block rounded-lg bg-[#fffbeb] px-2 py-0.5 text-[14px] text-[#92400e]">
                        {waitLabel(shop.oldest_unpaid_days)}
                      </span>
                    ) : (
                      waitLabel(shop.oldest_unpaid_days)
                    )}
                  </td>
                  <td className="py-2 text-right">
                    {shop.last_payment_on
                      ? `${formatAccountsDay(shop.last_payment_on)}, ${shop.last_payment_method ?? ""}`
                      : "—"}
                  </td>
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
  )
}

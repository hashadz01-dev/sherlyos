import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { PETTY_CASH_FLOAT_TARGET } from "@/lib/purchasing/petty-cash-float"
import {
  ACCOUNTS_CASH,
  ACCOUNTS_UPDATE_PENDING,
  formatAccountsDay,
  formatAccountsMoney,
  type AccountsSpendingDetail,
} from "@/lib/reports/accounts-overview"

/** Petty cash step line, spend by category, and the next recurring costs. */
export function AccountsSpendingTab({ detail }: { detail: AccountsSpendingDetail }) {
  const maxSpend = Math.max(...detail.spend.map((row) => row.amount), 1)

  return (
    <div className="grid gap-3 xl:grid-cols-12">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-5">
        <h2 className="text-base font-semibold text-[#0f1b33]">Petty cash book</h2>
        <p className="mb-2 text-[13px] text-[#51607a]">Balance per day, last 30 days</p>
        {!detail.petty_visible || !detail.petty_days ? (
          <p className="text-[13px] text-[#51607a]">Petty cash is not available.</p>
        ) : (
          <div className="h-[190px] min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={detail.petty_days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#e3e8f1" vertical={false} />
                <XAxis
                  dataKey="day"
                  tickFormatter={formatAccountsDay}
                  tick={{ fontSize: 13, fill: "#51607a" }}
                  tickLine={false}
                  interval={4}
                />
                <YAxis
                  tick={{ fontSize: 13, fill: "#51607a" }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <Tooltip
                  labelFormatter={(label) => formatAccountsDay(String(label))}
                  formatter={(value) => [formatAccountsMoney(Number(value ?? 0)), "In hand"]}
                />
                <ReferenceLine
                  y={PETTY_CASH_FLOAT_TARGET}
                  stroke="#51607a"
                  label={{ value: "Target ₹25,000", fill: "#51607a", fontSize: 13 }}
                />
                <Line
                  type="stepAfter"
                  dataKey="balance"
                  stroke={ACCOUNTS_CASH}
                  strokeWidth={2.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-4">
        <h2 className="text-base font-semibold text-[#0f1b33]">Where money went</h2>
        <p className="mb-2 text-[13px] text-[#51607a]">Without staff pay</p>
        {!detail.spend_visible ? (
          <p className="text-[13px] text-[#51607a]">Spending is not available.</p>
        ) : detail.spend_unavailable ? (
          <p className="text-[13px] text-[#51607a]">{ACCOUNTS_UPDATE_PENDING}</p>
        ) : detail.spend.length === 0 ? (
          <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
            No records in this period. Try a longer period.
          </p>
        ) : (
          <ul className="grid gap-1">
            {detail.spend.map((row) => (
              <li
                key={row.name}
                tabIndex={0}
                title={`${row.name}: ${formatAccountsMoney(row.amount)}`}
                className="grid grid-cols-[96px_minmax(0,1fr)_72px] items-center gap-2 text-[13px]"
              >
                <span className="truncate">{row.name}</span>
                <span className="h-4 overflow-hidden rounded-r bg-[#edf2fa]">
                  <span
                    className="block h-4 rounded-r bg-[#2f6fe0]"
                    style={{ width: `${(row.amount / maxSpend) * 100}%` }}
                  />
                </span>
                <strong className="text-right tabular-nums">{formatAccountsMoney(row.amount)}</strong>
              </li>
            ))}
          </ul>
        )}
        {detail.negative_commission ? (
          <p className="mt-2 text-[13px] text-[#51607a]">Negative commission is left out.</p>
        ) : null}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-3">
        <h2 className="text-base font-semibold text-[#0f1b33]">Regular bills due next</h2>
        <p className="mb-2 text-[13px] text-[#51607a]">From recurring costs</p>
        {!detail.recurring_visible || !detail.recurring ? (
          <p className="text-[13px] text-[#51607a]">Recurring costs are not available.</p>
        ) : detail.recurring.length === 0 ? (
          <p className="text-[13px] text-[#51607a]">No records in this period. Try a longer period.</p>
        ) : (
          <table className="w-full text-[14px]">
            <tbody>
              {detail.recurring.map((row) => (
                <tr key={row.id} className="border-t border-[#e3e8f1] first:border-t-0">
                  <td className="py-2">
                    {row.name}
                    <span className="mt-0.5 block text-[13px] text-[#51607a]">
                      {formatAccountsDay(row.next_due_date)}
                      {row.late ? " · Late" : ""}
                    </span>
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatAccountsMoney(row.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

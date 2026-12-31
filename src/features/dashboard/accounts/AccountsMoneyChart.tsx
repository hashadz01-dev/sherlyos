import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  ACCOUNTS_BANK,
  ACCOUNTS_CASH,
  ACCOUNTS_UPI,
  formatAccountsDay,
  formatAccountsMoney,
  type AccountsChartPoint,
} from "@/lib/reports/accounts-overview"

/** Stacked cash, UPI, and bank per day. Animation stays off. */
export function AccountsMoneyChart({
  points,
  saysSevenDays,
  showNumbers,
}: {
  points: AccountsChartPoint[]
  saysSevenDays: boolean
  showNumbers: boolean
}) {
  const heading = saysSevenDays
    ? "Per day, last 7 days"
    : `Per day, last ${points.length} days`

  return (
    <section className="flex h-full min-h-[18rem] flex-col rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">
          Money collected <span className="font-normal text-[#51607a]">{heading}</span>
        </h2>
        <div className="flex gap-3 text-[13px] text-[#51607a]">
          <span>
            <span className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: ACCOUNTS_CASH }} />
            Cash
          </span>
          <span>
            <span className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: ACCOUNTS_UPI }} />
            UPI
          </span>
          <span>
            <span className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: ACCOUNTS_BANK }} />
            Bank
          </span>
        </div>
      </div>
      {points.length === 0 ? (
        <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
          No records in this period. Try a longer period.
        </p>
      ) : (
        <div className="min-h-[256px] min-w-0 flex-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barCategoryGap="28%">
              <CartesianGrid stroke="#e3e8f1" vertical={false} />
              <XAxis
                dataKey="day"
                tickFormatter={formatAccountsDay}
                tick={{ fontSize: 13, fill: "#51607a" }}
                tickLine={false}
                axisLine={{ stroke: "#e3e8f1" }}
                interval={points.length > 10 ? 2 : 0}
              />
              <YAxis
                tickFormatter={(value: number) =>
                  value >= 100000 ? `${value / 100000}L` : value >= 1000 ? `${value / 1000}K` : String(value)
                }
                tick={{ fontSize: 13, fill: "#51607a" }}
                tickLine={false}
                axisLine={false}
                width={42}
              />
              <Tooltip
                labelFormatter={(label) => formatAccountsDay(String(label))}
                formatter={(value, name) => [
                  formatAccountsMoney(Number(value ?? 0)),
                  name === "cash" ? "Cash" : name === "upi" ? "UPI" : "Bank",
                ]}
              />
              <Bar dataKey="cash" stackId="paid" fill={ACCOUNTS_CASH} maxBarSize={24} isAnimationActive={false} />
              <Bar dataKey="upi" stackId="paid" fill={ACCOUNTS_UPI} maxBarSize={24} isAnimationActive={false} />
              <Bar dataKey="bank" stackId="paid" fill={ACCOUNTS_BANK} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {showNumbers && points.length > 0 ? (
        <div className="mt-3 max-h-52 overflow-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[#51607a]">
                <th className="py-1 text-left font-medium">Day</th>
                <th className="py-1 text-right font-medium">Cash</th>
                <th className="py-1 text-right font-medium">UPI</th>
                <th className="py-1 text-right font-medium">Bank</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((point) => (
                <tr key={point.day} className="border-t border-[#e3e8f1]">
                  <td className="py-1">{formatAccountsDay(point.day)}</td>
                  <td className="py-1 text-right tabular-nums">{formatAccountsMoney(point.cash)}</td>
                  <td className="py-1 text-right tabular-nums">{formatAccountsMoney(point.upi)}</td>
                  <td className="py-1 text-right tabular-nums">{formatAccountsMoney(point.bank)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

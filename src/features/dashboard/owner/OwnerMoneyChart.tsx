import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  OWNER_SERIES,
  evenDayTicks,
  formatOwnerDay,
  formatOwnerMoney,
  type OwnerChartPoint,
} from "@/lib/reports/owner-overview"

/** Running delivered value and collected cash. Animation stays off. */
export function OwnerMoneyChart({
  points,
  saysSevenDays,
  showNumbers,
}: {
  points: OwnerChartPoint[]
  saysSevenDays: boolean
  showNumbers: boolean
}) {
  const heading = saysSevenDays
    ? "Running total, last 7 days"
    : `Running total, last ${points.length} days`
  // One even gap, counted back from the last day. 30 days uses every third day.
  const ticks = evenDayTicks(
    points.map((point) => point.day),
    points.length > 10 ? 3 : 1,
  )

  return (
    <section className="flex h-full min-h-[18rem] flex-col rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">
          Money from deliveries{" "}
          <span className="font-normal text-[#51607a]">{heading}</span>
        </h2>
        <div className="flex gap-3 text-[13px] text-[#51607a]">
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[0] }} />
            Delivered value
          </span>
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[1] }} />
            Collected
          </span>
        </div>
      </div>
      {points.length === 0 ? (
        <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
          No records in this period. Try a longer period.
        </p>
      ) : (
        <div className="h-[220px] min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: 28, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#e3e8f1" vertical={false} />
              <XAxis
                dataKey="day"
                ticks={ticks}
                interval={0}
                tickFormatter={formatOwnerDay}
                tick={{ fontSize: 13, fill: "#51607a" }}
                tickLine={false}
                axisLine={{ stroke: "#e3e8f1" }}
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
                labelFormatter={(label) => `Up to ${formatOwnerDay(String(label))}`}
                formatter={(value, name) => [
                  formatOwnerMoney(Number(value ?? 0)),
                  name === "delivered" ? "Delivered value" : "Collected",
                ]}
              />
              <Line
                type="stepAfter"
                dataKey="delivered"
                stroke={OWNER_SERIES[0]}
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="stepAfter"
                dataKey="collected"
                stroke={OWNER_SERIES[1]}
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {showNumbers && points.length > 0 ? (
        <div className="mt-3 max-h-52 overflow-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-[#51607a]">
                <th className="py-1 text-left font-medium">Up to</th>
                <th className="py-1 text-right font-medium">Delivered</th>
                <th className="py-1 text-right font-medium">Collected</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((point) => (
                <tr key={point.day} className="border-t border-[#e3e8f1]">
                  <td className="py-1">{formatOwnerDay(point.day)}</td>
                  <td className="py-1 text-right tabular-nums">{formatOwnerMoney(point.delivered)}</td>
                  <td className="py-1 text-right tabular-nums">{formatOwnerMoney(point.collected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

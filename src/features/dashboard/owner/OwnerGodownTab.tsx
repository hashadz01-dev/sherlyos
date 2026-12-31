import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { OwnerBarList } from "@/features/dashboard/owner/OwnerBarList"
import {
  OWNER_OTHER,
  OWNER_SERIES,
  expiryGroupsAddUp,
  formatOwnerCount,
  formatOwnerDayLabel,
  type OwnerGodownDetail,
} from "@/lib/reports/owner-overview"

const EXPIRY_COLORS = ["#b91c1c", "#0f4a96", "#2370cd", "#519ced", "#84b9f3", OWNER_OTHER]

const SCENARIO_LABEL: Record<string, string> = {
  refill_supply: "Refill supply",
  unloading: "Unloading",
  storage: "Storage",
  loading: "Loading",
  transit: "Transit",
  shop_return: "Shop return",
}

/** Expiry risk, cases in and out, and verified damage. Chart mounts only on this tab. */
export function OwnerGodownTab({
  detail,
  showNumbers,
}: {
  detail: OwnerGodownDetail
  showNumbers: boolean
}) {
  const expiry = detail.expiry
  const expiryRows = expiry
    ? [
        { name: "Expired", value: expiry.expired, color: EXPIRY_COLORS[0] },
        { name: "Within 30 days", value: expiry.within_30, color: EXPIRY_COLORS[1] },
        { name: "31 to 60 days", value: expiry.days_31_60, color: EXPIRY_COLORS[2] },
        { name: "61 to 90 days", value: expiry.days_61_90, color: EXPIRY_COLORS[3] },
        { name: "Over 90 days", value: expiry.over_90, color: EXPIRY_COLORS[4] },
        { name: "No expiry date", value: expiry.no_date, color: EXPIRY_COLORS[5] },
      ]
    : []

  return (
    <div className="grid gap-3 xl:grid-cols-12">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-4">
        <h3 className="text-base font-semibold">Expiry risk</h3>
        <p className="mb-2 text-[13px] text-[#51607a]">Cases on hand, by time left</p>
        {!detail.expiry_visible || !expiry ? (
          <p className="text-[13px] text-[#51607a]">Not available. Stock figures are not available for this login.</p>
        ) : (
          <>
            <OwnerBarList rows={expiryRows} format="count" unit="cases" emptyLabel="No lot stock on hand." />
            {!expiryGroupsAddUp(expiry) ? (
              <p className="mt-2 text-[13px] text-[#51607a]">
                Expiry groups do not add up to lot stock on hand.
              </p>
            ) : null}
          </>
        )}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-5">
        <h3 className="text-base font-semibold">Cases in and out</h3>
        <p className="text-[13px] text-[#51607a]">
          {detail.flow_grouped
            ? "Six days in each group, last 30 days"
            : detail.flow_says_seven_days
              ? "Per day, last 7 days"
              : "Per day"}
        </p>
        <div className="mb-2 flex gap-3 text-[13px] text-[#51607a]">
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[0] }} />
            Received
          </span>
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[1] }} />
            Dispatched
          </span>
        </div>
        {!detail.flow_visible || !detail.flow ? (
          <p className="text-[13px] text-[#51607a]">Not available. Stock figures are not available for this login.</p>
        ) : detail.flow.length === 0 ? (
          <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
            No records in this period. Try a longer period.
          </p>
        ) : (
          <div className="h-[196px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={detail.flow} margin={{ top: 8, right: 36, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#e3e8f1" vertical={false} />
                <XAxis
                  dataKey="label"
                  tickFormatter={formatOwnerDayLabel}
                  tick={{ fontSize: 13, fill: "#51607a" }}
                  tickLine={false}
                />
                <YAxis tick={{ fontSize: 13, fill: "#51607a" }} tickLine={false} axisLine={false} width={36} />
                <Tooltip labelFormatter={(label) => formatOwnerDayLabel(String(label))} />
                <Bar dataKey="received" fill={OWNER_SERIES[0]} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="dispatched" fill={OWNER_SERIES[1]} maxBarSize={24} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {showNumbers && detail.flow && detail.flow.length > 0 ? (
          <table className="mt-3 w-full text-[13px]">
            <thead>
              <tr className="text-[#51607a]">
                <th className="py-1 text-left font-medium">From</th>
                <th className="py-1 text-right font-medium">Received</th>
                <th className="py-1 text-right font-medium">Dispatched</th>
              </tr>
            </thead>
            <tbody>
              {detail.flow.map((row) => (
                <tr key={row.label} className="border-t border-[#e3e8f1]">
                  <td className="py-1">{formatOwnerDayLabel(row.label)}</td>
                  <td className="py-1 text-right">{formatOwnerCount(row.received)}</td>
                  <td className="py-1 text-right">{formatOwnerCount(row.dispatched)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-3">
        <h3 className="text-base font-semibold">Damage</h3>
        <p className="mb-2 text-[13px] text-[#51607a]">Verified cases, by where it happened</p>
        {!detail.damage_visible ? (
          <p className="text-[13px] text-[#51607a]">Not available. Damage figures need damage access.</p>
        ) : (
          <>
            <OwnerBarList
              rows={(detail.damage ?? []).map((row) => ({
                name: SCENARIO_LABEL[row.scenario] ?? row.scenario,
                value: row.cases,
              }))}
              format="count"
              unit="cases"
              emptyLabel="No records in this period. Try a longer period."
            />
            <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#e3e8f1] pt-3">
              <div>
                <b className="block text-lg">{formatOwnerCount(detail.held_cases ?? 0)}</b>
                <span className="text-[13px] text-[#51607a]">cases on hold now</span>
              </div>
              <div>
                <b className="block text-lg">{formatOwnerCount(detail.quarantine_cases ?? 0)}</b>
                <span className="text-[13px] text-[#51607a]">of them in quarantine</span>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  )
}

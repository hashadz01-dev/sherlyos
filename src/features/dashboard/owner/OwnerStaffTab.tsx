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
  OWNER_OTHER,
  OWNER_SERIES,
  formatOwnerCount,
  formatOwnerDay,
  formatOwnerMoney,
  payrollNotCalculated,
  type OwnerStaffDetail,
} from "@/lib/reports/owner-overview"
import { payrollChainSteps } from "@/lib/payroll/rules"

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

function monthName(yearMonth: string) {
  const month = Number(yearMonth.slice(5, 7))
  return MONTHS[month - 1] ?? yearMonth
}

function chainIndex(status: string) {
  if (status === "disbursed") return 3
  if (status === "approved") return 2
  if (status === "reviewed" || status === "hr_ok") return 1
  if (status === "computed") return 0
  return -1
}

/** Daily attendance and this month's payroll totals. No individual pay. */
export function OwnerStaffTab({
  detail,
  showNumbers,
}: {
  detail: OwnerStaffDetail
  showNumbers: boolean
}) {
  const days = detail.attendance ?? []
  const payroll = detail.payroll
  const reached = payroll ? chainIndex(payroll.status) : -1
  const staffScale = Math.max(
    1,
    ...days.map(
      (day) =>
        day.present + day.on_leave + day.no_punch + (day.not_in_yet ?? 0) + (day.no_records ?? 0),
    ),
  )
  const showNotInYet = days.some((day) => (day.not_in_yet ?? 0) > 0)
  const showNoRecords = days.some((day) => (day.no_records ?? 0) > 0)

  return (
    <div className="grid gap-3 xl:grid-cols-12">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-8">
        <h3 className="text-base font-semibold">Attendance</h3>
        <p className="text-[13px] text-[#51607a]">
          Staff per day, last {detail.attendance_says_seven_days ? 7 : days.length} days. Sundays and closed holidays are off.
        </p>
        <div className="mb-2 flex flex-wrap gap-3 text-[13px] text-[#51607a]">
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[0] }} />
            Present
          </span>
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[1] }} />
            On leave
          </span>
          <span>
            <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_SERIES[2] }} />
            No punch
          </span>
          {showNotInYet ? (
            <span>
              <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_OTHER }} />
              Not in yet
            </span>
          ) : null}
          {showNoRecords ? (
            <span>
              <i className="mr-1 inline-block size-2.5 rounded-sm" style={{ background: OWNER_OTHER }} />
              No attendance records
            </span>
          ) : null}
        </div>
        {!detail.attendance_visible ? (
          <p className="text-[13px] text-[#51607a]">Not available. Attendance needs attendance access.</p>
        ) : (
          <div className="h-[196px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days} margin={{ top: 8, right: 28, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#e3e8f1" vertical={false} />
                <XAxis
                  dataKey="day"
                  tickFormatter={formatOwnerDay}
                  tick={{ fontSize: 13, fill: "#51607a" }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, staffScale]}
                  allowDecimals={false}
                  tick={{ fontSize: 13, fill: "#51607a" }}
                  tickLine={false}
                  axisLine={false}
                  width={32}
                />
                <Tooltip
                  labelFormatter={(label) => formatOwnerDay(String(label))}
                  formatter={(value, name) => [
                    formatOwnerCount(Number(value ?? 0)),
                    name === "present"
                      ? "Present"
                      : name === "on_leave"
                        ? "On leave"
                        : name === "not_in_yet"
                          ? "Not in yet"
                          : name === "no_records"
                            ? "No attendance records"
                            : "No punch",
                  ]}
                />
                <Bar dataKey="present" stackId="staff" fill={OWNER_SERIES[0]} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="on_leave" stackId="staff" fill={OWNER_SERIES[1]} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="no_punch" stackId="staff" fill={OWNER_SERIES[2]} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="not_in_yet" stackId="staff" fill={OWNER_OTHER} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="no_records" stackId="staff" fill={OWNER_OTHER} maxBarSize={24} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        {showNumbers && days.length > 0 ? (
          <table className="mt-3 w-full text-[13px]">
            <thead>
              <tr className="text-[#51607a]">
                <th className="py-1 text-left font-medium">Day</th>
                <th className="py-1 text-right font-medium">Present</th>
                <th className="py-1 text-right font-medium">On leave</th>
                <th className="py-1 text-right font-medium">No punch</th>
                {showNotInYet ? <th className="py-1 text-right font-medium">Not in yet</th> : null}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day.day} className="border-t border-[#e3e8f1]">
                  <td className="py-1">
                    {day.off
                      ? `${formatOwnerDay(day.day)} · Off`
                      : day.no_records > 0
                        ? `${formatOwnerDay(day.day)} · No attendance records`
                        : formatOwnerDay(day.day)}
                  </td>
                  <td className="py-1 text-right">{formatOwnerCount(day.present)}</td>
                  <td className="py-1 text-right">{formatOwnerCount(day.on_leave)}</td>
                  <td className="py-1 text-right">
                    {day.no_records > 0 ? "No attendance records" : formatOwnerCount(day.no_punch)}
                  </td>
                  {showNotInYet ? (
                    <td className="py-1 text-right">{formatOwnerCount(day.not_in_yet)}</td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 xl:col-span-4">
        <h3 className="text-base font-semibold">
          {payroll ? `${monthName(payroll.year_month)} payroll` : "Payroll"}
        </h3>
        {!detail.payroll_visible ? (
          <p className="mt-2 text-[13px] text-[#51607a]">Not available. Payroll totals need payroll access.</p>
        ) : !payroll ? (
          <p className="mt-2 text-[13px] text-[#51607a]">No payroll run for this month.</p>
        ) : (
          <>
            <p className="text-[13px] text-[#51607a]">
              {formatOwnerCount(payroll.employee_count)} staff, totals only
            </p>
            <ol className="mt-3 grid grid-cols-4 gap-1">
              {payrollChainSteps.map((step, index) => (
                <li
                  key={step.key}
                  className={`text-[13px] ${index <= reached ? "font-semibold text-[#0f1b33]" : "text-[#51607a]"}`}
                >
                  <span
                    className="mb-1 block h-1.5 rounded"
                    style={{ background: index <= reached ? OWNER_SERIES[0] : "#dfe9fb" }}
                  />
                  {step.label}
                </li>
              ))}
            </ol>
            {payroll.status === "mixed" ? (
              <p className="mt-2 text-[13px] text-[#51607a]">Payroll runs for this month are at different steps.</p>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#e3e8f1] pt-3">
              <div>
                <b className="block text-lg">
                  {payrollNotCalculated(payroll.status) ? "Not calculated yet" : formatOwnerMoney(payroll.net_total)}
                </b>
                <span className="text-[13px] text-[#51607a]">net to pay</span>
              </div>
              <div>
                <b className="block text-lg">
                  {payroll.commission_total == null ? "Not available" : formatOwnerMoney(payroll.commission_total)}
                </b>
                <span className="text-[13px] text-[#51607a]">Commission</span>
                <span className="block text-[13px] text-[#51607a]">Calculated, not paid yet</span>
              </div>
              <div>
                <b className="block text-lg">
                  {payroll.overtime_total == null ? "Not available" : formatOwnerMoney(payroll.overtime_total)}
                </b>
                <span className="text-[13px] text-[#51607a]">Overtime</span>
                <span className="block text-[13px] text-[#51607a]">Calculated, not paid yet</span>
              </div>
              <div>
                <b className="block text-lg">
                  {payroll.batta_earned == null ? "Not available" : formatOwnerMoney(payroll.batta_earned)}
                </b>
                <span className="text-[13px] text-[#51607a]">Batta</span>
                <span className="block text-[13px] text-[#51607a]">Calculated, not paid yet</span>
              </div>
              {(payroll.batta_earned ?? 0) > 0 ? (
                <div>
                  <b className="block text-lg">
                    {payroll.batta_not_added ? "Not added" : formatOwnerMoney(payroll.batta_on_payroll)}
                  </b>
                  <span className="text-[13px] text-[#51607a]">
                    {payroll.batta_not_added ? "batta is not yet on the pay lines" : "batta on payroll"}
                  </span>
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>
    </div>
  )
}

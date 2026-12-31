import {
  ACCOUNTS_UPDATE_PENDING,
  formatAccountsCount,
  formatAccountsMoney,
  payrollStepIndex,
  type AccountsPayDetail,
} from "@/lib/reports/accounts-overview"

const STEPS = ["Calculated", "Verified", "Approved", "Paid"]

function monthLabel(yearMonth: string) {
  const [year, month] = yearMonth.split("-").map(Number)
  return new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "Asia/Kolkata" }).format(
    new Date(Date.UTC(year, (month || 1) - 1, 1)),
  )
}

/** Payroll totals only. Individual pay is never shown. */
export function AccountsPayTab({ detail }: { detail: AccountsPayDetail }) {
  const step = detail.payroll ? payrollStepIndex(detail.payroll.status) : -1
  const max = Math.max(...(detail.commission ?? []).map((row) => row.amount), 1)

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
        <h2 className="text-base font-semibold text-[#0f1b33]">{monthLabel(detail.year_month)} payroll</h2>
        {!detail.payroll_visible || !detail.payroll ? (
          <p className="mt-2 text-[13px] text-[#51607a]">Payroll is not available.</p>
        ) : (
          <>
            <p className="text-[13px] text-[#51607a]">
              {formatAccountsCount(detail.payroll.staff_count)} staff, totals only
            </p>
            <ol className="mt-3 grid grid-cols-4 gap-1.5">
              {STEPS.map((label, index) => (
                <li
                  key={label}
                  className={`text-[13px] ${index <= step ? "font-semibold text-[#0f1b33]" : "text-[#51607a]"}`}
                >
                  <span
                    className={`mb-1.5 block h-1.5 rounded ${index <= step ? "bg-[#2f6fe0]" : "bg-[#dfe9fb]"}`}
                  />
                  {label}
                </li>
              ))}
            </ol>
            <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#e3e8f1] pt-3">
              <div>
                <b className="block text-[20px]">
                  {detail.payroll.net_total == null
                    ? "Not available"
                    : formatAccountsMoney(detail.payroll.net_total)}
                </b>
                <span className="text-[13px] text-[#51607a]">net to pay</span>
              </div>
              <div>
                {detail.payroll.batta_earned == null ? (
                  <>
                    <b className="block text-[20px]">{ACCOUNTS_UPDATE_PENDING}</b>
                    <span className="text-[13px] text-[#51607a]">Calculated, not paid yet</span>
                  </>
                ) : detail.payroll.batta_not_added ? (
                  <>
                    <b className="block text-[20px]">Batta not added</b>
                    <span className="text-[13px] text-[#51607a]">
                      {formatAccountsMoney(detail.payroll.batta_earned)} earned is not on any pay line yet
                    </span>
                  </>
                ) : (
                  <>
                    <b className="block text-[20px]">
                      {step < 0 ? "Not calculated" : STEPS[Math.max(step, 0)]}
                    </b>
                    <span className="text-[13px] text-[#51607a]">this month</span>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </section>
      <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
        <h2 className="text-base font-semibold text-[#0f1b33]">Commission, overtime and batta</h2>
        <p className="mb-2 text-[13px] text-[#51607a]">
          Calculated, not paid yet
          {detail.commission_calculated_at
            ? ` · ${monthLabel(detail.year_month)}, last calculated ${new Intl.DateTimeFormat("en-GB", {
                timeZone: "Asia/Kolkata",
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
              }).format(new Date(detail.commission_calculated_at))}`
            : ` · ${monthLabel(detail.year_month)}`}
        </p>
        {!detail.commission_visible ? (
          <p className="text-[13px] text-[#51607a]">Commission, overtime and batta are not available.</p>
        ) : detail.commission_unavailable || detail.commission == null ? (
          <p className="text-[13px] text-[#51607a]">{ACCOUNTS_UPDATE_PENDING}</p>
        ) : detail.commission.length === 0 ? (
          <p className="rounded-xl bg-[#f4f7fc] px-3 py-4 text-[13px] text-[#51607a]">
            No records in this period. Try a longer period.
          </p>
        ) : (
          <ul className="grid gap-1">
            {detail.commission.map((row) => (
              <li
                key={row.name}
                tabIndex={0}
                className="grid grid-cols-[96px_minmax(0,1fr)_72px] items-center gap-2 text-[13px]"
              >
                <span>{row.name}</span>
                <span className="h-4 overflow-hidden rounded-r bg-[#edf2fa]">
                  <span
                    className="block h-4 rounded-r bg-[#2f6fe0]"
                    style={{ width: `${(row.amount / max) * 100}%` }}
                  />
                </span>
                <strong className="text-right tabular-nums">{formatAccountsMoney(row.amount)}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

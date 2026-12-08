/**
 * Payroll owner oversight — counts, browse tiles, recent runs.
 */
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import {
  ClipboardList,
  FileSearch,
  ScrollText,
  Users,
} from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { fetchPayrollHomeSummary, payrollKeys } from "@/lib/payroll/api"
import {
  formatYearMonthLabel,
  payrollRunStatusLabels,
  payrollRunStatusTones,
  type PayrollRunStatus,
} from "@/lib/payroll/rules"
import { formatInr } from "@/lib/invoices/rules"

export function PayrollHomePage() {
  useDocumentTitle("Payroll", "Owner oversight for monthly payroll runs.")
  const summary = useQuery({
    queryKey: payrollKeys.home,
    queryFn: fetchPayrollHomeSummary,
  })

  const data = summary.data

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Owner oversight"
          description="View payroll packages, run status, statements, and audit. Variable incentives stay manual until later phases."
          action={<PayrollLinks />}
        />
      </div>

      {summary.isLoading ? <LoadingBlock label="Loading payroll summary" /> : null}

      {summary.isError ? (
        <EmptyState
          title="Payroll is not available yet"
          description={
            summary.error instanceof Error
              ? summary.error.message
              : "Apply the M10.1 migration before opening payroll."
          }
        />
      ) : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <SummaryCard label="Employees" value={String(data.employee_count)} />
            <SummaryCard
              label="Month payout"
              value={formatInr(Number(data.month_payout ?? 0))}
              hint="Current calendar month net across visible runs"
            />
            <SummaryCard
              label="Open queries"
              value={String(data.open_queries)}
              hint="Exception flags waiting on review"
            />
          </div>

          <div>
            <h2 className="mb-2 text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
              Browse
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <BrowseTile
                to="/payroll/employees"
                title="Employees"
                subtitle="Pay packages"
                icon={Users}
              />
              <BrowseTile
                to="/payroll/runs"
                title="Run queue"
                subtitle="Statuses & review"
                icon={ClipboardList}
              />
              <BrowseTile
                to="/payroll/audit"
                title="Audit log"
                subtitle="Full trail"
                icon={ScrollText}
              />
              <BrowseTile
                to="/payroll/queries"
                title="Queries"
                subtitle="Exception flags"
                icon={FileSearch}
              />
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
                Recent runs
              </h2>
              <Link to="/payroll/runs" className="text-sm font-medium text-brand">
                View all
              </Link>
            </div>
            {data.runs.length === 0 ? (
              <EmptyState
                title="No payroll runs yet"
                description="Open a monthly run from the Runs screen after pay packages are set."
              />
            ) : (
              <ul className="space-y-2">
                {data.runs.map((run) => (
                  <li
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
                  >
                    <div>
                      <p className="font-medium text-navy">
                        {formatYearMonthLabel(run.year_month)}
                        {run.branch_name ? ` · ${run.branch_name}` : " · All godowns"}
                      </p>
                      <p className="text-sm text-slate-500">
                        {run.employee_count} people · {formatInr(Number(run.net_total))}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge
                        tone={
                          payrollRunStatusTones[run.status as PayrollRunStatus] ??
                          "neutral"
                        }
                      >
                        {payrollRunStatusLabels[run.status as PayrollRunStatus] ??
                          run.status}
                      </StatusBadge>
                      <Link
                        to={`/payroll/runs/${run.id}`}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
                      >
                        Open run
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  )
}

function SummaryCard({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="rounded-2xl bg-white px-4 py-4 ring-1 ring-slate-200/80">
      <p className="text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-navy">{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  )
}

function BrowseTile({
  to,
  title,
  subtitle,
  icon: Icon,
}: {
  to: string
  title: string
  subtitle: string
  icon: typeof Users
}) {
  return (
    <Link
      to={to}
      className="rounded-2xl bg-white px-4 py-4 ring-1 ring-slate-200/80 transition hover:ring-brand/40"
    >
      <Icon className="size-5 text-brand" aria-hidden />
      <p className="mt-3 font-semibold text-navy">{title}</p>
      <p className="text-sm text-slate-500">{subtitle}</p>
    </Link>
  )
}

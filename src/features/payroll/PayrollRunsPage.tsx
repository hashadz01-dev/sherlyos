/**
 * Payroll run queue — open a monthly period run and browse statuses.
 */
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { formatInr } from "@/lib/invoices/rules"
import {
  ensurePayrollPeriod,
  listPayrollRuns,
  openPayrollRun,
  payrollKeys,
} from "@/lib/payroll/api"
import {
  formatYearMonthLabel,
  payrollPermissions,
  payrollRunStatusLabels,
  payrollRunStatusTones,
  type PayrollRunStatus,
} from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"

function currentYearMonth() {
  const now = new Date()
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`
}

export function PayrollRunsPage() {
  useDocumentTitle("Payroll runs", "Monthly payroll run queue.")
  const access = useAccess()
  const canCompute = access.can(payrollPermissions.compute)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [yearMonth, setYearMonth] = useState(currentYearMonth())

  const runs = useQuery({
    queryKey: payrollKeys.runs,
    queryFn: listPayrollRuns,
  })

  const openRun = useMutation({
    mutationFn: async () => {
      const period = await ensurePayrollPeriod(yearMonth)
      return openPayrollRun(period.id, null)
    },
    onSuccess: async (run) => {
      notify.success("Payroll run opened.")
      await queryClient.invalidateQueries({ queryKey: payrollKeys.runs })
      await queryClient.invalidateQueries({ queryKey: payrollKeys.home })
      await navigate(`/payroll/runs/${run.id}`)
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Could not open run.")
    },
  })

  return (
    <section className="space-y-4">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Runs"
          description="Open a company-wide monthly run, then lock, compute, and move it through the control chain."
          action={<PayrollLinks />}
        />
      </div>

      {canCompute ? (
        <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
          <div className="grid gap-1.5">
            <Label htmlFor="payroll-ym">Year month</Label>
            <Input
              id="payroll-ym"
              type="month"
              value={yearMonth}
              onChange={(event) => setYearMonth(event.target.value)}
              className="w-44"
            />
          </div>
          <Button onClick={() => openRun.mutate()} disabled={openRun.isPending}>
            Open company run
          </Button>
        </div>
      ) : null}

      {runs.isLoading ? <LoadingBlock label="Loading runs" /> : null}

      {!runs.isLoading && (runs.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="No runs yet"
          description="Open the first monthly run after pay packages are configured."
        />
      ) : null}

      <ul className="space-y-2">
        {(runs.data ?? []).map((run) => (
          <li
            key={run.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
          >
            <div>
              <p className="font-medium text-navy">
                {formatYearMonthLabel(run.year_month ?? "")}
                {run.branch_name ? ` · ${run.branch_name}` : " · All godowns"}
              </p>
              <p className="text-sm text-slate-500">
                {run.employee_count} people · Net {formatInr(Number(run.net_total))}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge
                tone={
                  payrollRunStatusTones[run.status as PayrollRunStatus] ?? "neutral"
                }
              >
                {payrollRunStatusLabels[run.status as PayrollRunStatus] ?? run.status}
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
    </section>
  )
}

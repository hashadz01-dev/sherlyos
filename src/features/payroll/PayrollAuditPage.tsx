/**
 * Payroll audit — filterable run activity trail.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { listPayrollAuditEvents, payrollKeys } from "@/lib/payroll/api"

const ACTION_OPTIONS = [
  "all",
  "open_payroll_run",
  "lock_payroll_run",
  "compute_payroll_run",
  "hr_ok_payroll_run",
  "mark_reviewed_payroll_run",
  "approve_payroll_run",
  "mark_disbursed_payroll_run",
] as const

export function PayrollAuditPage() {
  useDocumentTitle("Payroll audit", "Payroll run activity trail.")
  const [action, setAction] = useState<string>("all")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [applied, setApplied] = useState({ action: "all", from: "", to: "" })

  const filterKey = useMemo(
    () => `${applied.action}|${applied.from}|${applied.to}`,
    [applied],
  )

  const events = useQuery({
    queryKey: payrollKeys.audit(filterKey),
    queryFn: () =>
      listPayrollAuditEvents({
        action: applied.action,
        from: applied.from || undefined,
        to: applied.to || undefined,
      }),
  })

  return (
    <section className="space-y-4">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Audit"
          description="Who locked, computed, reviewed, approved, or disbursed each run."
          action={<PayrollLinks />}
        />
      </div>

      <div className="grid gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <div className="grid gap-1.5">
          <Label htmlFor="payroll-audit-action">Action</Label>
          <select
            id="payroll-audit-action"
            className="h-8 rounded-lg border border-border bg-background px-2 text-sm"
            value={action}
            onChange={(event) => setAction(event.target.value)}
          >
            {ACTION_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option === "all" ? "All actions" : option}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="payroll-audit-from">From</Label>
          <Input
            id="payroll-audit-from"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="payroll-audit-to">To</Label>
          <Input
            id="payroll-audit-to"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
        <div className="flex items-end">
          <Button
            onClick={() => setApplied({ action, from, to })}
            className="w-full sm:w-auto"
          >
            Apply filters
          </Button>
        </div>
      </div>

      {events.isLoading ? <LoadingBlock label="Loading audit" /> : null}

      {!events.isLoading && (events.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="No audit rows"
          description="Activity appears after payroll runs are opened and moved through the control chain."
        />
      ) : null}

      <ul className="space-y-2">
        {(events.data ?? []).map((row) => (
          <li
            key={row.id}
            className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-navy">
                {row.action.replaceAll("_", " ")}
              </p>
              <Link to={`/payroll/runs/${row.run_id}`} className="text-sm text-brand">
                Open run
              </Link>
            </div>
            <p className="text-sm text-slate-500">
              {new Date(row.occurred_at).toLocaleString()}
            </p>
            {row.metadata && Object.keys(row.metadata).length > 0 ? (
              <pre className="mt-2 overflow-x-auto text-xs text-slate-600">
                {JSON.stringify(row.metadata, null, 2)}
              </pre>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

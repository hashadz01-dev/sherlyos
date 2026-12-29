/**
 * Payroll approval inbox — one list of sent payrolls.
 * Admin approves or rejects; the cash accountant sends from the same card.
 */
import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { hasAdminAccess } from "@/lib/access/admin-role"
import { useAccess } from "@/lib/access/use-access"
import { formatInr } from "@/lib/invoices/rules"
import {
  fetchPayrollMonthChain,
  listPayrollRuns,
  payrollKeys,
  transitionPayrollRun,
  type PayrollRun,
} from "@/lib/payroll/api"
import { formatYearMonthLabel, payrollPermissions } from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"

export function PayrollApprovalPage() {
  useDocumentTitle("Payroll approval", "Review payrolls sent for Admin approval.")
  const access = useAccess()
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  const isAdmin = hasAdminAccess(access.roles)

  const runsQuery = useQuery({
    queryKey: payrollKeys.runs,
    queryFn: listPayrollRuns,
  })

  const visible = useMemo(() => {
    const runs = runsQuery.data ?? []
    return runs.filter((run) => {
      if (run.status === "reviewed" || run.status === "hr_ok") return isAdmin
      if (run.status === "approved") {
        return isAdmin || run.cash_accountant_user_id === userId
      }
      return false
    })
  }, [runsQuery.data, isAdmin, userId])

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Payroll approval"
          description="Payrolls sent for approval appear here. Admin approves or rejects, then the cash accountant sends from the same card."
          action={<PayrollLinks />}
        />
      </div>

      {runsQuery.isLoading ? (
        <LoadingBlock label="Loading payroll approval" />
      ) : null}

      {runsQuery.isError ? (
        <EmptyState
          title="Payroll approval is not available yet"
          description={
            runsQuery.error instanceof Error
              ? runsQuery.error.message
              : "Apply the payroll migrations before opening payroll approval."
          }
        />
      ) : null}

      {runsQuery.data ? (
        visible.length === 0 ? (
          <EmptyState
            title="No payroll sent for approval"
            description="When the verifier sends a calculated month, it appears here."
          />
        ) : (
          <ul className="space-y-4">
            {visible.map((run) => (
              <li key={run.id}>
                <PayrollApprovalCard
                  run={run}
                  canApprove={isAdmin && (run.status === "reviewed" || run.status === "hr_ok")}
                  canSend={
                    run.status === "approved" &&
                    access.can(payrollPermissions.disburse) &&
                    (isAdmin || run.cash_accountant_user_id === userId)
                  }
                />
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  )
}

function PayrollApprovalCard({
  run,
  canApprove,
  canSend,
}: {
  run: PayrollRun
  canApprove: boolean
  canSend: boolean
}) {
  const queryClient = useQueryClient()
  const [remarks, setRemarks] = useState("")
  const [sendRef, setSendRef] = useState("")
  const [openLines, setOpenLines] = useState(false)
  const yearMonth = run.year_month ?? ""
  const monthLabel = formatYearMonthLabel(yearMonth)
  const pending = run.status === "reviewed" || run.status === "hr_ok"

  const linesQuery = useQuery({
    queryKey: payrollKeys.monthChain(yearMonth),
    queryFn: () => fetchPayrollMonthChain(yearMonth),
    enabled: Boolean(yearMonth),
  })
  const actorName = pending
    ? (linesQuery.data?.run?.verifier_name ?? "Verifier")
    : (linesQuery.data?.run?.cash_accountant_name ?? "Cash accountant")

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: payrollKeys.runs }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.home }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.monthChain(yearMonth) }),
    ])
  }

  const approveMut = useMutation({
    mutationFn: () => transitionPayrollRun(run.id, "approve", undefined, remarks),
    onSuccess: async () => {
      notify.success("Payroll approved.")
      await refresh()
    },
    onError: (error) =>
      notify.error(error instanceof Error ? error.message : "Could not approve payroll."),
  })

  const rejectMut = useMutation({
    mutationFn: () => transitionPayrollRun(run.id, "reject", undefined, remarks),
    onSuccess: async () => {
      notify.success("Payroll rejected.")
      await refresh()
    },
    onError: (error) =>
      notify.error(error instanceof Error ? error.message : "Could not reject payroll."),
  })

  const sendMut = useMutation({
    mutationFn: () => transitionPayrollRun(run.id, "disburse", sendRef),
    onSuccess: async () => {
      notify.success("Payroll amount sent.")
      await refresh()
    },
    onError: (error) =>
      notify.error(error instanceof Error ? error.message : "Could not send payroll."),
  })

  return (
    <article className="rounded-2xl bg-white p-5 ring-1 ring-slate-200/80">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-navy">
            Payroll {monthLabel}
            {run.employee_count ? ` · ${run.employee_count} people` : ""}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {actorName} · {formatCardDate(run.created_at)} · Net{" "}
            {formatInr(Number(run.net_total))}
          </p>
          <button
            type="button"
            className="mt-2 text-sm font-medium text-brand hover:underline"
            onClick={() => setOpenLines((open) => !open)}
          >
            {openLines ? "Hide payroll" : "View payroll"}
          </button>
        </div>
        <span
          className={
            pending
              ? "rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800"
              : "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
          }
        >
          {pending ? "Pending" : "Approved"}
        </span>
      </div>

      {openLines ? (
        <ul className="mt-4 space-y-2">
          {linesQuery.isLoading ? (
            <li className="text-sm text-slate-500">Loading payroll lines…</li>
          ) : null}
          {(linesQuery.data?.lines ?? []).map((line) => (
            <li
              key={line.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm"
            >
              <span>
                {line.full_name}
                <span className="text-slate-500"> · {line.designation}</span>
              </span>
              <span className="font-medium text-navy">
                {formatInr(Number(line.net_amount))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {canApprove ? (
        <>
          <label className="mt-4 grid gap-1.5 text-sm font-medium text-navy">
            Remarks (required for reject)
            <textarea
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              placeholder="Remarks (required for reject)"
              rows={3}
              className="rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm font-normal"
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              className="bg-emerald-700 text-white hover:bg-emerald-800"
              onClick={() => approveMut.mutate()}
              disabled={approveMut.isPending || rejectMut.isPending}
            >
              Approve
            </Button>
            <Button
              variant="destructive"
              className="bg-red-700 text-white hover:bg-red-800"
              onClick={() => rejectMut.mutate()}
              disabled={
                approveMut.isPending || rejectMut.isPending || !remarks.trim()
              }
            >
              Reject
            </Button>
          </div>
        </>
      ) : null}

      {canSend ? (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <Input
            placeholder="Send reference"
            value={sendRef}
            onChange={(event) => setSendRef(event.target.value)}
            className="w-48"
          />
          <Button
            onClick={() => sendMut.mutate()}
            disabled={sendMut.isPending || !sendRef.trim()}
          >
            Send
          </Button>
        </div>
      ) : null}
    </article>
  )
}

function formatCardDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString("en-GB")
}

/**
 * Payroll run detail — control chain, manual line edits, statement, activity.
 */
import { useMemo, useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { hasAdminAccess } from "@/lib/access/admin-role"
import { useAccess } from "@/lib/access/use-access"
import { listEmployeeDirectory } from "@/lib/employees/api"
import { formatInr } from "@/lib/invoices/rules"
import {
  computePayrollRun,
  fetchPayrollRun,
  listPayrollPolicies,
  listPayrollRunEvents,
  listPayrollRunLines,
  lockPayrollRun,
  payrollKeys,
  transitionPayrollRun,
  updatePayrollRunLine,
  type PayrollRunLine,
} from "@/lib/payroll/api"
import {
  computePayLine,
  DRAFT_PAYROLL_POLICY,
  formatYearMonthLabel,
  payrollPermissions,
  payrollRunStatuses,
  payrollRunStatusLabels,
  payrollRunStatusTones,
  statutoryPolicyFromRow,
  type PayrollRunStatus,
} from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"

export function PayrollRunDetailPage() {
  const { runId = "" } = useParams()
  const access = useAccess()
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  const isAdmin = hasAdminAccess(access.roles)
  const queryClient = useQueryClient()
  const [disbursedRef, setDisbursedRef] = useState("")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Partial<PayrollRunLine>>({})

  const runQuery = useQuery({
    queryKey: payrollKeys.run(runId),
    queryFn: () => fetchPayrollRun(runId),
    enabled: Boolean(runId),
  })
  const linesQuery = useQuery({
    queryKey: payrollKeys.runLines(runId),
    queryFn: () => listPayrollRunLines(runId),
    enabled: Boolean(runId),
  })
  const eventsQuery = useQuery({
    queryKey: payrollKeys.runEvents(runId),
    queryFn: () => listPayrollRunEvents(runId),
    enabled: Boolean(runId),
  })
  const employeesQuery = useQuery({
    queryKey: ["hr-employees", "directory", "payroll-run"],
    queryFn: listEmployeeDirectory,
  })
  const policiesQuery = useQuery({
    queryKey: payrollKeys.policies,
    queryFn: listPayrollPolicies,
  })

  const run = runQuery.data
  useDocumentTitle(
    run ? `Payroll · ${formatYearMonthLabel(run.year_month ?? "")}` : "Payroll run",
  )

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: payrollKeys.run(runId) }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.runLines(runId) }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.runEvents(runId) }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.runs }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.home }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.queries("open") }),
    ])
  }

  const lockMut = useMutation({
    mutationFn: () => lockPayrollRun(runId),
    onSuccess: async () => {
      notify.success("Run locked.")
      await refresh()
    },
    onError: (e) => notify.error(e instanceof Error ? e.message : "Lock failed."),
  })
  const computeMut = useMutation({
    mutationFn: () => computePayrollRun(runId),
    onSuccess: async () => {
      notify.success("Run computed.")
      await refresh()
    },
    onError: (e) => notify.error(e instanceof Error ? e.message : "Compute failed."),
  })
  const transitionMut = useMutation({
    mutationFn: (action: "hr_ok" | "verify" | "review" | "approve" | "disburse") =>
      transitionPayrollRun(
        runId,
        action,
        action === "disburse" ? disbursedRef : undefined,
      ),
    onSuccess: async (_data, action) => {
      notify.success(`Marked ${action.replace("_", " ")}.`)
      await refresh()
    },
    onError: (e) =>
      notify.error(e instanceof Error ? e.message : "Transition failed."),
  })
  const saveLineMut = useMutation({
    mutationFn: () =>
      updatePayrollRunLine({
        lineId: editingId!,
        salesCommission: Number(draft.sales_commission ?? 0),
        collectionCommission: Number(draft.collection_commission ?? 0),
        deliveryCommission: Number(draft.delivery_commission ?? 0),
        cleaning: Number(draft.cleaning ?? 0),
        incentive: Number(draft.incentive ?? 0),
        overtime: Number(draft.overtime ?? 0),
        batta: Number(draft.batta ?? 0),
        milkUnloading: Number(draft.milk_unloading ?? 0),
        lop: Number(draft.lop ?? 0),
        advanceRequest: Number(draft.advance_request ?? 0),
        otherDeduction: Number(draft.other_deduction ?? 0),
        notes: draft.notes ?? undefined,
      }),
    onSuccess: async () => {
      notify.success("Line updated.")
      setEditingId(null)
      await refresh()
    },
    onError: (e) => notify.error(e instanceof Error ? e.message : "Save failed."),
  })

  const status = run?.status as PayrollRunStatus | undefined
  const chain = useMemo(() => payrollRunStatuses, [])
  const employmentById = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of employeesQuery.data ?? []) map.set(row.id, row.employment_type)
    return map
  }, [employeesQuery.data])
  const policy = useMemo(() => {
    const rows = policiesQuery.data ?? []
    const chosen =
      rows.find((row) => row.status === "active") ??
      rows.find((row) => row.status === "draft") ??
      rows[0]
    return chosen ? statutoryPolicyFromRow(chosen) : DRAFT_PAYROLL_POLICY
  }, [policiesQuery.data])

  if (runQuery.isLoading) return <LoadingBlock label="Loading run" />
  if (!run) {
    return (
      <EmptyState title="Run not found" description="Return to the runs list." />
    )
  }

  return (
    <section className="space-y-6 print:space-y-3">
      <div className="space-y-3 print:hidden">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title={`${formatYearMonthLabel(run.year_month ?? "")} review`}
          description={
            run.branch_name
              ? `Godown: ${run.branch_name}`
              : "Company-wide run. Manual variable earnings edit while open."
          }
          action={<PayrollLinks />}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link to="/payroll/runs" className="text-sm text-brand">
          ← Runs
        </Link>
        <StatusBadge tone={payrollRunStatusTones[status!] ?? "neutral"}>
          {payrollRunStatusLabels[status!] ?? status}
        </StatusBadge>
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          Statement
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5 print:hidden">
        {chain.map((step) => {
          const reached =
            payrollRunStatuses.indexOf(status!) >= payrollRunStatuses.indexOf(step)
          return (
            <span
              key={step}
              className={
                reached
                  ? "rounded-md bg-slate-800 px-2 py-1 text-xs font-medium text-white"
                  : "rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-500"
              }
            >
              {payrollRunStatusLabels[step]}
            </span>
          )
        })}
      </div>

      <div className="flex flex-wrap gap-2 print:hidden">
        {status === "open" && access.can(payrollPermissions.compute) ? (
          <Button onClick={() => lockMut.mutate()} disabled={lockMut.isPending}>
            Lock
          </Button>
        ) : null}
        {(status === "locked" || status === "computed") &&
        access.can(payrollPermissions.compute) ? (
          <Button
            onClick={() => computeMut.mutate()}
            disabled={computeMut.isPending}
          >
            {status === "computed" ? "Recompute" : "Compute"}
          </Button>
        ) : null}
        {(status === "computed" || status === "hr_ok") &&
        Boolean(userId) &&
        run.verifier_user_id === userId ? (
          <Button
            onClick={() => transitionMut.mutate("verify")}
            disabled={transitionMut.isPending}
          >
            Verify and send to Admin
          </Button>
        ) : null}
        {status === "reviewed" && isAdmin ? (
          <Button
            onClick={() => transitionMut.mutate("approve")}
            disabled={transitionMut.isPending}
          >
            Approve payroll
          </Button>
        ) : null}
        {status === "approved" &&
        access.can(payrollPermissions.disburse) &&
        (isAdmin || run.cash_accountant_user_id === userId) ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Send reference"
              value={disbursedRef}
              onChange={(e) => setDisbursedRef(e.target.value)}
              className="w-48"
            />
            <Button
              onClick={() => transitionMut.mutate("disburse")}
              disabled={
                transitionMut.isPending ||
                !disbursedRef.trim() ||
                !run.cash_accountant_user_id
              }
            >
              Send amount
            </Button>
          </div>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="People" value={String(run.employee_count)} />
        <Metric label="Gross" value={formatInr(Number(run.gross_total))} />
        <Metric label="Net" value={formatInr(Number(run.net_total))} />
      </div>

      {run.run_hash ? (
        <p className="break-all text-xs text-slate-500">
          run_hash: {run.run_hash}
          {run.disbursed_reference
            ? ` · Disbursed ref: ${run.disbursed_reference}`
            : ""}
        </p>
      ) : null}

      <div>
        <h2 className="mb-2 text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
          Lines
        </h2>
        {linesQuery.isLoading ? <LoadingBlock label="Loading lines" /> : null}
        <ul className="space-y-2">
          {(linesQuery.data ?? []).map((line) => {
            const computed = computePayLine(
              {
                basic: Number(line.basic),
                da: Number(line.da),
                hra: Number(line.hra),
                travel: Number(line.travel),
                food: Number(line.food),
                salesCommission: Number(line.sales_commission),
                collectionCommission: Number(line.collection_commission),
                deliveryCommission: Number(line.delivery_commission),
                cleaning: Number(line.cleaning),
                incentive: Number(line.incentive),
                overtime: Number(line.overtime),
                batta: Number(line.batta),
                milkUnloading: Number(line.milk_unloading),
                lop: Number(line.lop),
                advanceRequest: Number(line.advance_request),
                otherDeduction: Number(line.other_deduction),
                // Preview uses the run request; compute still caps against outstanding.
                advanceOutstanding: Number(line.advance_request),
                pfApplicable: line.pf_applicable,
                esiApplicable: line.esi_applicable,
                ptApplicable: line.pt_applicable,
                employmentType: employmentById.get(line.employee_id),
              },
              policy,
            )
            return (
            <li
              key={line.id}
              className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-navy">{line.full_name}</p>
                  <p className="text-sm text-slate-500">
                    {line.designation} · {line.employee_code}
                    {employmentById.get(line.employee_id)
                      ? ` · ${employmentById.get(line.employee_id)}`
                      : ""}
                    {line.bank_last4 ? ` · ****${line.bank_last4}` : ""}
                  </p>
                </div>
                <div className="text-right text-sm">
                  <p>T Salary {formatInr(computed.tSalary)}</p>
                  <p className="font-semibold">
                    Net{" "}
                    {formatInr(
                      status === "open" || status === "locked"
                        ? computed.net
                        : Number(line.net_amount),
                    )}
                  </p>
                </div>
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                <Metric label="Tra. Exp" value={formatInr(Number(line.travel))} />
                <Metric
                  label="Sales Commission"
                  value={formatInr(
                    Number(line.sales_commission) +
                      Number(line.collection_commission) +
                      Number(line.delivery_commission),
                  )}
                />
                <Metric label="food allowance" value={formatInr(Number(line.food))} />
                <Metric label="LOP" value={formatInr(Number(line.lop))} />
                <Metric label="ESI CAL. Amount" value={formatInr(computed.esiBase)} />
                <Metric label="ESI" value={formatInr(computed.esi)} />
                <Metric label="PF CAL. Amount" value={formatInr(computed.pfBase)} />
                <Metric label="PF Contribution" value={formatInr(computed.pf)} />
                <Metric label="P. Tax" value={formatInr(computed.pt)} />
                <Metric label="Welfare" value={formatInr(computed.welfare)} />
                <Metric label="Advance" value={formatInr(computed.advance)} />
                <Metric label="Net Amount" value={formatInr(computed.net)} />
              </div>

              {status === "open" && access.can(payrollPermissions.employeesManage) ? (
                <div className="mt-3 print:hidden">
                  {editingId === line.id ? (
                    <div className="grid gap-2 sm:grid-cols-4">
                      {(
                        [
                          ["sales_commission", "Sales comm."],
                          ["collection_commission", "Collection"],
                          ["delivery_commission", "Delivery"],
                          ["cleaning", "Cleaning"],
                          ["incentive", "Incentive"],
                          ["overtime", "OT"],
                          ["batta", "Batta"],
                          ["milk_unloading", "Unloading"],
                          ["lop", "LOP"],
                          ["advance_request", "Advance"],
                          ["other_deduction", "Other ded."],
                        ] as const
                      ).map(([key, label]) => (
                        <label key={key} className="grid gap-1 text-xs">
                          {label}
                          <Input
                            value={String(draft[key] ?? "")}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                          />
                        </label>
                      ))}
                      <label className="grid gap-1 text-xs sm:col-span-2">
                        Notes
                        <Input
                          value={String(draft.notes ?? "")}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, notes: e.target.value }))
                          }
                        />
                      </label>
                      <div className="flex items-end gap-2">
                        <Button
                          size="sm"
                          onClick={() => saveLineMut.mutate()}
                          disabled={saveLineMut.isPending}
                        >
                          Save
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingId(line.id)
                        setDraft(line)
                      }}
                    >
                      Edit manual amounts
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
            )
          })}
        </ul>
      </div>

      <div className="print:hidden">
        <h2 className="mb-2 text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
          Run activity
        </h2>
        <ul className="space-y-2">
          {(eventsQuery.data ?? []).map((event) => (
            <li
              key={event.id}
              className="rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-slate-200/80"
            >
              <p className="font-medium text-navy">{event.action.replaceAll("_", " ")}</p>
              <p className="text-slate-500">
                {new Date(event.occurred_at).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/80">
      <p className="text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold text-navy">{value}</p>
    </div>
  )
}

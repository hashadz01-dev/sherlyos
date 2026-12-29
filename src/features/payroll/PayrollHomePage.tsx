/**
 * Payroll overview — employee count and month payout.
 * Admin assigns month accountants. The assigned verifier can send for approval.
 */
import { useEffect, useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ClipboardCheck, Users } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { PayrollSendSheet } from "@/features/payroll/PayrollSendSheet"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { hasAdminAccess } from "@/lib/access/admin-role"
import { useAccess } from "@/lib/access/use-access"
import { formatInr } from "@/lib/invoices/rules"
import {
  assignPayrollMonthAccountants,
  calculatePayrollMonth,
  fetchPayrollHomeSummary,
  fetchPayrollMonthChain,
  payrollKeys,
  transitionPayrollRun,
} from "@/lib/payroll/api"
import {
  currentPayrollYearMonth,
  type PayrollRunStatus,
} from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"

export function PayrollHomePage() {
  useDocumentTitle("Payroll", "Owner oversight for monthly payroll.")
  const access = useAccess()
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  const queryClient = useQueryClient()
  const isAdmin = hasAdminAccess(access.roles)
  const [yearMonth, setYearMonth] = useState(currentPayrollYearMonth())
  const [verifierId, setVerifierId] = useState("")
  const [cashId, setCashId] = useState("")

  const summary = useQuery({
    queryKey: payrollKeys.home,
    queryFn: fetchPayrollHomeSummary,
  })
  const chain = useQuery({
    queryKey: payrollKeys.monthChain(yearMonth),
    queryFn: () => fetchPayrollMonthChain(yearMonth),
  })

  const data = summary.data
  const month = chain.data
  const run = month?.run ?? null
  const status = (run?.status ?? null) as PayrollRunStatus | null

  useEffect(() => {
    setVerifierId(run?.verifier_user_id ?? "")
    setCashId(run?.cash_accountant_user_id ?? "")
  }, [run?.id, run?.verifier_user_id, run?.cash_accountant_user_id])

  const assignMut = useMutation({
    mutationFn: () =>
      assignPayrollMonthAccountants({
        yearMonth,
        verifierUserId: verifierId || null,
        cashAccountantUserId: cashId || null,
      }),
    onSuccess: async () => {
      notify.success("Payroll accountants assigned.")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: payrollKeys.monthChain(yearMonth) }),
        queryClient.invalidateQueries({ queryKey: payrollKeys.home }),
      ])
    },
    onError: (error) =>
      notify.error(error instanceof Error ? error.message : "Could not assign accountants."),
  })

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: payrollKeys.monthChain(yearMonth) }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.home }),
      queryClient.invalidateQueries({ queryKey: payrollKeys.runs }),
      run?.id
        ? queryClient.invalidateQueries({ queryKey: payrollKeys.runLines(run.id) })
        : Promise.resolve(),
    ])
  }

  const verifyMut = useMutation({
    mutationFn: async () => {
      // Assigned verifier prepares the month, then sends it to Admin.
      if (!status || status === "open" || status === "locked" || status === "computed") {
        await calculatePayrollMonth(yearMonth)
      }
      const latest = await fetchPayrollMonthChain(yearMonth)
      if (!latest.run) throw new Error("Payroll run is not ready to send.")
      return transitionPayrollRun(latest.run.id, "verify")
    },
    onSuccess: async () => {
      notify.success("Payroll sent for Admin approval.")
      await refresh()
    },
    onError: (error) =>
      notify.error(error instanceof Error ? error.message : "Could not send payroll for approval."),
  })

  const canVerify =
    Boolean(userId) &&
    run?.verifier_user_id === userId &&
    (!status ||
      status === "open" ||
      status === "locked" ||
      status === "computed" ||
      status === "hr_ok")

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Owner oversight"
          description={
            isAdmin
              ? "Assign the month accountants. The verifier sends the payroll for Admin approval."
              : "Monthly payroll overview."
          }
          action={<PayrollLinks />}
        />
      </div>

      {summary.isLoading || chain.isLoading ? (
        <LoadingBlock label="Loading payroll overview" />
      ) : null}

      {summary.isError || chain.isError ? (
        <EmptyState
          title="Payroll is not available yet"
          description={
            (summary.error ?? chain.error) instanceof Error
              ? ((summary.error ?? chain.error) as Error).message
              : "Apply the payroll migrations before opening payroll."
          }
        />
      ) : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryCard label="Employees" value={String(data.employee_count)} />
            <SummaryCard
              label="Month payout"
              value={formatInr(Number(run?.net_total ?? data.month_payout ?? 0))}
              hint="Net payable for the selected month"
            />
          </div>

          {isAdmin ? (
            <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-navy">Month accountants</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Admin assigns the verifier and cash accountant for this month.
                  </p>
                </div>
                <Label className="grid gap-1.5 text-sm">
                  Month
                  <Input
                    type="month"
                    value={yearMonth}
                    onChange={(event) => setYearMonth(event.target.value)}
                    className="w-44"
                  />
                </Label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Label className="grid gap-1.5 text-sm">
                  Payroll verifier accountant
                  <select
                    className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
                    value={verifierId}
                    disabled={status === "disbursed"}
                    onChange={(event) => setVerifierId(event.target.value)}
                  >
                    <option value="">Select verifier</option>
                    {(month?.verifier_candidates ?? []).map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.designation
                          ? `${person.full_name} · ${person.designation}`
                          : person.full_name}
                      </option>
                    ))}
                  </select>
                </Label>
                <Label className="grid gap-1.5 text-sm">
                  Payroll Cash accountant
                  <select
                    className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
                    value={cashId}
                    disabled={status === "disbursed"}
                    onChange={(event) => setCashId(event.target.value)}
                  >
                    <option value="">Select cash accountant</option>
                    {(month?.cash_candidates ?? []).map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.designation
                          ? `${person.full_name} · ${person.designation}`
                          : person.full_name}
                      </option>
                    ))}
                  </select>
                </Label>
              </div>
              <Button
                className="mt-3"
                variant="outline"
                onClick={() => assignMut.mutate()}
                disabled={assignMut.isPending || status === "disbursed"}
              >
                Assign accountants
              </Button>
            </div>
          ) : null}

          {canVerify && run ? (
            <PayrollSendSheet
              runId={run.id}
              status={status}
              yearMonth={yearMonth}
              showMonthPicker={!isAdmin}
              sending={verifyMut.isPending}
              onMonthChange={setYearMonth}
              onSend={() => verifyMut.mutate()}
            />
          ) : null}

          <div>
            <h2 className="mb-2 text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
              Browse
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <BrowseTile
                to="/payroll/approval"
                title="Payroll approval"
                subtitle="Payrolls sent for approval"
                icon={ClipboardCheck}
              />
              <BrowseTile
                to="/payroll/employees"
                title="Employees"
                subtitle="Pay packages"
                icon={Users}
              />
            </div>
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

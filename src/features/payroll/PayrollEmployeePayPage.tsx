/**
 * Edit effective-dated pay package and record advances for one HR employee.
 */
import { useEffect, useMemo, useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  getEmployeeProfile,
  getEmployeeStatutory,
} from "@/lib/employees/api"
import { formatInr } from "@/lib/invoices/rules"
import {
  createPayrollAdvance,
  listEmployeePayHistory,
  listPayrollAdvances,
  payrollKeys,
  upsertEmployeePay,
} from "@/lib/payroll/api"
import { payrollPermissions } from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"

function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

export function PayrollEmployeePayPage() {
  const { employeeId = "" } = useParams()
  const access = useAccess()
  const canManage = access.can(payrollPermissions.employeesManage)
  const queryClient = useQueryClient()

  const profile = useQuery({
    queryKey: ["hr-employees", "detail", employeeId],
    queryFn: () => getEmployeeProfile(employeeId),
    enabled: Boolean(employeeId),
  })
  const statutory = useQuery({
    queryKey: ["hr-employees", "statutory", employeeId],
    queryFn: () => getEmployeeStatutory(employeeId),
    enabled: Boolean(employeeId),
  })
  const history = useQuery({
    queryKey: payrollKeys.employeePay(employeeId),
    queryFn: () => listEmployeePayHistory(employeeId),
    enabled: Boolean(employeeId),
  })
  const advances = useQuery({
    queryKey: payrollKeys.advances(employeeId),
    queryFn: () => listPayrollAdvances(employeeId),
    enabled: Boolean(employeeId),
  })

  const current = useMemo(
    () => history.data?.find((row) => row.effective_to == null) ?? history.data?.[0],
    [history.data],
  )

  const [basic, setBasic] = useState("")
  const [da, setDa] = useState("")
  const [hra, setHra] = useState("")
  const [travel, setTravel] = useState("")
  const [food, setFood] = useState("")
  const [advanceAmount, setAdvanceAmount] = useState("")
  const [advanceNote, setAdvanceNote] = useState("")

  useEffect(() => {
    if (!current) return
    setBasic(String(current.basic ?? ""))
    setDa(String(current.da ?? ""))
    setHra(String(current.hra ?? ""))
    setTravel(String(current.travel ?? ""))
    setFood(String(current.food ?? ""))
  }, [current?.id])

  const employee = profile.data?.employee
  useDocumentTitle(
    employee ? `Pay · ${employee.full_name}` : "Pay package",
    "Employee payroll package",
  )

  const savePay = useMutation({
    // effective_from is required by the RPC — use today; no date picker in the UI
    mutationFn: () =>
      upsertEmployeePay({
        employeeId,
        effectiveFrom: todayIso(),
        basic: Number(basic || 0),
        da: Number(da || 0),
        hra: Number(hra || 0),
        travel: Number(travel || 0),
        food: Number(food || 0),
      }),
    onSuccess: async () => {
      notify.success("Pay package saved.")
      await queryClient.invalidateQueries({ queryKey: payrollKeys.payPackages })
      await queryClient.invalidateQueries({
        queryKey: payrollKeys.employeePay(employeeId),
      })
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Could not save pay package.")
    },
  })

  const saveAdvance = useMutation({
    mutationFn: () =>
      createPayrollAdvance({
        employeeId,
        amount: Number(advanceAmount),
        note: advanceNote || undefined,
      }),
    onSuccess: async () => {
      notify.success("Advance recorded.")
      setAdvanceAmount("")
      setAdvanceNote("")
      await queryClient.invalidateQueries({
        queryKey: payrollKeys.advances(employeeId),
      })
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Could not record advance.")
    },
  })

  if (profile.isLoading) return <LoadingBlock label="Loading employee" />
  if (!employee) {
    return (
      <EmptyState
        title="Employee not found"
        description="Return to the payroll employee list."
      />
    )
  }

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title={employee.full_name}
          description={`${employee.designation} · ${employee.employee_code}`}
          action={<PayrollLinks />}
        />
      </div>

      <p className="text-sm">
        <Link to="/payroll/employees" className="text-brand">
          ← Employees
        </Link>
        {" · "}
        <Link to={`/employees/${employee.id}`} className="text-brand">
          HR profile
        </Link>
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
          <h2 className="font-semibold text-navy">Pay package</h2>
          <p className="mt-1 text-sm text-slate-500">
            Fixed Basic / DA / HRA also appear on the HR statutory profile. Sales
            commission, LOP, and other month variables stay on the open payroll run.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Basic" value={basic} onChange={setBasic} disabled={!canManage} />
            <Field label="DA" value={da} onChange={setDa} disabled={!canManage} />
            <Field label="HRA" value={hra} onChange={setHra} disabled={!canManage} />
            <Field label="Travel" value={travel} onChange={setTravel} disabled={!canManage} />
            <Field label="Food" value={food} onChange={setFood} disabled={!canManage} />
          </div>
          {canManage ? (
            <Button
              className="mt-4"
              onClick={() => savePay.mutate()}
              disabled={savePay.isPending}
            >
              Save package
            </Button>
          ) : null}
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
            <h2 className="font-semibold text-navy">Statutory flags</h2>
            <dl className="mt-3 grid gap-2 text-sm">
              <Row label="PF applicable" value={statutory.data?.pf_applicable ? "Yes" : "No"} />
              <Row label="ESI applicable" value={statutory.data?.esi_applicable ? "Yes" : "No"} />
              <Row label="PT applicable" value={statutory.data?.pt_applicable ? "Yes" : "No"} />
              <Row
                label="Basic (HR)"
                value={
                  statutory.data?.basic_salary_ref != null
                    ? formatInr(Number(statutory.data.basic_salary_ref))
                    : "—"
                }
              />
              <Row
                label="PF contribution (HR)"
                value={
                  statutory.data?.pf_contribution_ref != null
                    ? formatInr(Number(statutory.data.pf_contribution_ref))
                    : "—"
                }
              />
              <Row
                label="ESI (HR)"
                value={
                  statutory.data?.esi_contribution_ref != null
                    ? formatInr(Number(statutory.data.esi_contribution_ref))
                    : "—"
                }
              />
            </dl>
            <p className="mt-3 text-xs text-slate-500">
              Edit bank / UAN / fixed PF·ESI amounts on the HR statutory tab.
            </p>
          </div>

          <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
            <h2 className="font-semibold text-navy">Advances</h2>
            {canManage ? (
              <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Input
                  placeholder="Amount"
                  value={advanceAmount}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                />
                <Input
                  placeholder="Note"
                  value={advanceNote}
                  onChange={(e) => setAdvanceNote(e.target.value)}
                />
                <Button
                  onClick={() => saveAdvance.mutate()}
                  disabled={saveAdvance.isPending || !advanceAmount}
                >
                  Add
                </Button>
              </div>
            ) : null}
            <ul className="mt-3 space-y-2 text-sm">
              {(advances.data ?? []).map((row) => (
                <li key={row.id} className="flex justify-between gap-2">
                  <span>
                    {row.granted_on} · {row.status}
                    {row.note ? ` · ${row.note}` : ""}
                  </span>
                  <span className="font-medium">
                    {formatInr(Number(row.outstanding))} / {formatInr(Number(row.amount))}
                  </span>
                </li>
              ))}
              {(advances.data ?? []).length === 0 ? (
                <li className="text-slate-500">No advances.</li>
              ) : null}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  disabled,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  disabled?: boolean
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Input
        type={type}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-medium text-navy">{value}</dd>
    </div>
  )
}

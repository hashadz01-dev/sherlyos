/**
 * Edit effective-dated pay package, preview the salary-statement cubes, and
 * record advances for one HR employee.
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
  commissionBattaKeys,
  getCommissionMonth,
} from "@/lib/commission-batta/api"
import {
  getEmployeeProfile,
  getEmployeeStatutory,
} from "@/lib/employees/api"
import { formatInr } from "@/lib/invoices/rules"
import {
  createPayrollAdvance,
  getEmployeeMonthAmounts,
  listEmployeePayHistory,
  listPayrollAdvances,
  listPayrollPolicies,
  payrollKeys,
  saveEmployeeMonthAmounts,
  upsertEmployeePay,
} from "@/lib/payroll/api"
import {
  computePayLine,
  currentPayrollYearMonth,
  DRAFT_PAYROLL_POLICY,
  payrollPermissions,
  statutoryPolicyFromRow,
} from "@/lib/payroll/rules"
import { notify } from "@/lib/utilities/notify"

function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

/** Parse a typed rupee field; blank or invalid stays 0 so cubes still render. */
function money(value: string) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function PayrollEmployeePayPage() {
  const { employeeId = "" } = useParams()
  const access = useAccess()
  const canManage = access.can(payrollPermissions.employeesManage)
  const queryClient = useQueryClient()
  const yearMonth = currentPayrollYearMonth()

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
  const policies = useQuery({
    queryKey: payrollKeys.policies,
    queryFn: listPayrollPolicies,
  })
  // Month commission is optional: payroll users without Commission access still see cubes.
  const commission = useQuery({
    queryKey: commissionBattaKeys.month(yearMonth),
    queryFn: () => getCommissionMonth(yearMonth),
    enabled: Boolean(employeeId),
    retry: false,
  })
  const monthAmounts = useQuery({
    queryKey: payrollKeys.employeeMonth(employeeId, yearMonth),
    queryFn: () => getEmployeeMonthAmounts(employeeId, yearMonth),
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
  const [salesCommission, setSalesCommission] = useState("0")
  const [lop, setLop] = useState("0")
  const [cleaning, setCleaning] = useState("0")
  const [overtime, setOvertime] = useState("0")
  const [batta, setBatta] = useState("0")
  const [milkUnloading, setMilkUnloading] = useState("0")
  const [advanceAmount, setAdvanceAmount] = useState("")
  const [advanceNote, setAdvanceNote] = useState("")
  const [commissionSeeded, setCommissionSeeded] = useState(false)
  const [monthSeeded, setMonthSeeded] = useState(false)

  useEffect(() => {
    if (!current) return
    setBasic(String(current.basic ?? ""))
    setDa(String(current.da ?? ""))
    setHra(String(current.hra ?? ""))
    setTravel(String(current.travel ?? ""))
    setFood(String(current.food ?? ""))
  }, [current?.id])

  useEffect(() => {
    setCommissionSeeded(false)
    setMonthSeeded(false)
    setSalesCommission("0")
    setLop("0")
    setCleaning("0")
    setOvertime("0")
    setBatta("0")
    setMilkUnloading("0")
  }, [employeeId])

  const savedMonth = monthAmounts.data
  const runLocked = Boolean(savedMonth?.run_status && savedMonth.run_status !== "open")
  const canEditMonth = canManage && !runLocked

  useEffect(() => {
    if (!savedMonth?.line_id || monthSeeded) return
    // Saved run values win over the live commission seed.
    const salesHead =
      Number(savedMonth.sales_commission ?? 0) +
      Number(savedMonth.collection_commission ?? 0) +
      Number(savedMonth.delivery_commission ?? 0)
    setSalesCommission(String(salesHead))
    setLop(String(savedMonth.lop ?? 0))
    setCleaning(String(savedMonth.cleaning ?? 0))
    setOvertime(String(savedMonth.overtime ?? 0))
    setBatta(String(savedMonth.batta ?? 0))
    setMilkUnloading(String(savedMonth.milk_unloading ?? 0))
    setMonthSeeded(true)
    setCommissionSeeded(true)
  }, [savedMonth, monthSeeded])

  const commissionRow = commission.data?.employees.find(
    (row) => row.employee_id === employeeId,
  )

  useEffect(() => {
    if (!commissionRow || commissionSeeded || monthAmounts.isLoading) return
    if (savedMonth?.line_id) return
    // Workbook Sales Commission rolls collection into the same head.
    const salesHead =
      Number(commissionRow.sales ?? 0) +
      Number(commissionRow.collection ?? 0) +
      Number(commissionRow.delivery ?? 0)
    setSalesCommission(String(salesHead))
    setOvertime(String(commissionRow.overtime ?? 0))
    setBatta(String(commissionRow.batta ?? 0))
    setCommissionSeeded(true)
  }, [commissionRow, commissionSeeded, monthAmounts.isLoading, savedMonth?.line_id])

  const employee = profile.data?.employee
  useDocumentTitle(
    employee ? `Pay · ${employee.full_name}` : "Pay package",
    "Employee payroll package",
  )

  const outstandingAdvance = useMemo(
    () =>
      (advances.data ?? [])
        .filter((row) => row.status === "open")
        .reduce((sum, row) => sum + Number(row.outstanding ?? 0), 0),
    [advances.data],
  )

  const policy = useMemo(() => {
    const rows = policies.data ?? []
    const chosen =
      rows.find((row) => row.status === "active") ??
      rows.find((row) => row.status === "draft") ??
      rows[0]
    return chosen ? statutoryPolicyFromRow(chosen) : DRAFT_PAYROLL_POLICY
  }, [policies.data])

  const temporary =
    (employee?.employment_type ?? "").trim().toLowerCase() === "temporary"
  const pfApplicable = Boolean(statutory.data?.pf_applicable) && !temporary
  const esiApplicable = Boolean(statutory.data?.esi_applicable) && !temporary
  const ptApplicable = Boolean(statutory.data?.pt_applicable) && !temporary

  const preview = useMemo(
    () =>
      computePayLine(
        {
          basic: money(basic),
          da: money(da),
          hra: money(hra),
          travel: money(travel),
          food: money(food),
          salesCommission: money(salesCommission),
          cleaning: money(cleaning),
          incentive: 0,
          overtime: money(overtime),
          batta: money(batta),
          milkUnloading: money(milkUnloading),
          lop: money(lop),
          // Preview deducts the open advance balance, matching a recorded advance.
          advanceRequest: outstandingAdvance,
          otherDeduction: 0,
          advanceOutstanding: outstandingAdvance,
          pfApplicable,
          esiApplicable,
          ptApplicable,
          employmentType: employee?.employment_type,
        },
        policy,
      ),
    [
      basic,
      da,
      hra,
      travel,
      food,
      salesCommission,
      cleaning,
      overtime,
      batta,
      milkUnloading,
      lop,
      outstandingAdvance,
      pfApplicable,
      esiApplicable,
      ptApplicable,
      employee?.employment_type,
      policy,
    ],
  )

  const savePay = useMutation({
    // effective_from is required by the RPC — use today; no date picker in the UI
    mutationFn: () =>
      upsertEmployeePay({
        employeeId,
        effectiveFrom: todayIso(),
        basic: money(basic),
        da: money(da),
        hra: money(hra),
        travel: money(travel),
        food: money(food),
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

  const saveMonth = useMutation({
    mutationFn: () =>
      saveEmployeeMonthAmounts({
        employeeId,
        yearMonth,
        salesCommission: money(salesCommission),
        lop: money(lop),
        cleaning: money(cleaning),
        overtime: money(overtime),
        batta: money(batta),
        milkUnloading: money(milkUnloading),
        travel: money(travel),
        food: money(food),
      }),
    onSuccess: async () => {
      notify.success("Month amounts saved.")
      setMonthSeeded(false)
      await queryClient.invalidateQueries({
        queryKey: payrollKeys.employeeMonth(employeeId, yearMonth),
      })
      await queryClient.invalidateQueries({ queryKey: payrollKeys.runs })
      await queryClient.invalidateQueries({ queryKey: payrollKeys.home })
    },
    onError: (error) => {
      notify.error(error instanceof Error ? error.message : "Could not save month amounts.")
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
          description={`${employee.designation} · ${employee.employee_code} · ${employee.employment_type}`}
          action={<PayrollLinks />}
        />
      </div>

      <p className="text-sm">
        <Link to="/payroll/employees" className="text-brand">
          ← Employees
        </Link>
      </p>

      <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
        <h2 className="font-semibold text-navy">Salary statement</h2>
        <p className="mt-1 text-sm text-slate-500">
          {temporary
            ? "Temporary employees skip PF, ESI, P. Tax, and welfare. Net is T Salary minus LOP and advance."
            : "PF applies only when PF is allowed. ESI applies only when the employee is an ESI employee. P. Tax, welfare, and advance come off T Salary after LOP."}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Cube label="BASIC" value={formatInr(money(basic))} />
          <Cube label="DA" value={formatInr(money(da))} />
          <Cube label="HRA" value={formatInr(money(hra))} />
          <Cube label="Tra. Exp" value={formatInr(money(travel))} />
          <Cube label="Sales Commission" value={formatInr(money(salesCommission))} />
          <Cube label="food allowance" value={formatInr(money(food))} />
          <Cube label="LOP" value={formatInr(money(lop))} />
          <Cube label="T Salary" value={formatInr(preview.tSalary)} />
          <Cube label="ESI CAL. Amount" value={formatInr(preview.esiBase)} />
          <Cube label="ESI" value={formatInr(preview.esi)} />
          <Cube label="PF CAL. Amount" value={formatInr(preview.pfBase)} />
          <Cube label="PF Contribution" value={formatInr(preview.pf)} />
          <Cube label="P. Tax" value={formatInr(preview.pt)} />
          <Cube label="Welfare" value={formatInr(preview.welfare)} />
          <Cube label="Advance" value={formatInr(preview.advance)} />
          <Cube label="Net Amount" value={formatInr(preview.net)} emphasize />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="Sales Commission"
            value={salesCommission}
            onChange={setSalesCommission}
            disabled
          />
          <Field label="LOP" value={lop} onChange={setLop} disabled={!canEditMonth} />
          <Field
            label="Cleaning"
            value={cleaning}
            onChange={setCleaning}
            disabled={!canEditMonth}
          />
          <Field label="OT" value={overtime} onChange={setOvertime} disabled />
          <Field label="Batta" value={batta} onChange={setBatta} disabled={!canEditMonth} />
          <Field
            label="MILK UNLOADING"
            value={milkUnloading}
            onChange={setMilkUnloading}
            disabled={!canEditMonth}
          />
        </div>
        {canEditMonth ? (
          <Button
            className="mt-4"
            onClick={() => saveMonth.mutate()}
            disabled={saveMonth.isPending}
          >
            Save month amounts
          </Button>
        ) : null}
        <p className="mt-3 text-xs text-slate-500">
          {runLocked
            ? `Month amounts for ${yearMonth} are locked with the payroll run.`
            : `Save writes these ${yearMonth} amounts onto the open payroll run. Cleaning, OT, batta, and unloading feed T Salary for temporary and simple staff.`}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
          <h2 className="font-semibold text-navy">Pay package</h2>
          <p className="mt-1 text-sm text-slate-500">
            Fixed Basic / DA / HRA / Tra. Exp / food also appear on the HR statutory
            profile. Sales commission, LOP, and other month variables stay on the
            open payroll run.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Basic" value={basic} onChange={setBasic} disabled={!canManage} />
            <Field label="DA" value={da} onChange={setDa} disabled={!canManage} />
            <Field label="HRA" value={hra} onChange={setHra} disabled={!canManage} />
            <Field label="Tra. Exp" value={travel} onChange={setTravel} disabled={!canManage} />
            <Field
              label="food allowance"
              value={food}
              onChange={setFood}
              disabled={!canManage}
            />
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
              <Row label="Employment" value={temporary ? "Temporary" : "Permanent"} />
              <Row label="PF applicable" value={pfApplicable ? "Yes" : "No"} />
              <Row label="ESI applicable" value={esiApplicable ? "Yes" : "No"} />
              <Row label="PT applicable" value={ptApplicable ? "Yes" : "No"} />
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

function Cube({
  label,
  value,
  emphasize,
}: {
  label: string
  value: string
  emphasize?: boolean
}) {
  return (
    <div className="rounded-2xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200/80">
      <p className="text-xs font-semibold tracking-[0.14em] text-slate-500 uppercase">
        {label}
      </p>
      <p
        className={`mt-1 font-semibold text-navy ${emphasize ? "text-xl" : "text-lg"}`}
      >
        {value}
      </p>
    </div>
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

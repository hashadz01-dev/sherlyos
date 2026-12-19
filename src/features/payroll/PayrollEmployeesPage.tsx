/**
 * Payroll pay-config directory — HR employees with current package amounts.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Input } from "@/components/ui/input"
import { PayrollLinks } from "@/features/payroll/PayrollLinks"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { listEmployeeDirectory } from "@/lib/employees/api"
import { formatInr } from "@/lib/invoices/rules"
import { listCurrentPayPackages, payrollKeys } from "@/lib/payroll/api"

export function PayrollEmployeesPage() {
  useDocumentTitle("Payroll employees", "Pay packages for active staff.")
  const [q, setQ] = useState("")

  const employees = useQuery({
    queryKey: ["hr-employees", "directory", "payroll"],
    queryFn: listEmployeeDirectory,
  })
  const packages = useQuery({
    queryKey: payrollKeys.payPackages,
    queryFn: listCurrentPayPackages,
  })

  const packageByEmployee = useMemo(() => {
    const map = new Map<string, NonNullable<typeof packages.data>[number]>()
    for (const row of packages.data ?? []) map.set(row.employee_id, row)
    return map
  }, [packages.data])

  const rows = useMemo(() => {
    const list = (employees.data ?? []).filter((row) => row.status === "active")
    const needle = q.trim().toLowerCase()
    if (!needle) return list
    return list.filter(
      (row) =>
        row.full_name.toLowerCase().includes(needle) ||
        row.employee_code.toLowerCase().includes(needle) ||
        row.designation.toLowerCase().includes(needle),
    )
  }, [employees.data, q])

  return (
    <section className="space-y-4">
      <div className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-brand uppercase">
          Payroll
        </p>
        <PageHeader
          title="Employees"
          description="Open an employee to see the salary-statement cubes: T Salary, PF, ESI, P. Tax, welfare, advance, and net. Temporary staff skip statutory deductions."
          action={<PayrollLinks />}
        />
      </div>

      <Input
        value={q}
        onChange={(event) => setQ(event.target.value)}
        placeholder="Name, code, designation…"
        className="max-w-md"
      />

      {employees.isLoading || packages.isLoading ? (
        <LoadingBlock label="Loading pay packages" />
      ) : null}

      {!employees.isLoading && rows.length === 0 ? (
        <EmptyState
          title="No employees"
          description="Import or add HR employees under Administration first."
        />
      ) : null}

      <ul className="space-y-2">
        {rows.map((row) => {
          const pay = packageByEmployee.get(row.id)
          const basic = pay?.basic ?? 0
          return (
            <li key={row.id}>
              <Link
                to={`/payroll/employees/${row.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200/80 hover:ring-brand/40"
              >
                <div>
                  <p className="font-medium text-navy">{row.full_name}</p>
                  <p className="text-sm text-slate-500">
                    {row.designation} · {row.employee_code} · {row.employment_type}
                    {row.branch_name ? ` · ${row.branch_name}` : ""}
                  </p>
                </div>
                <p className="text-sm font-semibold text-navy">
                  Basic {formatInr(Number(basic))}
                </p>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

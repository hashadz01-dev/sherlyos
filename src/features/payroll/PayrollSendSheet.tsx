/**
 * Verifier payroll sheet — every employee for the month, with Send for approval below.
 */
import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { listEmployeeDirectory } from "@/lib/employees/api"
import { formatInr } from "@/lib/invoices/rules"
import {
  listPayrollPolicies,
  listPayrollRunLines,
  payrollKeys,
  syncPayrollCommissionMonth,
  type PayrollRunLine,
} from "@/lib/payroll/api"
import {
  computePayLine,
  DRAFT_PAYROLL_POLICY,
  statutoryPolicyFromRow,
  type PayrollRunStatus,
} from "@/lib/payroll/rules"

const PAYROLL_SHEET_PAGE_SIZE = 10

export function PayrollSendSheet({
  runId,
  status,
  yearMonth,
  showMonthPicker,
  sending,
  onMonthChange,
  onSend,
}: {
  runId: string
  status: PayrollRunStatus | null
  yearMonth: string
  showMonthPicker: boolean
  sending: boolean
  onMonthChange: (yearMonth: string) => void
  onSend: () => void
}) {
  const linesQuery = useQuery({
    queryKey: payrollKeys.runLines(runId),
    queryFn: async () => {
      // Commission heads land on the sheet without a separate Apply step.
      await syncPayrollCommissionMonth(yearMonth)
      return listPayrollRunLines(runId)
    },
    enabled: Boolean(runId),
  })
  const policiesQuery = useQuery({
    queryKey: payrollKeys.policies,
    queryFn: listPayrollPolicies,
  })
  const employeesQuery = useQuery({
    queryKey: ["hr-employees", "directory", "payroll-send"],
    queryFn: listEmployeeDirectory,
  })

  const policyRow =
    (policiesQuery.data ?? []).find((row) => row.status === "active") ??
    (policiesQuery.data ?? [])[0]
  const policy = policyRow ? statutoryPolicyFromRow(policyRow) : DRAFT_PAYROLL_POLICY
  const employmentById = useMemo(() => {
    const map = new Map<string, string>()
    for (const employee of employeesQuery.data ?? []) {
      map.set(employee.id, String(employee.employment_type ?? "permanent"))
    }
    return map
  }, [employeesQuery.data])

  const rows = useMemo(() => {
    return (linesQuery.data ?? []).map((line) => ({
      line,
      computed: previewLine(line, policy, employmentById.get(line.employee_id)),
    }))
  }, [linesQuery.data, policy, employmentById])

  const [page, setPage] = useState(1)
  const pageCount = Math.max(1, Math.ceil(rows.length / PAYROLL_SHEET_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageRows = rows.slice(
    (currentPage - 1) * PAYROLL_SHEET_PAGE_SIZE,
    currentPage * PAYROLL_SHEET_PAGE_SIZE,
  )

  useEffect(() => {
    setPage(1)
  }, [runId, yearMonth])

  const netTotal = rows.reduce((sum, row) => {
    const stored = status === "computed" || status === "hr_ok"
    return sum + (stored ? Number(row.line.net_amount) : row.computed.net)
  }, 0)

  return (
    <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold text-navy">Payroll sheet</h2>
          <p className="mt-1 text-sm text-slate-500">
            Review every employee, then send this month to Admin.
          </p>
        </div>
        {showMonthPicker ? (
          <Label className="grid gap-1.5 text-sm">
            Month
            <Input
              type="month"
              value={yearMonth}
              onChange={(event) => onMonthChange(event.target.value)}
              className="w-44"
            />
          </Label>
        ) : null}
      </div>

      {linesQuery.isLoading || policiesQuery.isLoading ? (
        <div className="mt-4">
          <LoadingBlock label="Loading payroll sheet" />
        </div>
      ) : (
        <div className="mt-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Basic</TableHead>
                <TableHead>DA</TableHead>
                <TableHead>HRA</TableHead>
                <TableHead>Tra. Exp</TableHead>
                <TableHead>Food</TableHead>
                <TableHead>Commission</TableHead>
                <TableHead>Cleaning</TableHead>
                <TableHead>OT</TableHead>
                <TableHead>Batta</TableHead>
                <TableHead>Unloading</TableHead>
                <TableHead>T Salary</TableHead>
                <TableHead>LOP</TableHead>
                <TableHead>ESI</TableHead>
                <TableHead>PF</TableHead>
                <TableHead>P. Tax</TableHead>
                <TableHead>Welfare</TableHead>
                <TableHead>Advance</TableHead>
                <TableHead>Net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map(({ line, computed }) => {
                const stored = status === "computed" || status === "hr_ok"
                return (
                  <TableRow key={line.id}>
                    <TableCell>
                      <p className="font-medium text-navy">{line.full_name}</p>
                      <p className="text-xs text-slate-500">
                        {line.designation} · {line.employee_code}
                      </p>
                    </TableCell>
                    <TableCell>{formatInr(Number(line.basic))}</TableCell>
                    <TableCell>{formatInr(Number(line.da))}</TableCell>
                    <TableCell>{formatInr(Number(line.hra))}</TableCell>
                    <TableCell>{formatInr(Number(line.travel))}</TableCell>
                    <TableCell>{formatInr(Number(line.food))}</TableCell>
                    <TableCell>
                      {formatInr(
                        Number(line.sales_commission) +
                          Number(line.collection_commission) +
                          Number(line.delivery_commission),
                      )}
                    </TableCell>
                    <TableCell>{formatInr(Number(line.cleaning))}</TableCell>
                    <TableCell>{formatInr(Number(line.overtime))}</TableCell>
                    <TableCell>{formatInr(Number(line.batta))}</TableCell>
                    <TableCell>{formatInr(Number(line.milk_unloading))}</TableCell>
                    <TableCell>{formatInr(computed.tSalary)}</TableCell>
                    <TableCell>{formatInr(Number(line.lop))}</TableCell>
                    <TableCell>{formatInr(computed.esi)}</TableCell>
                    <TableCell>{formatInr(computed.pf)}</TableCell>
                    <TableCell>{formatInr(computed.pt)}</TableCell>
                    <TableCell>{formatInr(computed.welfare)}</TableCell>
                    <TableCell>{formatInr(computed.advance)}</TableCell>
                    <TableCell className="font-semibold text-navy">
                      {formatInr(stored ? Number(line.net_amount) : computed.net)}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">
              Showing {pageRows.length} of {rows.length} people · Net {formatInr(netTotal)}
            </p>
            {pageCount > 1 ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Previous
                </Button>
                <span className="text-sm text-slate-500">
                  Page {currentPage} of {pageCount}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
                >
                  Next
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      <div className="mt-4 flex justify-end">
        <Button onClick={onSend} disabled={sending || rows.length === 0}>
          Send for approval
        </Button>
      </div>
    </div>
  )
}

function previewLine(
  line: PayrollRunLine,
  policy: typeof DRAFT_PAYROLL_POLICY,
  employmentType?: string,
) {
  return computePayLine(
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
      advanceOutstanding: Number(line.advance_request),
      pfApplicable: line.pf_applicable,
      esiApplicable: line.esi_applicable,
      ptApplicable: line.pt_applicable,
      employmentType,
    },
    policy,
  )
}

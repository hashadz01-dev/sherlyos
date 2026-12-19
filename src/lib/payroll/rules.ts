/**
 * M10.1 Payroll rules shared by navigation, screens, and golden compute tests.
 * Server RPCs remain authoritative for every transition and amount.
 */

export const PAYROLL_GROUP = "Payroll" as const

export const payrollPermissions = {
  access: "payroll.access",
  employeesManage: "payroll.employees.manage",
  compute: "payroll.compute",
  hrReview: "payroll.hr_review",
  review: "payroll.review",
  approve: "payroll.approve",
  disburse: "payroll.disburse",
  audit: "payroll.audit",
  policyManage: "payroll.policy.manage",
} as const

export const PAYROLL_VERIFIER_ROLE = "payroll_verifier" as const
export const PAYROLL_CASH_ACCOUNTANT_ROLE = "payroll_cash_accountant" as const

export const payrollNavPermissions = [payrollPermissions.access] as const

export const payrollRunStatuses = [
  "open",
  "locked",
  "computed",
  "hr_ok",
  "reviewed",
  "approved",
  "disbursed",
] as const

export type PayrollRunStatus = (typeof payrollRunStatuses)[number]

export const payrollRunStatusLabels: Record<PayrollRunStatus, string> = {
  open: "Draft",
  locked: "Locked",
  computed: "Calculated",
  hr_ok: "HR OK",
  reviewed: "Sent to admin",
  approved: "Approved",
  disbursed: "Sent",
}

/** Overview chain shown after a month is calculated. */
export const payrollChainSteps = [
  { key: "computed", label: "Calculated" },
  { key: "reviewed", label: "Verified" },
  { key: "approved", label: "Admin approved" },
  { key: "disbursed", label: "Amount sent" },
] as const

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger"

export const payrollRunStatusTones: Record<PayrollRunStatus, StatusTone> = {
  open: "neutral",
  locked: "info",
  computed: "info",
  hr_ok: "info",
  reviewed: "warning",
  approved: "success",
  disbursed: "success",
}

export const payrollQueryStatuses = ["open", "acknowledged", "closed"] as const
export type PayrollQueryStatus = (typeof payrollQueryStatuses)[number]

export type RoundingMode = "nearest" | "up" | "down"

export type StatutoryPolicyInput = {
  pfEmployeeRate: number
  pfEmployerRate: number
  pfWageCeiling: number
  esiEmployeeRate: number
  esiEmployerRate: number
  esiWageCeiling: number
  ptAmount: number
  welfareAmount: number
  rounding: RoundingMode
}

export type EmployeePayLineInput = {
  basic: number
  da: number
  hra: number
  travel: number
  food: number
  salesCommission: number
  collectionCommission?: number
  deliveryCommission?: number
  cleaning: number
  incentive: number
  overtime?: number
  batta: number
  milkUnloading: number
  lop: number
  advanceRequest: number
  otherDeduction: number
  advanceOutstanding: number
  pfApplicable: boolean
  esiApplicable: boolean
  ptApplicable: boolean
  /** Temporary staff skip PF, ESI, P. Tax, and welfare. */
  employmentType?: string | null
}

export type ComputedPayLine = {
  earnings: number
  /** Excel T Salary: earnings before LOP. */
  tSalary: number
  gross: number
  pfBase: number
  esiBase: number
  pf: number
  esi: number
  pfEmployer: number
  esiEmployer: number
  pt: number
  welfare: number
  advance: number
  deductions: number
  net: number
}

export const DRAFT_PAYROLL_POLICY: StatutoryPolicyInput = {
  pfEmployeeRate: 0.12,
  pfEmployerRate: 0.12,
  pfWageCeiling: 25000,
  esiEmployeeRate: 0.0075,
  esiEmployerRate: 0.0325,
  esiWageCeiling: 21000,
  ptAmount: 125,
  welfareAmount: 50,
  rounding: "nearest",
}

/** Map a stored policy row onto the compute input used by screens and tests. */
export function statutoryPolicyFromRow(row: {
  pf_employee_rate: number
  pf_employer_rate: number
  pf_wage_ceiling: number
  esi_employee_rate: number
  esi_employer_rate: number
  esi_wage_ceiling: number
  pt_amount: number
  welfare_amount: number
  rounding: RoundingMode
}): StatutoryPolicyInput {
  return {
    pfEmployeeRate: Number(row.pf_employee_rate),
    pfEmployerRate: Number(row.pf_employer_rate),
    pfWageCeiling: Number(row.pf_wage_ceiling),
    esiEmployeeRate: Number(row.esi_employee_rate),
    esiEmployerRate: Number(row.esi_employer_rate),
    esiWageCeiling: Number(row.esi_wage_ceiling),
    ptAmount: Number(row.pt_amount),
    welfareAmount: Number(row.welfare_amount),
    rounding: row.rounding,
  }
}

/** Current calendar month as YYYY-MM in local time. */
export function currentPayrollYearMonth(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0")
  return `${now.getFullYear()}-${month}`
}

function isTemporaryEmployment(employmentType: string | null | undefined) {
  return (employmentType ?? "").trim().toLowerCase() === "temporary"
}

/** Round INR statutory amounts the same way as app_private.payroll_round_amount. */
export function roundPayrollAmount(value: number, mode: RoundingMode): number {
  if (mode === "up") return Math.ceil(value)
  if (mode === "down") return Math.floor(value)
  return Math.round(value)
}

/**
 * Salary-statement compute used by golden tests and the employee pay preview.
 * Must stay aligned with public.payroll_compute_run.
 *
 * Permanent + PF: PF CAL = min(Basic + DA − LOP, ceiling), PF = 12% rounded.
 * ESI employee: ESI CAL = Basic + DA + HRA + travel + commissions − LOP, ESI = ROUNDUP(0.75%).
 * Temporary staff: no PF, ESI, P. Tax, or welfare.
 */
export function computePayLine(
  line: EmployeePayLineInput,
  policy: StatutoryPolicyInput,
): ComputedPayLine {
  const earnings =
    line.basic +
    line.da +
    line.hra +
    line.travel +
    line.food +
    line.salesCommission +
    (line.collectionCommission ?? 0) +
    (line.deliveryCommission ?? 0) +
    line.cleaning +
    line.incentive +
    (line.overtime ?? 0) +
    line.batta +
    line.milkUnloading

  const tSalary = earnings
  const gross = Math.max(earnings - line.lop, 0)
  const temporary = isTemporaryEmployment(line.employmentType)
  const pfAllowed = !temporary && line.pfApplicable
  const esiAllowed = !temporary && line.esiApplicable
  const ptAllowed = !temporary && line.ptApplicable
  const statutoryStaff =
    !temporary && (line.pfApplicable || line.esiApplicable || line.ptApplicable)

  let pfBase = 0
  let pf = 0
  let pfEmployer = 0
  if (pfAllowed) {
    pfBase = Math.min(Math.max(line.basic + line.da - line.lop, 0), policy.pfWageCeiling)
    pf = roundPayrollAmount(pfBase * policy.pfEmployeeRate, policy.rounding)
    pfEmployer = roundPayrollAmount(pfBase * policy.pfEmployerRate, policy.rounding)
  }

  let esiBase = 0
  let esi = 0
  let esiEmployer = 0
  if (esiAllowed) {
    esiBase = Math.max(
      line.basic +
        line.da +
        line.hra +
        line.travel +
        line.salesCommission +
        (line.collectionCommission ?? 0) +
        (line.deliveryCommission ?? 0) -
        line.lop,
      0,
    )
    // Workbook uses ROUNDUP for ESI, not nearest rupee.
    esi = Math.ceil(esiBase * policy.esiEmployeeRate)
    esiEmployer = Math.ceil(esiBase * policy.esiEmployerRate)
  }

  const ptAmount = policy.ptAmount > 0 ? policy.ptAmount : 125
  const pt = ptAllowed ? ptAmount : 0
  const welfare = statutoryStaff ? policy.welfareAmount : 0
  const advance = Math.min(line.advanceRequest, line.advanceOutstanding)
  const deductions = pf + esi + pt + welfare + advance + line.otherDeduction
  const net = gross - deductions

  return {
    earnings,
    tSalary,
    gross,
    pfBase,
    esiBase,
    pf,
    esi,
    pfEmployer,
    esiEmployer,
    pt,
    welfare,
    advance,
    deductions,
    net,
  }
}

export function formatYearMonthLabel(yearMonth: string) {
  const [y, m] = yearMonth.split("-").map(Number)
  if (!y || !m) return yearMonth
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

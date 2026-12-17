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
  open: "Open",
  locked: "Locked",
  computed: "Computed",
  hr_ok: "HR OK",
  reviewed: "Reviewed",
  approved: "Approved",
  disbursed: "Disbursed",
}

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
}

export type ComputedPayLine = {
  earnings: number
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

/** Round INR statutory amounts the same way as app_private.payroll_round_amount. */
export function roundPayrollAmount(value: number, mode: RoundingMode): number {
  if (mode === "up") return Math.ceil(value)
  if (mode === "down") return Math.floor(value)
  return Math.round(value)
}

/**
 * Pure v1 compute used by golden tests. Must stay aligned with
 * public.payroll_compute_run in the M10.1 migration.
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

  const gross = Math.max(earnings - line.lop, 0)

  let pfBase = 0
  let pf = 0
  let pfEmployer = 0
  if (line.pfApplicable) {
    pfBase = Math.min(gross, policy.pfWageCeiling)
    pf = roundPayrollAmount(pfBase * policy.pfEmployeeRate, policy.rounding)
    pfEmployer = roundPayrollAmount(pfBase * policy.pfEmployerRate, policy.rounding)
  }

  let esiBase = 0
  let esi = 0
  let esiEmployer = 0
  if (line.esiApplicable && gross <= policy.esiWageCeiling) {
    esiBase = gross
    esi = roundPayrollAmount(esiBase * policy.esiEmployeeRate, policy.rounding)
    esiEmployer = roundPayrollAmount(
      esiBase * policy.esiEmployerRate,
      policy.rounding,
    )
  }

  const pt = line.ptApplicable ? policy.ptAmount : 0
  const welfare = policy.welfareAmount
  const advance = Math.min(line.advanceRequest, line.advanceOutstanding)
  const deductions = pf + esi + pt + welfare + advance + line.otherDeduction
  const net = gross - deductions

  return {
    earnings,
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

/**
 * M10.1 Payroll browser API — table reads + gated RPCs.
 * Missing migration surfaces as empty lists / clear errors (M8.3 pattern).
 */

import { callRpc, isMissingDatabaseObject } from "@/lib/masters/api"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import type { PayrollQueryStatus, PayrollRunStatus } from "@/lib/payroll/rules"

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  return supabase
}

export const payrollKeys = {
  all: ["payroll"] as const,
  home: ["payroll", "home"] as const,
  monthChain: (yearMonth: string) => ["payroll", "month-chain", yearMonth] as const,
  components: ["payroll", "components"] as const,
  policies: ["payroll", "policies"] as const,
  periods: ["payroll", "periods"] as const,
  runs: ["payroll", "runs"] as const,
  run: (id: string) => ["payroll", "run", id] as const,
  runLines: (id: string) => ["payroll", "run-lines", id] as const,
  runEvents: (id: string) => ["payroll", "run-events", id] as const,
  payPackages: ["payroll", "pay-packages"] as const,
  employeePay: (employeeId: string) =>
    ["payroll", "employee-pay", employeeId] as const,
  employeeMonth: (employeeId: string, yearMonth: string) =>
    ["payroll", "employee-month", employeeId, yearMonth] as const,
  advances: (employeeId?: string) =>
    ["payroll", "advances", employeeId ?? "all"] as const,
  queries: (status: string) => ["payroll", "queries", status] as const,
  audit: (filters: string) => ["payroll", "audit", filters] as const,
}

export type PayrollPeriod = {
  id: string
  year_month: string
  period_start: string
  period_end: string
  status: "open" | "locked"
}

export type PayrollRun = {
  id: string
  period_id: string
  branch_id: string | null
  status: PayrollRunStatus
  run_hash: string | null
  disbursed_reference: string | null
  employee_count: number
  gross_total: number
  deduction_total: number
  net_total: number
  version: number
  created_at: string
  year_month?: string
  branch_name?: string | null
  verifier_user_id?: string | null
  cash_accountant_user_id?: string | null
}

export type PayrollRunLine = {
  id: string
  run_id: string
  employee_id: string
  employee_code: string
  full_name: string
  designation: string
  branch_id: string | null
  branch_name: string | null
  bank_last4: string | null
  pf_applicable: boolean
  esi_applicable: boolean
  pt_applicable: boolean
  basic: number
  da: number
  hra: number
  travel: number
  food: number
  sales_commission: number
  collection_commission: number
  delivery_commission: number
  cleaning: number
  incentive: number
  overtime: number
  batta: number
  milk_unloading: number
  lop: number
  advance_request: number
  other_deduction: number
  gross_amount: number
  deduction_amount: number
  net_amount: number
  flags: string[] | unknown
  notes: string | null
}

export type PayrollEmployeePay = {
  id: string
  employee_id: string
  effective_from: string
  effective_to: string | null
  basic: number
  da: number
  hra: number
  travel: number
  food: number
  notes: string | null
}

export type PayrollAdvance = {
  id: string
  employee_id: string
  granted_on: string
  amount: number
  outstanding: number
  note: string | null
  status: "open" | "settled" | "cancelled"
}

export type PayrollQuery = {
  id: string
  run_id: string
  run_line_id: string | null
  status: PayrollQueryStatus
  reason_code: string
  detail: string | null
  created_at: string
}

export type PayrollRunEvent = {
  id: string
  run_id: string
  actor_id: string | null
  action: string
  metadata: Record<string, unknown>
  occurred_at: string
}

export type PayrollHomeSummary = {
  employee_count: number
  open_queries: number
  month_payout: number
  runs: Array<{
    id: string
    status: PayrollRunStatus
    net_total: number
    employee_count: number
    created_at: string
    year_month: string
    branch_name: string | null
  }>
}

export type PayrollStatutoryPolicy = {
  id: string
  code: string
  label: string
  status: "draft" | "active" | "retired"
  effective_from: string
  pf_employee_rate: number
  pf_employer_rate: number
  pf_wage_ceiling: number
  esi_employee_rate: number
  esi_employer_rate: number
  esi_wage_ceiling: number
  pt_amount: number
  welfare_amount: number
  rounding: "nearest" | "up" | "down"
  source_note: string | null
}

async function loadTable<T>(
  table: string,
  columns: string,
  orderBy: string,
): Promise<T[]> {
  const supabase = client()
  try {
    return (await fetchAllRows((from, to) =>
      supabase.from(table).select(columns).order(orderBy).order("id").range(from, to),
    )) as T[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function fetchPayrollHomeSummary() {
  try {
    return await callRpc<PayrollHomeSummary>("payroll_home_summary", {})
  } catch (error) {
    if (isMissingDatabaseObject(error)) {
      return {
        employee_count: 0,
        open_queries: 0,
        month_payout: 0,
        runs: [],
      } satisfies PayrollHomeSummary
    }
    throw error
  }
}

export async function listPayrollPeriods() {
  return loadTable<PayrollPeriod>(
    "payroll_periods",
    "id, year_month, period_start, period_end, status",
    "year_month",
  )
}

export async function listPayrollRuns() {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("payroll_runs")
        .select(
          "id, period_id, branch_id, status, run_hash, disbursed_reference, employee_count, gross_total, deduction_total, net_total, version, created_at, verifier_user_id, cash_accountant_user_id, payroll_periods(year_month), branches(name)",
        )
        .order("created_at", { ascending: false })
        .range(from, to),
    )
    return (rows as Array<Record<string, unknown>>).map((row) => {
      const period = row.payroll_periods as { year_month?: string } | null
      const branch = row.branches as { name?: string } | null
      return {
        id: row.id as string,
        period_id: row.period_id as string,
        branch_id: (row.branch_id as string | null) ?? null,
        status: row.status as PayrollRunStatus,
        run_hash: (row.run_hash as string | null) ?? null,
        disbursed_reference: (row.disbursed_reference as string | null) ?? null,
        employee_count: Number(row.employee_count ?? 0),
        gross_total: Number(row.gross_total ?? 0),
        deduction_total: Number(row.deduction_total ?? 0),
        net_total: Number(row.net_total ?? 0),
        version: Number(row.version ?? 1),
        created_at: row.created_at as string,
        year_month: period?.year_month,
        branch_name: branch?.name ?? null,
        verifier_user_id: (row.verifier_user_id as string | null) ?? null,
        cash_accountant_user_id: (row.cash_accountant_user_id as string | null) ?? null,
      } satisfies PayrollRun
    })
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function fetchPayrollRun(runId: string) {
  const runs = await listPayrollRuns()
  return runs.find((run) => run.id === runId) ?? null
}

export async function listPayrollRunLines(runId: string) {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("payroll_run_lines")
        .select("*")
        .eq("run_id", runId)
        .order("full_name")
        .range(from, to),
    )
    return rows as PayrollRunLine[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function listPayrollRunEvents(runId: string) {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("payroll_run_events")
        .select("id, run_id, actor_id, action, metadata, occurred_at")
        .eq("run_id", runId)
        .order("occurred_at", { ascending: false })
        .range(from, to),
    )
    return rows as PayrollRunEvent[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function listCurrentPayPackages() {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("payroll_employee_pay")
        .select("*")
        .is("effective_to", null)
        .order("effective_from", { ascending: false })
        .range(from, to),
    )
    return rows as PayrollEmployeePay[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function listEmployeePayHistory(employeeId: string) {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("payroll_employee_pay")
        .select("*")
        .eq("employee_id", employeeId)
        .order("effective_from", { ascending: false })
        .range(from, to),
    )
    return rows as PayrollEmployeePay[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function listPayrollAdvances(employeeId?: string) {
  const supabase = client()
  try {
    let query = supabase
      .from("payroll_advances")
      .select("*")
      .order("granted_on", { ascending: false })
    if (employeeId) query = query.eq("employee_id", employeeId)
    const rows = await fetchAllRows((from, to) => query.range(from, to))
    return rows as PayrollAdvance[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function listPayrollQueries(status: PayrollQueryStatus | "all") {
  const supabase = client()
  try {
    let query = supabase
      .from("payroll_queries")
      .select("*")
      .order("created_at", { ascending: false })
    if (status !== "all") query = query.eq("status", status)
    const rows = await fetchAllRows((from, to) => query.range(from, to))
    return rows as PayrollQuery[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function listPayrollPolicies() {
  return loadTable<PayrollStatutoryPolicy>(
    "payroll_statutory_policies",
    "id, code, label, status, effective_from, pf_employee_rate, pf_employer_rate, pf_wage_ceiling, esi_employee_rate, esi_employer_rate, esi_wage_ceiling, pt_amount, welfare_amount, rounding, source_note",
    "effective_from",
  )
}

export async function listPayrollAuditEvents(filters?: {
  action?: string
  from?: string
  to?: string
}) {
  const supabase = client()
  try {
    let query = supabase
      .from("payroll_run_events")
      .select("id, run_id, actor_id, action, metadata, occurred_at")
      .order("occurred_at", { ascending: false })
    if (filters?.action && filters.action !== "all") {
      query = query.eq("action", filters.action)
    }
    if (filters?.from) query = query.gte("occurred_at", filters.from)
    if (filters?.to) query = query.lte("occurred_at", `${filters.to}T23:59:59.999Z`)
    const rows = await fetchAllRows((from, to) => query.range(from, to))
    return rows as PayrollRunEvent[]
  } catch (error) {
    if (isMissingDatabaseObject(error)) return []
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export function upsertEmployeePay(input: {
  employeeId: string
  effectiveFrom: string
  basic: number
  da: number
  hra: number
  travel: number
  food: number
  notes?: string
}) {
  return callRpc<PayrollEmployeePay>("payroll_upsert_employee_pay", {
    p_employee_id: input.employeeId,
    p_effective_from: input.effectiveFrom,
    p_basic: input.basic,
    p_da: input.da,
    p_hra: input.hra,
    p_travel: input.travel,
    p_food: input.food,
    p_notes: input.notes ?? null,
  })
}

export function createPayrollAdvance(input: {
  employeeId: string
  amount: number
  grantedOn?: string
  note?: string
}) {
  return callRpc<PayrollAdvance>("payroll_create_advance", {
    p_employee_id: input.employeeId,
    p_amount: input.amount,
    p_granted_on: input.grantedOn ?? null,
    p_note: input.note ?? null,
  })
}

export function activatePayrollPolicy(policyId: string) {
  return callRpc<PayrollStatutoryPolicy>("payroll_activate_policy", {
    p_policy_id: policyId,
  })
}

export type PayrollEmployeeMonthAmounts = {
  run_id: string
  run_status: PayrollRunStatus
  year_month: string
  line_id?: string
  sales_commission?: number
  collection_commission?: number
  delivery_commission?: number
  cleaning?: number
  overtime?: number
  batta?: number
  milk_unloading?: number
  lop?: number
  travel?: number
  food?: number
}

export async function getEmployeeMonthAmounts(employeeId: string, yearMonth: string) {
  try {
    return await callRpc<PayrollEmployeeMonthAmounts | null>(
      "payroll_get_employee_month_amounts",
      {
        p_employee_id: employeeId,
        p_year_month: yearMonth,
      },
    )
  } catch (error) {
    if (isMissingDatabaseObject(error)) return null
    throw error
  }
}

export function saveEmployeeMonthAmounts(input: {
  employeeId: string
  yearMonth: string
  salesCommission: number
  lop: number
  cleaning: number
  overtime: number
  batta: number
  milkUnloading: number
  travel?: number
  food?: number
}) {
  return callRpc<PayrollEmployeeMonthAmounts>("payroll_save_employee_month_amounts", {
    p_employee_id: input.employeeId,
    p_year_month: input.yearMonth,
    p_sales_commission: input.salesCommission,
    p_lop: input.lop,
    p_cleaning: input.cleaning,
    p_overtime: input.overtime,
    p_batta: input.batta,
    p_milk_unloading: input.milkUnloading,
    p_travel: input.travel ?? null,
    p_food: input.food ?? null,
  })
}

export function ensurePayrollPeriod(yearMonth: string) {
  return callRpc<PayrollPeriod>("payroll_ensure_period", {
    p_year_month: yearMonth,
  })
}

export function openPayrollRun(periodId: string, branchId?: string | null) {
  return callRpc<PayrollRun>("payroll_open_run", {
    p_period_id: periodId,
    p_branch_id: branchId ?? null,
  })
}

export function updatePayrollRunLine(input: {
  lineId: string
  salesCommission?: number
  collectionCommission?: number
  deliveryCommission?: number
  cleaning?: number
  incentive?: number
  overtime?: number
  batta?: number
  milkUnloading?: number
  lop?: number
  advanceRequest?: number
  otherDeduction?: number
  notes?: string
}) {
  return callRpc<PayrollRunLine>("payroll_update_run_line", {
    p_line_id: input.lineId,
    p_sales_commission: input.salesCommission ?? null,
    p_collection_commission: input.collectionCommission ?? null,
    p_delivery_commission: input.deliveryCommission ?? null,
    p_cleaning: input.cleaning ?? null,
    p_incentive: input.incentive ?? null,
    p_overtime: input.overtime ?? null,
    p_batta: input.batta ?? null,
    p_milk_unloading: input.milkUnloading ?? null,
    p_lop: input.lop ?? null,
    p_advance_request: input.advanceRequest ?? null,
    p_other_deduction: input.otherDeduction ?? null,
    p_notes: input.notes ?? null,
  })
}

export type PayrollAccountantOption = {
  id: string
  full_name: string
  designation?: string
}

export type PayrollMonthChain = {
  year_month: string
  run: {
    id: string
    status: PayrollRunStatus
    employee_count: number
    gross_total: number
    deduction_total: number
    net_total: number
    disbursed_reference: string | null
    verifier_user_id: string | null
    cash_accountant_user_id: string | null
    verifier_name: string | null
    cash_accountant_name: string | null
  } | null
  lines: Array<{
    id: string
    employee_id: string
    full_name: string
    employee_code: string
    designation: string
    gross_amount: number
    deduction_amount: number
    net_amount: number
  }>
  verifier_candidates: PayrollAccountantOption[]
  cash_candidates: PayrollAccountantOption[]
}

export async function fetchPayrollMonthChain(yearMonth: string) {
  try {
    return await callRpc<PayrollMonthChain>("payroll_month_chain", {
      p_year_month: yearMonth,
    })
  } catch (error) {
    if (isMissingDatabaseObject(error)) {
      return {
        year_month: yearMonth,
        run: null,
        lines: [],
        verifier_candidates: [],
        cash_candidates: [],
      } satisfies PayrollMonthChain
    }
    throw error
  }
}

export function assignPayrollMonthAccountants(input: {
  yearMonth: string
  verifierUserId: string | null
  cashAccountantUserId: string | null
}) {
  return callRpc<PayrollMonthChain>("payroll_assign_month_accountants", {
    p_year_month: input.yearMonth,
    p_verifier_user_id: input.verifierUserId,
    p_cash_accountant_user_id: input.cashAccountantUserId,
  })
}

export function calculatePayrollMonth(yearMonth: string) {
  return callRpc<PayrollMonthChain>("payroll_calculate_month", {
    p_year_month: yearMonth,
  })
}

export function syncPayrollCommissionMonth(yearMonth: string) {
  return callRpc<{ year_month: string; updated_lines: number }>(
    "payroll_sync_commission_month",
    { p_year_month: yearMonth },
  )
}

export function lockPayrollRun(runId: string) {
  return callRpc<PayrollRun>("payroll_lock_run", { p_run_id: runId })
}

export function computePayrollRun(runId: string) {
  return callRpc<PayrollRun>("payroll_compute_run", { p_run_id: runId })
}

export function transitionPayrollRun(
  runId: string,
  action: "hr_ok" | "verify" | "review" | "approve" | "reject" | "disburse",
  disbursedReference?: string,
  note?: string,
) {
  return callRpc<PayrollRun>("payroll_transition_run", {
    p_run_id: runId,
    p_action: action,
    p_disbursed_reference: disbursedReference ?? null,
    p_note: note ?? null,
  })
}

export function setPayrollQueryStatus(queryId: string, status: PayrollQueryStatus) {
  return callRpc<PayrollQuery>("payroll_set_query_status", {
    p_query_id: queryId,
    p_status: status,
  })
}

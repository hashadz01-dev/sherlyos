import { callRpc } from "@/lib/masters/api"

export type SalesCommissionPlan = {
  id: string
  salesperson_id: string
  salesperson_name: string
  period_start: string
  period_end: string
  target_amount: number
  base_rate_pct: number
  revised_rate_pct: number
  status: "active" | "closed"
  created_at: string
  updated_at: string
}

export type SalesCommissionProgress = {
  delivered_invoice_sum: number
  commission_earned: number
  ledger_count: number
  pct_to_target: number
  rate_in_force_pct: number
  target_attained: boolean
}

export type SalesCommissionLedgerRow = {
  id: string
  order_id: string
  dispatch_id: string
  invoice_note_id: string
  invoice_amount: number
  rate_pct_applied: number
  commission_amount: number
  progress_before: number
  progress_after: number
  delivered_at: string
  credited_at: string
}

export type SalesCommissionProgressPayload = {
  plan: SalesCommissionPlan
  progress: SalesCommissionProgress
  ledger: SalesCommissionLedgerRow[]
}

export const salesCommissionKeys = {
  all: ["sales-commission"] as const,
  list: (salespersonId?: string | null, status?: string | null) =>
    [...salesCommissionKeys.all, "list", salespersonId ?? "all", status ?? "all"] as const,
  detail: (planId: string) => [...salesCommissionKeys.all, "detail", planId] as const,
}

export function listSalesCommissionPlans(options?: {
  salespersonId?: string | null
  status?: string | null
}) {
  return callRpc<SalesCommissionProgressPayload[]>("list_sales_commission_plans", {
    p_salesperson_id: options?.salespersonId ?? null,
    p_status: options?.status ?? null,
  })
}

export function getSalesCommissionProgress(planId: string) {
  return callRpc<SalesCommissionProgressPayload>("get_sales_commission_progress", {
    p_plan_id: planId,
  })
}

export function upsertSalesCommissionPlan(input: {
  salespersonId: string
  periodStart: string
  periodEnd: string
  targetAmount: number
  baseRatePct: number
  revisedRatePct: number
  planId?: string | null
  status?: "active" | "closed"
}) {
  return callRpc<SalesCommissionProgressPayload>("upsert_sales_commission_plan", {
    p_salesperson_id: input.salespersonId,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_target_amount: input.targetAmount,
    p_base_rate_pct: input.baseRatePct,
    p_revised_rate_pct: input.revisedRatePct,
    p_plan_id: input.planId ?? null,
    p_status: input.status ?? "active",
  })
}

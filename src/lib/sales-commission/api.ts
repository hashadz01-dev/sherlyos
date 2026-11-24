import { callRpc } from "@/lib/masters/api"

export type SalesCommissionPlan = {
  id: string
  salesperson_id: string
  salesperson_name: string
  period_start: string
  period_end: string
  /** Sum of product INR targets (legacy plans may still store a flat target). */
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
  /** Outstanding shop-return clawbacks not yet cleared by later sales. */
  negative_commission: number
  /** Portion of later sale credits already applied against clawbacks. */
  commission_cleared: number
  /** Gross earned minus total clawbacks (floor zero). */
  commission_payable: number
  ledger_count: number
  pct_to_target: number
  /** Null when rates are per-product. */
  rate_in_force_pct: number | null
  target_attained: boolean
}

export type SalesCommissionProductProgress = {
  id: string
  product_id: string
  product_sku: string
  product_name: string
  target_amount: number
  base_rate_pct: number
  revised_rate_pct: number
  delivered_amount: number
  commission_earned: number
  pct_to_target: number
  rate_in_force_pct: number
  target_attained: boolean
  sort_order: number
}

export type SalesCommissionClawbackRow = {
  id: string
  damage_report_id: string
  returned_value: number
  clawback_amount: number
  created_at: string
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
  products?: SalesCommissionProductProgress[]
  ledger: SalesCommissionLedgerRow[]
  clawbacks?: SalesCommissionClawbackRow[]
}

export type SalesCommissionProductInput = {
  productId: string
  targetAmount: number
  baseRatePct: number
  revisedRatePct: number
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
  products: SalesCommissionProductInput[]
  planId?: string | null
  status?: "active" | "closed"
}) {
  return callRpc<SalesCommissionProgressPayload>("upsert_sales_commission_plan", {
    p_salesperson_id: input.salespersonId,
    p_period_start: input.periodStart,
    p_period_end: input.periodEnd,
    p_products: input.products.map((row) => ({
      product_id: row.productId,
      target_amount: row.targetAmount,
      base_rate_pct: row.baseRatePct,
      revised_rate_pct: row.revisedRatePct,
    })),
    p_plan_id: input.planId ?? null,
    p_status: input.status ?? "active",
  })
}

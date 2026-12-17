/**
 * Recurring cost client. Amounts stay as decimal text from the RPC so they are
 * never converted through floating point on the way to formatRupees.
 */
import { callRpc } from "@/lib/masters/api"

export type RecurringCategory = {
  id: string
  code: string
  name: string
}

export type RecurringBranch = {
  id: string
  code: string
  name: string
}

export type RecurringCost = {
  id: string
  cost_no: string
  name: string
  category_id: string
  category_code: string | null
  category_name: string | null
  category_other: string | null
  payee: string | null
  amount: string | number
  frequency: string
  interval_months: number
  start_date: string
  next_due_date: string
  end_date: string | null
  branch_id: string | null
  branch_name: string | null
  branch_code: string | null
  notes: string | null
  status: string
  due_state: string
  actor_name: string | null
  last_paid_on: string | null
  last_paid_amount: string | number | null
}

export type RecurringOverview = {
  today: string
  can_write: boolean
  active_count: number
  due_count: number
  overdue_count: number
  categories: RecurringCategory[]
  branches: RecurringBranch[]
}

export type RecurringCostList = {
  items: RecurringCost[]
  total: number
  page: number
  page_size: number
  today: string
}

export type RecurringCostFilters = {
  search: string
  status: string
  due_state: string
  category_id: string
  page: number
  page_size: number
}

export type RecurringCostSavePayload = {
  id?: string
  name: string
  category_id: string
  category_other?: string
  payee?: string
  amount: string
  frequency: string
  interval_months?: string
  start_date: string
  next_due_date: string
  end_date?: string
  branch_id?: string
  notes?: string
}

export type RecurringPaymentPayload = {
  id: string
  paid_on: string
  amount: string
  payment_mode: string
  voucher_ref?: string
  notes?: string
}

/** Keep amount text as returned by Postgres numeric. */
export function amountText(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null
  return String(value)
}

export async function getRecurringCostsOverview() {
  return callRpc<RecurringOverview>("recurring_costs_get_overview", {})
}

export async function listRecurringCosts(filters: RecurringCostFilters) {
  return callRpc<RecurringCostList>("recurring_costs_list", {
    p_filters: {
      search: filters.search || "",
      status: filters.status || null,
      due_state: filters.due_state || null,
      category_id: filters.category_id || null,
      page: filters.page,
      page_size: filters.page_size,
    },
  })
}

export async function saveRecurringCost(payload: RecurringCostSavePayload) {
  return callRpc<RecurringCost>("recurring_costs_save", { p_payload: payload })
}

export async function setRecurringCostStatus(id: string, status: string) {
  return callRpc<RecurringCost>("recurring_costs_set_status", {
    p_payload: { id, status },
  })
}

export async function recordRecurringPayment(payload: RecurringPaymentPayload) {
  return callRpc<RecurringCost>("recurring_costs_record_payment", {
    p_payload: payload,
  })
}

export const recurringCostKeys = {
  all: ["recurring-costs"] as const,
  overview: () => [...recurringCostKeys.all, "overview"] as const,
  list: (filters: RecurringCostFilters) =>
    [...recurringCostKeys.all, "list", filters] as const,
}

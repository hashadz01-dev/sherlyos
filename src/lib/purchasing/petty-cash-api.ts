/**
 * Petty cash ledger client (M9.4). Amounts stay as decimal text from the RPC —
 * never convert through floating point on the way to formatRupees.
 */
import { callRpc } from "@/lib/masters/api"

export type PettyCashCategory = {
  id: string
  code: string
  name: string
}

export type PettyCashGodown = {
  id: string
  code: string
  name: string
}

export type PettyCashOverview = {
  account: {
    id: string
    code: string
    name: string
    scope_kind: string
  }
  year: number
  month: number
  balance: string | number
  spent_this_month: string | number
  topped_up_this_month: string | number
  entries_this_month: number
  can_write: boolean
  categories: PettyCashCategory[]
  godowns: PettyCashGodown[]
}

export type PettyCashEntry = {
  id: string
  entry_no: string
  entry_date: string
  entry_kind: "expense" | "top_up" | "opening"
  category_id: string | null
  category_name: string | null
  particulars: string
  amount: string | number
  debit: string | number | null
  credit: string | number | null
  balance: string | number
  payment_mode: string
  cost_branch_id: string | null
  cost_branch_name: string | null
  vehicle_label: string | null
  employee_label: string | null
  voucher_ref: string | null
  bill_ref: string | null
  notes: string | null
  created_by: string
  actor_name: string | null
  created_at: string
}

export type PettyCashEntryList = {
  items: PettyCashEntry[]
  total: number
  page: number
  page_size: number
}

export type PettyCashEntryFilters = {
  year: number
  month: number
  entry_kind: string
  category_id: string
  search: string
  page: number
  page_size: number
}

export const paymentModes = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "cheque", label: "Cheque" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
] as const

export function amountText(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null
  return String(value)
}

/** Overview KPIs and form dictionaries for one calendar month. */
export async function getPettyCashOverview(year: number, month: number) {
  return callRpc<PettyCashOverview>("petty_cash_get_overview", {
    p_year: year,
    p_month: month,
  })
}

/** Paginated ledger with running balance after each entry. */
export async function listPettyCashEntries(filters: PettyCashEntryFilters) {
  return callRpc<PettyCashEntryList>("petty_cash_list_entries", {
    p_filters: {
      year: filters.year,
      month: filters.month,
      entry_kind: filters.entry_kind || null,
      category_id: filters.category_id || null,
      search: filters.search || "",
      page: filters.page,
      page_size: filters.page_size,
    },
  })
}

/** Record a day-to-day expense (debit). */
export async function recordPettyCashExpense(payload: {
  entry_date: string
  category_id: string
  particulars: string
  amount: string
  payment_mode: string
  cost_branch_id?: string
  vehicle_label?: string
  employee_label?: string
  voucher_ref?: string
  bill_ref?: string
  notes?: string
}) {
  return callRpc<{ id: string; entry_no: string; balance: string | number }>(
    "petty_cash_record_expense",
    { p_payload: payload },
  )
}

/** Credit the float (top-up) or seed opening balance once. */
export async function recordPettyCashTopUp(payload: {
  entry_date: string
  amount: string
  payment_mode: string
  entry_kind?: "top_up" | "opening"
  particulars?: string
  voucher_ref?: string
  notes?: string
}) {
  return callRpc<{ id: string; entry_no: string; balance: string | number }>(
    "petty_cash_record_top_up",
    { p_payload: payload },
  )
}

export const pettyCashKeys = {
  all: ["petty-cash"] as const,
  overview: (year: number, month: number) =>
    [...pettyCashKeys.all, "overview", year, month] as const,
  entries: (filters: PettyCashEntryFilters) =>
    [...pettyCashKeys.all, "entries", filters] as const,
}

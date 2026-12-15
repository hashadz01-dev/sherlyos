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
  /** yyyy-mm-dd the KPIs are scoped to. */
  entry_date: string
  balance: string | number
  spent_this_day: string | number
  topped_up_this_day: string | number
  entries_this_day: number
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
  category_code: string | null
  /** Free-text when category is Other. */
  category_other: string | null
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
  /** yyyy-mm-dd — ledger rows for this calendar day. */
  entry_date: string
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

/** Overview KPIs and form dictionaries for one calendar day (IST). */
export async function getPettyCashOverview(entryDate: string) {
  return callRpc<PettyCashOverview>("petty_cash_get_overview", {
    p_date: entryDate,
  })
}

/** Paginated ledger for one day, with full-ledger running balance on each row. */
export async function listPettyCashEntries(filters: PettyCashEntryFilters) {
  return callRpc<PettyCashEntryList>("petty_cash_list_entries", {
    p_filters: {
      entry_date: filters.entry_date,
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
  /** Required when the chosen category code is `other`. */
  category_other?: string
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
  overview: (entryDate: string) =>
    [...pettyCashKeys.all, "overview", entryDate] as const,
  entries: (filters: PettyCashEntryFilters) =>
    [...pettyCashKeys.all, "entries", filters] as const,
}

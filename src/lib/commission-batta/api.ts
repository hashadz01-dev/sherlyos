/**
 * Commission & Batta client. Reads and writes go through RPCs. The month view
 * rebuilds amounts from deliveries, receipts and punches on the server.
 */
import { callRpc } from "@/lib/masters/api"

export type CommissionSettings = {
  collection_rate_pct: number
  delivery_full_rate_pct: number
  delivery_supported_rate_pct: number
  ot_grace_minutes: number
  ot_driver_hourly: number
  ot_helper_hourly: number
  batta_long_driver: number
  batta_long_helper: number
  batta_short_driver: number
  batta_short_helper: number
  can_manage: boolean
}

export type CommissionShopRule = {
  shop_id: string
  name: string
  unloading_mode: "full" | "supported"
  route_band: "short" | "long"
  ot_exempt: boolean
}

export type CommissionEmployeeTotal = {
  employee_id: string | null
  employee_name: string
  sales: number
  collection: number
  delivery: number
  overtime: number
  batta: number
  negative: number
  payable: number
}

export type CommissionEntry = {
  id: string
  employee_id: string | null
  employee_name: string
  entry_type: string
  amount: number
  payable_amount: number
  detail: string | null
  occurred_on: string | null
  occurred_at: string | null
  party_name: string | null
  source_amount: number | null
  source_kind: string | null
  link_path: string | null
}

export type CommissionMonth = {
  year_month: string
  can_manage: boolean
  totals: {
    sales: number
    collection: number
    delivery: number
    overtime: number
    batta: number
    negative_sales: number
  }
  employees: CommissionEmployeeTotal[]
  entries: CommissionEntry[]
}

export type ExtraBattaRow = {
  id: string
  employee_id: string
  employee_name: string
  amount: number
  paid_on: string
  voucher_ref: string | null
  reason: string
}

export type CommissionEmployeeOption = {
  id: string
  full_name: string
  employee_code: string
  designation: string
  photo_path: string | null
}

export const commissionBattaKeys = {
  all: ["commission-batta"] as const,
  settings: () => [...commissionBattaKeys.all, "settings"] as const,
  shops: () => [...commissionBattaKeys.all, "shops"] as const,
  month: (yearMonth: string) => [...commissionBattaKeys.all, "month", yearMonth] as const,
  extra: () => [...commissionBattaKeys.all, "extra"] as const,
  employees: () => [...commissionBattaKeys.all, "employees"] as const,
}

export function getCommissionSettings() {
  return callRpc<CommissionSettings>("commission_batta_get_settings", {})
}

export function saveCommissionSettings(payload: Partial<CommissionSettings>) {
  return callRpc<CommissionSettings>("commission_batta_save_settings", { p_payload: payload })
}

export function listCommissionShops() {
  return callRpc<CommissionShopRule[]>("commission_batta_list_shops", {})
}

export function saveCommissionShopRule(payload: {
  shop_id: string
  unloading_mode: string
  route_band: string
  ot_exempt: boolean
}) {
  return callRpc<CommissionShopRule[]>("commission_batta_save_shop_rule", { p_payload: payload })
}

export function getCommissionMonth(yearMonth: string) {
  return callRpc<CommissionMonth>("commission_batta_month", { p_year_month: yearMonth })
}

export function applyCommissionPayroll(yearMonth: string) {
  return callRpc<{ run_id: string; updated_lines: number; year_month: string }>(
    "commission_batta_apply_payroll",
    { p_year_month: yearMonth },
  )
}

export function listExtraBatta() {
  return callRpc<ExtraBattaRow[]>("commission_batta_list_extra", {})
}

export function recordExtraBatta(payload: {
  employee_id: string
  amount: string
  paid_on: string
  voucher_ref?: string
  reason: string
}) {
  return callRpc<ExtraBattaRow[]>("commission_batta_record_extra", { p_payload: payload })
}

export function listCommissionEmployees() {
  return callRpc<CommissionEmployeeOption[]>("commission_batta_list_employees", {})
}

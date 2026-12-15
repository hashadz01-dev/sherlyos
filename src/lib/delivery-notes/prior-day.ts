/**
 * Prior-day delivery-note planning helpers.
 * Office Manager creates notes today for tomorrow's route weekday, grouped by salesperson.
 */
import { earliestDeliveryDay, weekdayIndex } from "@/lib/delivery-schedule/rules"

const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const

export type PriorDayQueueOrder = {
  id: string
  order_number: string
  shop_id: string
  shop_name?: string | null
  branch_id: string | null
  status: string
  verified_at: string | null
  created_at: string
  created_by?: string | null
  salesperson_id?: string | null
  salesperson_name?: string | null
  route_id?: string | null
  route_name?: string | null
  route_weekday?: string | null
  due_tomorrow?: boolean
}

export type SalespersonDnGroup = {
  key: string
  salespersonId: string | null
  salespersonName: string
  orders: PriorDayQueueOrder[]
}

/** ISO day → lowercase weekday name (matches sales_routes.weekday). */
export function weekdayNameFromIso(iso: string) {
  return WEEKDAY_NAMES[weekdayIndex(iso)] ?? null
}

/** Tomorrow in IST — the delivery day the prior-day plan targets. */
export function tomorrowDeliveryDay(now: Date = new Date()) {
  return earliestDeliveryDay(now)
}

/**
 * Orders whose shop route runs on the given delivery day.
 * Prefers server `due_tomorrow` when present; otherwise matches route_weekday.
 */
export function filterOrdersForDeliveryDay(
  rows: PriorDayQueueOrder[],
  deliveryDay: string,
) {
  const weekday = weekdayNameFromIso(deliveryDay)
  return rows.filter((row) => {
    if (typeof row.due_tomorrow === "boolean") return row.due_tomorrow
    if (!weekday) return false
    return (row.route_weekday ?? "").toLowerCase() === weekday
  })
}

/** Group queue rows by capturing salesperson (one DN still created per order). */
export function groupOrdersBySalesperson(rows: PriorDayQueueOrder[]): SalespersonDnGroup[] {
  const groups = new Map<string, SalespersonDnGroup>()
  for (const row of rows) {
    const id = row.salesperson_id ?? row.created_by ?? null
    const name =
      (row.salesperson_name ?? "").trim() ||
      (id ? `Salesperson ${id.slice(0, 8)}` : "Unknown salesperson")
    const key = id ?? `name:${name}`
    const existing = groups.get(key)
    if (existing) {
      existing.orders.push(row)
      continue
    }
    groups.set(key, {
      key,
      salespersonId: id,
      salespersonName: name,
      orders: [row],
    })
  }
  return [...groups.values()].sort((a, b) =>
    a.salespersonName.localeCompare(b.salespersonName, undefined, { sensitivity: "base" }),
  )
}

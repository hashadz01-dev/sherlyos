/**
 * Owner Overview figures, period windows, and display helpers.
 * Live amounts come from get_owner_overview. Missing money stays "Not available".
 */

import { callRpc, isMissingDatabaseObject } from "@/lib/masters/api"
import { formatIstDate } from "@/lib/datetime/ist"
import { PLANNED_GODOWN_CAPACITY } from "@/lib/warehouse/capacity"

export const OWNER_SERIES = ["#2f6fe0", "#f47230", "#00b894"] as const
export const OWNER_OTHER = "#9aa8bf"
export const OWNER_EXPIRED = "#b91c1c"
export const OWNER_NAVY = "#0b2f63"
export const OWNER_PLANNED_CAPACITY = PLANNED_GODOWN_CAPACITY

export type OwnerPeriodId = "today" | "7" | "30"

export type OwnerPeriod = {
  id: OwnerPeriodId
  from: string
  to: string
  days: number
}

export type OwnerChartPoint = {
  day: string
  delivered: number
  collected: number
}

export type OwnerAttentionItem = {
  key: string
  label: string
  detail: string
  href: string
  count: number
}

export type OwnerGodown = {
  branch_id: string
  code: string
  name: string
  on_hand: number
  free: number | null
  reserved: number
  on_hold: number
  not_sellable: number | null
  planned_capacity: number
}

export type OwnerOverview = {
  timezone: "Asia/Kolkata"
  from: string
  to: string
  previous_from: string
  previous_to: string
  money: {
    visible: boolean
    delivered_value?: number
    delivered_value_previous?: number
    deliveries_without_price?: number
    deliveries_without_price_previous?: number
    priced_deliveries?: number
    collected?: number
    collected_previous?: number
    yet_to_collect?: number
    shops_owing?: number
    chart?: OwnerChartPoint[]
    chart_from?: string
    chart_says_seven_days?: boolean
  }
  orders: {
    visible: boolean
    steps?: {
      to_verify: number
      to_pack: number
      packing: number
      ready: number
      loading: number
      on_the_road: number
      open: number
    }
  }
  delivery: {
    visible: boolean
    delivered_count?: number
    outcome_count?: number
    full_rate?: number | null
    /** Shown under the rate when the period has no delivery outcome. */
    full_rate_reason?: string | null
    avg_days?: number | null
  }
  vehicles: {
    visible: boolean
    out?: number
    active?: number
  }
  stock: {
    visible: boolean
    on_hand?: number
    free?: number | null
    free_available?: boolean
    planned_capacity?: number
    godowns?: OwnerGodown[]
  }
  staff: {
    visible: boolean
    present?: number
    staff?: number
    on_leave?: number
    no_punch?: number
    /** Today only: people who have not punched yet. */
    not_in_yet?: number
    /** True until the general shift start on a working day. */
    before_shift?: boolean
  }
  spent: {
    visible: boolean
    amount?: number
    /** Set when the total leaves out a spend source that could not be read. */
    note?: string
  }
  attention: OwnerAttentionItem[]
}

export type OwnerNamedAmount = { name: string; amount: number }
export type OwnerNamedCases = { name: string; cases: number }

export type OwnerMoneyDetail = {
  tab: "money"
  shops_visible: boolean
  shops: OwnerNamedAmount[] | null
  shops_other: number | null
  routes_visible: boolean
  routes: OwnerNamedAmount[] | null
  items_visible: boolean
  items: { top: OwnerNamedCases[]; other: number } | null
  spend_visible: boolean
  spend: OwnerNamedAmount[]
  negative_commission: number | null
  commission_calculated_at: string | null
}

export type OwnerGodownDetail = {
  tab: "godown"
  expiry_visible: boolean
  expiry: {
    expired: number
    within_30: number
    days_31_60: number
    days_61_90: number
    over_90: number
    no_date: number
    lot_on_hand: number
  } | null
  flow_visible: boolean
  flow_grouped: boolean
  flow_says_seven_days: boolean
  flow: { label: string; received: number; dispatched: number }[] | null
  damage_visible: boolean
  damage: { scenario: string; cases: number }[] | null
  held_cases: number | null
  quarantine_cases: number | null
}

export type OwnerStaffDay = {
  day: string
  off: boolean
  present: number
  on_leave: number
  no_punch: number
  /** Today only. Drawn grey instead of No punch. */
  not_in_yet: number
  /** Staff count when a working day has no punches at all. */
  no_records: number
}

export type OwnerStaffDetail = {
  tab: "staff"
  attendance_visible: boolean
  attendance_says_seven_days: boolean
  attendance: OwnerStaffDay[] | null
  payroll_visible: boolean
  payroll: {
    year_month: string
    status: string
    employee_count: number
    net_total: number
    commission_total: number | null
    /** Payroll-month overtime. Null when the login cannot read commission. */
    overtime_total: number | null
    batta_earned: number | null
    batta_on_payroll: number
    batta_not_added: boolean
    run_count: number
  } | null
}

export type OwnerRecordsDetail = {
  tab: "records"
  expiry_rules: { with_rule: number; total: number }
  prices_visible: boolean
  prices: { with_price: number; total: number } | null
  counts_visible: boolean
  counts: { counted: number; godowns: number }
}

export type OwnerDetail =
  | OwnerMoneyDetail
  | OwnerGodownDetail
  | OwnerStaffDetail
  | OwnerRecordsDetail

export type OwnerTabId = "money" | "godown" | "staff" | "records"

/** IST calendar day for an instant. 1:00 AM IST stays on that IST date. */
export function ownerIstDay(value: Date = new Date()): string {
  return formatIstDate(value)
}

function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number)
  const utc = Date.UTC(year, month - 1, date + delta)
  return new Date(utc).toISOString().slice(0, 10)
}

function inclusiveDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  return Math.round((end - start) / 86_400_000) + 1
}

/** Today, 7 days, or 30 days ending on the IST day. Default is 30 days. */
export function ownerPeriod(id: OwnerPeriodId, today = ownerIstDay()): OwnerPeriod {
  const days = id === "today" ? 1 : id === "7" ? 7 : 30
  return { id, from: shiftDay(today, -(days - 1)), to: today, days }
}

/** Previous window of the same length, ending the day before `from`. */
export function previousOwnerPeriod(period: OwnerPeriod): { from: string; to: string } {
  const to = shiftDay(period.from, -1)
  return { from: shiftDay(to, -(period.days - 1)), to }
}

export function parseOwnerPeriod(value: string | null): OwnerPeriodId {
  if (value === "today" || value === "7" || value === "30") return value
  return "30"
}

export function parseOwnerTab(value: string | null): OwnerTabId {
  if (value === "godown" || value === "staff" || value === "records" || value === "money") {
    return value
  }
  return "money"
}

/** Indian compact rupees: ₹84,200, ₹3.71 L, ₹1.20 Cr. */
export function formatOwnerMoney(value: number): string {
  const sign = value < 0 ? "-" : ""
  const amount = Math.abs(value)
  if (amount >= 1_00_00_000) {
    return `${sign}₹${(amount / 1_00_00_000).toFixed(2)} Cr`
  }
  if (amount >= 1_00_000) {
    return `${sign}₹${(amount / 1_00_000).toFixed(2)} L`
  }
  return `${sign}₹${Math.round(amount).toLocaleString("en-IN")}`
}

export function formatOwnerCount(value: number): string {
  return Math.round(value).toLocaleString("en-IN")
}

/**
 * A delivered-value total is usable only when every delivery in the window
 * has a price, or when at least one priced delivery exists.
 * All deliveries missing a price is "Not available", never zero.
 */
export function deliveredValueDisplay(input: {
  amount: number | null | undefined
  missingPrice: number | null | undefined
  pricedDeliveries: number | null | undefined
}): { text: string; reason: string | null } {
  const missing = input.missingPrice ?? 0
  const priced = input.pricedDeliveries ?? 0
  if (input.amount == null) {
    return { text: "Not available", reason: "Delivered value could not be read." }
  }
  if (missing > 0 && priced === 0) {
    return {
      text: "Not available",
      reason: `${missing} ${missing === 1 ? "delivery has" : "deliveries have"} no price.`,
    }
  }
  return { text: formatOwnerMoney(input.amount), reason: null }
}

/** Amount comparison, never a percentage. */
export function ownerAmountChange(
  current: number,
  previous: number,
  period: OwnerPeriod,
): string {
  const before = period.days === 1 ? "yesterday" : `the ${period.days} days before`
  if (current === previous) return `Same as ${before}`
  const delta = Math.abs(current - previous)
  const word = current > previous ? "more" : "less"
  return `${formatOwnerMoney(delta)} ${word} than ${before}`
}

export function expiryGroupsAddUp(expiry: {
  expired: number
  within_30: number
  days_31_60: number
  days_61_90: number
  over_90: number
  no_date: number
  lot_on_hand: number
}): boolean {
  const sum =
    expiry.expired +
    expiry.within_30 +
    expiry.days_31_60 +
    expiry.days_61_90 +
    expiry.over_90 +
    expiry.no_date
  return sum === expiry.lot_on_hand
}

/** Approved leave is taken out of "No punch". A punch still counts as present. */
export function staffNoPunch(input: {
  staff: number
  present: number
  onLeaveWithoutPunch: number
  attendanceExpected: boolean
}): number {
  if (!input.attendanceExpected) return 0
  return Math.max(input.staff - input.present - input.onLeaveWithoutPunch, 0)
}

/**
 * A working day with no punches at all is "No attendance records".
 * Today still waiting for the first punch is "not in yet", not a missing day.
 */
export function staffDayCounts(input: {
  staff: number
  present: number
  onLeaveWithoutPunch: number
  attendanceExpected: boolean
  punchRows: number
  isToday: boolean
}): { no_punch: number; not_in_yet: number; no_records: number } {
  if (!input.attendanceExpected) return { no_punch: 0, not_in_yet: 0, no_records: 0 }
  if (input.punchRows === 0 && !input.isToday) {
    return { no_punch: 0, not_in_yet: 0, no_records: input.staff }
  }
  const missing = staffNoPunch(input)
  if (input.isToday) return { no_punch: 0, not_in_yet: missing, no_records: 0 }
  return { no_punch: missing, not_in_yet: 0, no_records: 0 }
}

/** Most common stored start, otherwise 9:00 AM IST. */
export function generalShiftStart(starts: Array<string | null | undefined>): string {
  const counts = new Map<string, number>()
  for (const value of starts) {
    const clock = (value ?? "").slice(0, 5)
    if (!/^\d{2}:\d{2}$/.test(clock)) continue
    counts.set(clock, (counts.get(clock) ?? 0) + 1)
  }
  let best = "09:00"
  let bestCount = 0
  for (const [clock, count] of counts) {
    if (count > bestCount || (count === bestCount && clock < best)) {
      best = clock
      bestCount = count
    }
  }
  return bestCount === 0 ? "09:00" : best
}

/** Minutes from midnight in Asia/Kolkata. */
export function ownerIstMinutes(value: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value)
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0")
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0")
  return hour * 60 + minute
}

export function shiftStartMinutes(clock: string): number {
  const [hour, minute] = clock.slice(0, 5).split(":").map(Number)
  return (hour || 0) * 60 + (minute || 0)
}

/** True while today is still before the general shift start. */
export function beforeShiftStart(now: Date, start: string, today = ownerIstDay(now)): boolean {
  if (ownerIstDay(now) !== today) return false
  return ownerIstMinutes(now) < shiftStartMinutes(start)
}

/**
 * An order stays open while a dispatch is on the road, even if fulfilment
 * already says fulfilled.
 */
export function orderFullyDelivered(input: {
  dispatchStatuses: string[]
  collectionDelivered: boolean
}): boolean {
  const open = input.dispatchStatuses.filter((status) => status !== "cancelled")
  if (open.some((status) => status === "dispatched" || status === "in_transit" || status === "preparing")) {
    return false
  }
  return input.collectionDelivered || open.some((status) => status === "delivered")
}

/** Delivered outcomes divided by delivered, partial, and failed. */
export function deliveredFullRate(
  outcomes: Array<string | null | undefined>,
): { delivered: number; outcomes: number; rate: number | null; reason: string | null } {
  const counted = outcomes.filter(
    (outcome): outcome is string => outcome === "delivered" || outcome === "partial" || outcome === "failed",
  )
  const delivered = counted.filter((outcome) => outcome === "delivered").length
  if (counted.length === 0) {
    return {
      delivered: 0,
      outcomes: 0,
      rate: null,
      reason: "No delivery outcome in this period.",
    }
  }
  return {
    delivered,
    outcomes: counted.length,
    rate: delivered / counted.length,
    reason: null,
  }
}

export function payrollNotCalculated(status: string): boolean {
  return status === "open" || status === "locked"
}

/** Period wording for the delivered count. The count itself is not an all-time total. */
export function deliveredPeriodLabel(period: OwnerPeriod): string {
  if (period.days === 1) return "delivered today"
  return `delivered in the last ${period.days} days`
}

/** Chart and table day, e.g. "2 Dec". */
export function formatOwnerDay(day: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(day)
  if (!match) return day
  const [year, month, date] = match[1].split("-").map(Number)
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(year, month - 1, date, 6, 30)))
}

/** Group labels such as "2026-12-02 to 2026-12-07" become "2 Dec to 7 Dec". */
export function formatOwnerDayLabel(label: string): string {
  return label.replace(/\d{4}-\d{2}-\d{2}/g, (day) => formatOwnerDay(day))
}

/** Even date ticks counted back from the last day. */
export function evenDayTicks(days: string[], gap: number): string[] {
  if (days.length === 0 || gap < 1) return []
  const ticks: string[] = []
  for (let index = days.length - 1; index >= 0; index -= gap) ticks.unshift(days[index])
  return ticks
}

/** Refresh clock, e.g. "3:13 AM". */
export function formatOwnerClock(value: number): string {
  if (value <= 0) return "—"
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(value))
  const hour = parts.find((part) => part.type === "hour")?.value ?? ""
  const minute = parts.find((part) => part.type === "minute")?.value ?? ""
  const period = (parts.find((part) => part.type === "dayPeriod")?.value ?? "").toUpperCase()
  return `${hour}:${minute} ${period}`
}

export type OwnerOrderStepInput = {
  status: string
  fullyDelivered: boolean
  hasException: boolean
  dispatchStatuses: string[]
  pickingStatuses: string[]
}

/**
 * Furthest open step for one order. Delivered and cancelled orders are not open.
 * Several open shipments use the least advanced one.
 */
export function ownerOrderStep(order: OwnerOrderStepInput): number | null {
  if (order.status === "draft" || order.status === "cancelled") return null
  if (order.fullyDelivered || order.hasException) return null
  if (order.status === "submitted" || order.status === "held") return 1
  if (order.status !== "verified") return null
  const openDispatch = order.dispatchStatuses.filter((status) => status !== "cancelled")
  if (openDispatch.includes("preparing")) return 5
  if (openDispatch.some((status) => status === "dispatched" || status === "in_transit")) {
    return 6
  }
  const picking = order.pickingStatuses.filter((status) => status !== "cancelled")
  if (picking.includes("ready_for_dispatch") && openDispatch.length === 0) return 4
  if (
    picking.some((status) =>
      ["pending_allocation", "allocated", "picking", "picked", "blocked"].includes(status),
    )
  ) {
    return 3
  }
  return 2
}

/** Negative commission stays out of the spend bars. */
export function spendBars(
  rows: OwnerNamedAmount[],
): OwnerNamedAmount[] {
  return rows.filter((row) => row.name !== "Negative commission")
}

export function isOwnerOverviewMissing(error: unknown): boolean {
  if (isMissingDatabaseObject(error)) return true
  const message = error instanceof Error ? error.message : String(error)
  return /get_owner_overview|PGRST202|schema cache/i.test(message)
}

/** Layout placeholder when the overview functions are not in the database yet. */
export function unavailableOwnerOverview(from: string, to: string): OwnerOverview {
  return {
    timezone: "Asia/Kolkata",
    from,
    to,
    previous_from: from,
    previous_to: to,
    money: { visible: false },
    orders: { visible: false },
    delivery: { visible: false },
    vehicles: { visible: false },
    stock: { visible: false, godowns: [] },
    staff: { visible: false },
    spent: { visible: false },
    attention: [],
  }
}

export function ownerOverviewKey(from: string, to: string) {
  return ["owner-overview", from, to] as const
}

export function ownerOverviewDetailKey(tab: OwnerTabId, from: string, to: string) {
  return ["owner-overview-detail", tab, from, to] as const
}

export async function getOwnerOverview(
  from: string,
  to: string,
  can: (permission: string) => boolean = () => false,
) {
  try {
    return await callRpc<OwnerOverview>("get_owner_overview", { p_from: from, p_to: to })
  } catch (error) {
    // The new functions are not on every database yet. Use the boards already live.
    if (!isOwnerOverviewMissing(error)) throw error
    const { loadOwnerOverviewFallback } = await import("@/lib/reports/owner-overview-fallback")
    return loadOwnerOverviewFallback(from, to, can)
  }
}

export async function getOwnerOverviewDetail(
  tab: OwnerTabId,
  from: string,
  to: string,
  can: (permission: string) => boolean = () => false,
) {
  try {
    return await callRpc<OwnerDetail>("get_owner_overview_detail", {
      p_tab: tab,
      p_from: from,
      p_to: to,
    })
  } catch (error) {
    if (!isOwnerOverviewMissing(error)) throw error
    const { loadOwnerOverviewDetailFallback } = await import("@/lib/reports/owner-overview-fallback")
    return loadOwnerOverviewDetailFallback(tab, from, to, can)
  }
}

export function recordsTabComplete(detail: OwnerRecordsDetail): boolean {
  const expiryDone = detail.expiry_rules.total > 0 && detail.expiry_rules.with_rule === detail.expiry_rules.total
  const pricesDone =
    !detail.prices_visible ||
    (detail.prices != null && detail.prices.total > 0 && detail.prices.with_price === detail.prices.total)
  const countsDone =
    detail.counts.godowns > 0 && detail.counts.counted === detail.counts.godowns
  return expiryDone && pricesDone && countsDone
}

export function inclusiveDayCount(from: string, to: string) {
  return inclusiveDays(from, to)
}

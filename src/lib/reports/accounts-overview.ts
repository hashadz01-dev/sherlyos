/**
 * Accounts Overview figures, period windows, and display helpers.
 * Live amounts come from get_accounts_overview. Missing money stays
 * "Not available" rather than zero. Never copies mockup sample figures.
 */

import { callRpc, isMissingDatabaseObject } from "@/lib/masters/api"
import { formatIstDate } from "@/lib/datetime/ist"
import {
  formatOwnerClock,
  formatOwnerCount,
  formatOwnerDay,
  formatOwnerMoney,
} from "@/lib/reports/owner-overview"

export const ACCOUNTS_CASH = "#2f6fe0"
export const ACCOUNTS_UPI = "#f47230"
export const ACCOUNTS_BANK = "#00b894"
export const ACCOUNTS_NAVY = "#0b2f63"
export const ACCOUNTS_AGE_COLORS = ["#84b9f3", "#519ced", "#2370cd", "#0f4a96"] as const
export const ACCOUNTS_WAIT_AMBER = "#ffc46b"

/** Accounts manual sample defaults for the stock-to-buy rule. */
export const STOCK_BUY_DELIVERY_DAYS = 4
export const STOCK_BUY_SAFETY_DAYS = 5
export const STOCK_BUY_COVER_DAYS = 14
export const STOCK_BUY_ROUND_TO = 10
export const STOCK_BUY_COVER_LIMIT_DAYS = STOCK_BUY_DELIVERY_DAYS + STOCK_BUY_SAFETY_DAYS

export type AccountsPeriodId = "today" | "7" | "30"
export type AccountsTabId = "shops" | "bills" | "spending" | "pay" | "stock"
export type AccountsAgeGroup = "0-7" | "8-15" | "16-30" | "over-30" | "no-date"
export type OverviewPageKind = "accounts" | "owner" | "operations"
export type BillStepId = "not_prepared" | "not_submitted" | "to_review" | "tally_number"

export type AccountsPeriod = {
  id: AccountsPeriodId
  from: string
  to: string
  days: number
}

export type AccountsChartPoint = {
  day: string
  cash: number
  upi: number
  bank: number
}

export type AccountsAttentionItem = {
  key: string
  label: string
  detail: string
  href: string
  count: number
  age_days: number
}

export type AccountsBillStep = {
  step: BillStepId
  label: string
  holder: string
  count: number
  /** Null when no delivery in the step has a known amount. Never treat that as zero. */
  amount: number | null
  no_price: number
  without_amount: number
  oldest_wait_days: number | null
  setup: boolean
}

export type AccountsOverview = {
  timezone: "Asia/Kolkata"
  from: string
  to: string
  previous_from: string
  previous_to: string
  today: string
  waiting_count: number
  money: {
    visible: boolean
    yet_to_collect?: number
    shops_owing?: number
    collected?: number
    collected_previous?: number
    delivered_value?: number
    delivered_value_previous?: number
    deliveries_without_price?: number
    priced_deliveries?: number
    chart?: AccountsChartPoint[]
    chart_from?: string
    chart_says_seven_days?: boolean
  }
  bills: {
    visible: boolean
    tally_ready?: boolean
    unfinished?: number
    steps?: AccountsBillStep[]
  }
  petty: {
    visible: boolean
    balance?: number | null
  }
  spent: {
    visible: boolean
    amount?: number | null
    note?: string
    negative_commission?: number | null
  }
  ageing: {
    visible: boolean
    days_0_7?: number
    days_8_15?: number
    days_16_30?: number
    days_over_30?: number
    no_delivery_date?: number
    shops_0_7?: number
    shops_8_15?: number
    shops_16_30?: number
    shops_over_30?: number
    shops_no_date?: number
  }
  attention: AccountsAttentionItem[]
}

export type AccountsShopRow = {
  shop_id: string
  shop_name: string
  route_name: string | null
  owes: number
  oldest_unpaid_days: number | null
  last_payment_on: string | null
  last_payment_method: string | null
  days_0_7: number
  days_8_15: number
  days_16_30: number
  days_over_30: number
  no_delivery_date: number
}

export type AccountsBillRow = {
  dispatch_id: string
  note_id: string | null
  shop_name: string
  step: BillStepId
  next_step: string
  holder: string
  amount: number | null
  no_price: boolean
  /** Product labels that have no selling price on the dispatch date. */
  missing_prices?: string[]
  wait_days: number | null
}

export type AccountsShopsDetail = {
  tab: "shops"
  visible: boolean
  shops: AccountsShopRow[]
}

export type AccountsBillsDetail = {
  tab: "bills"
  visible: boolean
  tally_ready?: boolean
  bills: AccountsBillRow[]
  blockers: {
    active_items: number
    with_price: number
    with_hsn: number
  } | null
}

export type AccountsSpendingDetail = {
  tab: "spending"
  petty_visible: boolean
  petty_days: { day: string; balance: number }[] | null
  spend_visible: boolean
  /** True when a spending source the rule needs could not be read. */
  spend_unavailable?: boolean
  spend: { name: string; amount: number }[]
  negative_commission: number | null
  recurring_visible: boolean
  recurring: {
    id: string
    name: string
    amount: number
    next_due_date: string
    late: boolean
  }[] | null
}

export type AccountsPayDetail = {
  tab: "pay"
  year_month: string
  payroll_visible: boolean
  payroll: {
    status: string
    net_total: number | null
    staff_count: number
    batta_not_added: boolean
    /** Null when batta could not be read. Never use 0 for an unread amount. */
    batta_earned: number | null
  } | null
  commission_visible: boolean
  /** True when commission rows exist behind a grant the browser does not have. */
  commission_unavailable?: boolean
  commission: { name: string; amount: number }[] | null
  commission_calculated_at: string | null
}

export type AccountsStockItem = {
  product_id: string
  name: string
  sku: string
  free_cases: number
  on_order_cases: number
  sold_per_day: number
  delivery_count: number
  lasts_days: number | null
  too_few: boolean
  should_buy: boolean
  buy_cases: number | null
}

export type AccountsStockDetail = {
  tab: "stock"
  visible: boolean
  /** True when free cases, sales, or cases on order could not be read. */
  unavailable?: boolean
  sales_from?: string
  sales_to?: string
  delivery_days?: number
  safety_days?: number
  cover_days?: number
  round_to?: number
  items: AccountsStockItem[]
}

export type AccountsDetail =
  | AccountsShopsDetail
  | AccountsBillsDetail
  | AccountsSpendingDetail
  | AccountsPayDetail
  | AccountsStockDetail

export type AgeingDelivery = {
  deliveredOn: string | null
  amount: number | null
}

export type AgeingAllocation = {
  days_0_7: number
  days_8_15: number
  days_16_30: number
  days_over_30: number
  no_delivery_date: number
  oldest_unpaid_days: number | null
}

/** IST calendar day for an instant. 1:00 AM IST stays on that IST date. */
export function accountsIstDay(value: Date = new Date()): string {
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

function dayDiff(from: string, to: string): number {
  return inclusiveDays(from, to) - 1
}

/** Today, 7 days, or 30 days ending on the IST day. Default is 30 days. */
export function accountsPeriod(id: AccountsPeriodId, today = accountsIstDay()): AccountsPeriod {
  const days = id === "today" ? 1 : id === "7" ? 7 : 30
  return { id, from: shiftDay(today, -(days - 1)), to: today, days }
}

export function previousAccountsPeriod(period: AccountsPeriod): { from: string; to: string } {
  const to = shiftDay(period.from, -1)
  return { from: shiftDay(to, -(period.days - 1)), to }
}

export function parseAccountsPeriod(value: string | null): AccountsPeriodId {
  if (value === "today" || value === "7" || value === "30") return value
  return "30"
}

export function parseAccountsTab(value: string | null): AccountsTabId {
  if (value === "bills" || value === "spending" || value === "pay" || value === "stock") {
    return value
  }
  return "shops"
}

export function parseAccountsAge(value: string | null): AccountsAgeGroup | null {
  if (
    value === "0-7" ||
    value === "8-15" ||
    value === "16-30" ||
    value === "over-30" ||
    value === "no-date"
  ) {
    return value
  }
  return null
}

export const formatAccountsMoney = formatOwnerMoney
export const formatAccountsCount = formatOwnerCount
export const formatAccountsDay = formatOwnerDay
export const formatAccountsClock = formatOwnerClock

/**
 * Which Overview a login sees.
 * orders.verify wins because Accounts and Admin both hold reports.read.
 */
export function overviewPageKind(can: (permission: string) => boolean): OverviewPageKind {
  if (can("orders.verify")) return "accounts"
  if (can("reports.read")) return "owner"
  return "operations"
}

/** Both Accounts work and Admin staff management. */
export function showAccountsOwnerSwitch(can: (permission: string) => boolean): boolean {
  return can("orders.verify") && can("employees.manage")
}

export function parseOverviewView(
  value: string | null,
  can: (permission: string) => boolean,
): OverviewPageKind {
  if (showAccountsOwnerSwitch(can) && value === "owner") return "owner"
  return overviewPageKind(can)
}

/**
 * Top-bar title for `/`. Accounts and owner Overview keep their own names.
 * Other pages, and the operations dashboard, keep the navigation title.
 */
export function overviewTopBarTitle(
  pathname: string,
  viewParam: string | null,
  can: (permission: string) => boolean,
): string | null {
  if (pathname !== "/") return null
  const view = parseOverviewView(viewParam, can)
  if (view === "accounts") return "Accounts"
  if (view === "owner") return "Overview"
  return null
}

/** Amount comparison, never a percentage. */
export function accountsAmountChange(
  current: number,
  previous: number,
  period: AccountsPeriod,
): string {
  const before = period.days === 1 ? "yesterday" : `the ${period.days} days before`
  if (current === previous) return `Same as ${before}`
  const delta = Math.abs(current - previous)
  const word = current > previous ? "more" : "less"
  return `${formatAccountsMoney(delta)} ${word} than ${before}`
}

/**
 * A delivered-value total is usable only when every delivery has a price,
 * or when at least one priced delivery exists. All missing is never zero.
 */
export function accountsDeliveredValueDisplay(input: {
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
  return { text: formatAccountsMoney(input.amount), reason: null }
}

export function ageGroupForDays(days: number | null): AccountsAgeGroup {
  if (days == null) return "no-date"
  if (days <= 7) return "0-7"
  if (days <= 15) return "8-15"
  if (days <= 30) return "16-30"
  return "over-30"
}

/**
 * Treat payments as clearing the oldest delivery first.
 * Walk newest to oldest and give each delivery least(amount, what is left).
 * A missing price is skipped, never added as zero. Leftover goes to no date.
 */
export function allocateShopAgeing(
  yetToCollect: number,
  deliveries: AgeingDelivery[],
  today: string,
): AgeingAllocation {
  const empty: AgeingAllocation = {
    days_0_7: 0,
    days_8_15: 0,
    days_16_30: 0,
    days_over_30: 0,
    no_delivery_date: 0,
    oldest_unpaid_days: null,
  }
  if (yetToCollect <= 0) return empty

  const priced = deliveries
    .filter((row) => row.amount != null && row.deliveredOn)
    .slice()
    .sort((left, right) => {
      const byDay = (right.deliveredOn ?? "").localeCompare(left.deliveredOn ?? "")
      if (byDay !== 0) return byDay
      return (right.amount ?? 0) - (left.amount ?? 0)
    })

  let left = yetToCollect
  let oldest: number | null = null
  for (const row of priced) {
    if (left <= 0) break
    const take = Math.min(row.amount ?? 0, left)
    if (take <= 0 || !row.deliveredOn) continue
    const days = Math.max(dayDiff(row.deliveredOn, today), 0)
    const group = ageGroupForDays(days)
    if (group === "0-7") empty.days_0_7 += take
    else if (group === "8-15") empty.days_8_15 += take
    else if (group === "16-30") empty.days_16_30 += take
    else empty.days_over_30 += take
    oldest = oldest == null ? days : Math.max(oldest, days)
    left = Math.round((left - take) * 100) / 100
  }
  empty.no_delivery_date = Math.max(left, 0)
  empty.oldest_unpaid_days = oldest
  return empty
}

export function ageingGroupsAddUp(
  groups: Pick<
    AgeingAllocation,
    "days_0_7" | "days_8_15" | "days_16_30" | "days_over_30" | "no_delivery_date"
  >,
  yetToCollect: number,
): boolean {
  const sum =
    groups.days_0_7 +
    groups.days_8_15 +
    groups.days_16_30 +
    groups.days_over_30 +
    groups.no_delivery_date
  return Math.round(sum * 100) === Math.round(yetToCollect * 100)
}

export function shopOwesInGroup(shop: AccountsShopRow, group: AccountsAgeGroup | null): number {
  if (!group) return shop.owes
  if (group === "0-7") return shop.days_0_7
  if (group === "8-15") return shop.days_8_15
  if (group === "16-30") return shop.days_16_30
  if (group === "over-30") return shop.days_over_30
  return shop.no_delivery_date
}

/**
 * One unfinished step for a confirmed dispatch.
 * A cancelled bill is the same as no open bill: Not prepared.
 * When Tally is not set up, a reviewed bill is finished.
 */
export function unfinishedBillStep(input: {
  openStatus: "draft" | "submitted" | "reviewed" | "cancelled" | null
  tallyReady: boolean
  hasTally: boolean
}): BillStepId | null {
  if (input.openStatus == null || input.openStatus === "cancelled") return "not_prepared"
  if (input.openStatus === "draft") return "not_submitted"
  if (input.openStatus === "submitted") return "to_review"
  if (!input.tallyReady) return null
  if (input.hasTally) return null
  return "tally_number"
}

/** Missing price stays null. Callers must not treat it as zero. */
export function billAmountOrMissing(amount: number | null | undefined): number | null {
  if (amount == null || Number.isNaN(amount)) return null
  return amount
}

/**
 * Step total for Bills still to finish.
 * Unknown is never shown as ₹0. A partial total names how many have no amount.
 */
export function accountsBillStepAmountDisplay(step: {
  count: number
  amount: number | null | undefined
  without_amount?: number | null
  no_price?: number | null
}): { amountText: string; notes: string[] } {
  const notes: string[] = []
  const missingAmount = step.without_amount ?? 0
  const missingPrice = step.no_price ?? 0
  if (step.count > 0 && (step.amount == null || missingAmount >= step.count)) {
    if (missingPrice > 0) {
      notes.push(
        `${missingPrice} with no price yet`,
      )
    }
    return { amountText: "Amount not known", notes }
  }
  if (missingAmount > 0) {
    notes.push(
      `${missingAmount} without an amount`,
    )
  }
  if (missingPrice > 0) {
    notes.push(`${missingPrice} with no price yet`)
  }
  return {
    amountText: formatAccountsMoney(step.amount ?? 0),
    notes,
  }
}

/** Waiting-row label. One open purchase order uses the singular. */
export function purchaseOrdersFromEmailLabel(count: number): string {
  return count === 1 ? "Purchase order from email" : "Purchase orders from email"
}

/** Count plus a noun that stays singular when the count is 1. */
export function accountsCountPhrase(count: number, singular: string, plural: string): string {
  return `${formatAccountsCount(count)} ${count === 1 ? singular : plural}`
}

/** Shown when the browser cannot read a figure the overview rule needs. */
export const ACCOUNTS_UPDATE_PENDING = "Not available until the database update is applied"

/**
 * Money spent is petty cash expenses plus recurring cost payments.
 * Commission, overtime, and batta are calculated, not paid, so they stay out.
 * An unread source stays null. It is not treated as zero.
 */
export function accountsMoneySpent(input: {
  pettyExpenses: number | null
  recurringPayments: number | null
  pettyRequired: boolean
  recurringRequired: boolean
  commission?: number | null
}): number | null {
  void input.commission
  if (input.pettyRequired && input.pettyExpenses == null) return null
  if (input.recurringRequired && input.recurringPayments == null) return null
  if (!input.pettyRequired && !input.recurringRequired) return null
  return (input.pettyRequired ? (input.pettyExpenses ?? 0) : 0) +
    (input.recurringRequired ? (input.recurringPayments ?? 0) : 0)
}

/** Where money went uses the same petty cash and recurring rows as Money spent. */
export function accountsSpendTotal(rows: { amount: number }[]): number {
  return rows.reduce((sum, row) => sum + row.amount, 0)
}

/** An unread commission amount stays unset. */
export function accountsReadableAmount(value: number | null | undefined): number | null {
  return value == null ? null : value
}

/** Damage waiting line. One held case uses "case is". */
export function casesHeldBackDetail(cases: number): string {
  return cases === 1
    ? "1 case is held back from sale"
    : `${formatAccountsCount(cases)} cases are held back from sale`
}

/** Petty-cash figure line. Equal to the float target is not "on" a moving balance. */
export function pettyCashTargetLine(balance: number, target: number): string {
  if (balance < target) return `${formatAccountsMoney(target - balance)} below the target`
  if (balance > target) return `${formatAccountsMoney(balance - target)} above the target`
  return `At the ${formatAccountsMoney(target)} target`
}

/**
 * Buy when free + on order covers 9 days or fewer.
 * Exactly 9 days still buys. Fewer than 3 deliveries has no quantity.
 */
export function stockBuyDecision(input: {
  freeCases: number
  onOrderCases: number
  soldPerDay: number
  deliveryCount: number
}): { tooFew: boolean; shouldBuy: boolean; buyCases: number | null; lastsDays: number | null } {
  if (input.soldPerDay <= 0) {
    return { tooFew: false, shouldBuy: false, buyCases: null, lastsDays: null }
  }
  const lastsDays = (input.freeCases + input.onOrderCases) / input.soldPerDay
  if (input.deliveryCount < 3) {
    return { tooFew: true, shouldBuy: false, buyCases: null, lastsDays }
  }
  const shouldBuy = input.freeCases + input.onOrderCases <= input.soldPerDay * STOCK_BUY_COVER_LIMIT_DAYS
  if (!shouldBuy) {
    return { tooFew: false, shouldBuy: false, buyCases: 0, lastsDays }
  }
  const raw = input.soldPerDay * STOCK_BUY_COVER_DAYS - input.freeCases - input.onOrderCases
  const buyCases = Math.ceil(Math.max(raw, 0) / STOCK_BUY_ROUND_TO) * STOCK_BUY_ROUND_TO
  return { tooFew: false, shouldBuy: true, buyCases, lastsDays }
}

export function payrollStepIndex(status: string): number {
  if (status === "disbursed") return 3
  if (status === "approved") return 2
  if (status === "hr_ok" || status === "reviewed") return 1
  if (status === "computed") return 0
  return -1
}

export function waitLabel(days: number | null | undefined): string {
  if (days == null) return "—"
  if (days <= 0) return "Today"
  if (days === 1) return "1 day"
  return `${days} days`
}

export function isAccountsOverviewMissing(error: unknown): boolean {
  if (isMissingDatabaseObject(error)) return true
  const message = error instanceof Error ? error.message : String(error)
  return /get_accounts_overview|PGRST202|schema cache/i.test(message)
}

export function accountsOverviewKey(userId: string | undefined, from: string, to: string) {
  return ["accounts-overview", userId ?? "signed-out", from, to] as const
}

export function accountsOverviewDetailKey(
  userId: string | undefined,
  tab: AccountsTabId,
  from: string,
  to: string,
) {
  return ["accounts-overview-detail", userId ?? "signed-out", tab, from, to] as const
}

export async function getAccountsOverview(
  from: string,
  to: string,
  can: (permission: string) => boolean = () => false,
) {
  try {
    return await callRpc<AccountsOverview>("get_accounts_overview", { p_from: from, p_to: to })
  } catch (error) {
    // The new functions are not on every database yet. Use the boards already live.
    if (!isAccountsOverviewMissing(error)) throw error
    const { loadAccountsOverviewFallback } = await import("@/lib/reports/accounts-overview-fallback")
    return loadAccountsOverviewFallback(from, to, can)
  }
}

export async function getAccountsOverviewDetail(
  tab: AccountsTabId,
  from: string,
  to: string,
  can: (permission: string) => boolean = () => false,
) {
  try {
    return await callRpc<AccountsDetail>("get_accounts_overview_detail", {
      p_tab: tab,
      p_from: from,
      p_to: to,
    })
  } catch (error) {
    if (!isAccountsOverviewMissing(error)) throw error
    const { loadAccountsOverviewDetailFallback } = await import(
      "@/lib/reports/accounts-overview-fallback"
    )
    return loadAccountsOverviewDetailFallback(tab, from, to, can)
  }
}

export function eachAccountsDay(from: string, to: string): string[] {
  const days: string[] = []
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day)
  return days
}

export function shiftAccountsDay(day: string, delta: number): string {
  return shiftDay(day, delta)
}

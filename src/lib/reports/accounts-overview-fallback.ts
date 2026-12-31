/**
 * Live Accounts Overview figures while get_accounts_overview is not on the
 * connected database. Reads the same boards the rest of the app already uses.
 * Never calls commission_batta_month. A missing amount stays unset.
 */

import { countPendingDeliveryAttendance } from "@/lib/attendance/delivery-attendance"
import {
  listShopCollections,
  type CollectionOrderRow,
  type CollectionShopRow,
} from "@/lib/collections/api"
import { formatIstDate } from "@/lib/datetime/ist"
import { listDamageReports } from "@/lib/damage/api"
import { listInvoiceEligibleDispatches, listInvoiceNotes } from "@/lib/invoices/api"
import { listOrders } from "@/lib/orders/api"
import { listPayrollRunLines, listPayrollRuns } from "@/lib/payroll/api"
import { listPoQueue } from "@/lib/po-intake/api"
import { listProductSellingPrices } from "@/lib/pricing/api"
import { getPettyCashOverview } from "@/lib/purchasing/petty-cash-api"
import { listRecurringCosts } from "@/lib/purchasing/recurring-api"
import { listStockLotBalances } from "@/lib/inventory/api"
import { listStockReceipts } from "@/lib/receiving/api"
import {
  getStockRefillReceivingReconciliation,
  listStockRefillRequests,
} from "@/lib/refill/api"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import {
  accountsIstDay,
  accountsMoneySpent,
  allocateShopAgeing,
  billAmountOrMissing,
  eachAccountsDay,
  previousAccountsPeriod,
  shiftAccountsDay,
  stockBuyDecision,
  casesHeldBackDetail,
  purchaseOrdersFromEmailLabel,
  unfinishedBillStep,
  type AccountsAttentionItem,
  type AccountsBillRow,
  type AccountsDetail,
  type AccountsOverview,
  type AccountsPeriod,
  type AccountsShopRow,
  type AccountsTabId,
  type BillStepId,
} from "@/lib/reports/accounts-overview"

export type AccountsCan = (permission: string) => boolean

type ReceiptRow = {
  shop_id: string
  amount: number | string
  received_on: string
  payment_method: string
  posted_at: string
}

type CommissionRow = {
  entry_type: string
  payable_amount: number | string
  occurred_on: string
  created_at: string
  year_month: string | null
}

type ProductRow = {
  id: string
  name: string
  sku: string
  is_active: boolean
  hsn_sac_code: string | null
}

type OutcomeRow = {
  dispatch_id: string
  product_id: string
  delivered_cases: number
}

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  return supabase
}

function asNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

async function attempt<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load()
  } catch {
    return null
  }
}

function moneyVisible(can: AccountsCan) {
  return can("collections.read")
}

function istDay(value: string | null | undefined): string | null {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const day = formatIstDate(value)
  return day === "—" ? null : day
}

function ageDays(value: string | null | undefined, today: string): number {
  const day = istDay(value)
  if (!day) return 0
  const start = Date.parse(`${day}T00:00:00Z`)
  const end = Date.parse(`${today}T00:00:00Z`)
  return Math.max(Math.round((end - start) / 86_400_000), 0)
}

function periodFromDates(from: string, to: string): AccountsPeriod {
  const days =
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  const id = days === 1 ? "today" : days === 7 ? "7" : "30"
  return { id, from, to, days }
}

async function loadReceipts(): Promise<ReceiptRow[] | null> {
  return attempt(() =>
    fetchAllRows<ReceiptRow>((start, end) =>
      client()
        .from("shop_payment_receipts")
        .select("shop_id, amount, received_on, payment_method, posted_at")
        .order("received_on")
        .order("id")
        .range(start, end),
    ),
  )
}

type PettyEntryRow = {
  entry_date: string
  entry_kind: string
  amount: number | string
  category_id: string | null
}

async function loadPettyEntries(): Promise<PettyEntryRow[] | null> {
  return attempt(() =>
    fetchAllRows<PettyEntryRow>((start, end) =>
      client()
        .from("petty_cash_entries")
        .select("entry_date, entry_kind, amount, category_id")
        .order("entry_date")
        .range(start, end),
    ),
  )
}

async function loadPettyCategories(): Promise<{ id: string; name: string }[] | null> {
  return attempt(() =>
    fetchAllRows<{ id: string; name: string }>((start, end) =>
      client().from("petty_cash_categories").select("id, name").order("name").range(start, end),
    ),
  )
}

/** Same dispatch visibility as the stock board. Accounts cannot open those rows. */
function canViewDispatches(can: AccountsCan) {
  return (
    can("dispatch.view") ||
    can("dispatch.confirm") ||
    can("dispatch.exception") ||
    can("dispatch.history") ||
    can("deliveries.assign") ||
    can("operations.monitor") ||
    can("deliveries.execute")
  )
}

function pettyExpenseTotal(entries: PettyEntryRow[], from: string, to: string) {
  return entries
    .filter((row) => row.entry_date >= from && row.entry_date <= to && row.entry_kind === "expense")
    .reduce((sum, row) => sum + asNumber(row.amount), 0)
}

async function loadProducts(): Promise<ProductRow[] | null> {
  return attempt(() =>
    fetchAllRows<ProductRow>((start, end) =>
      client()
        .from("products")
        .select("id, name, sku, is_active, hsn_sac_code")
        .order("name")
        .range(start, end),
    ),
  )
}

/**
 * Active holds on reports waiting for verification.
 * Falls back to the report list only when the holds table cannot be read.
 */
async function activeHoldCases(
  reportIds: string[],
  waiting: { active_hold_cases?: number }[],
): Promise<number> {
  const holds = await attempt(() =>
    fetchAllRows<{ quantity_cases: number; status: string; damage_report_id: string }>((start, end) =>
      client()
        .from("damage_stock_holds")
        .select("quantity_cases, status, damage_report_id")
        .eq("status", "active")
        .in("damage_report_id", reportIds)
        .order("damage_report_id")
        .range(start, end),
    ),
  )
  if (holds) {
    return holds.reduce((sum, row) => sum + (row.quantity_cases ?? 0), 0)
  }
  return waiting.reduce((sum, row) => sum + (row.active_hold_cases ?? 0), 0)
}

function shopAgeing(shop: CollectionShopRow, today: string) {
  return allocateShopAgeing(
    asNumber(shop.yet_to_collect),
    (shop.orders ?? []).map((order: CollectionOrderRow) => ({
      deliveredOn: istDay(order.delivered_at) ?? order.delivery_date,
      amount: order.amount_available ? asNumber(order.amount) : null,
    })),
    today,
  )
}

function lastPayment(receipts: ReceiptRow[] | null, shopId: string) {
  const rows = (receipts ?? [])
    .filter((row) => row.shop_id === shopId)
    .sort((left, right) => {
      const byDay = right.received_on.localeCompare(left.received_on)
      if (byDay !== 0) return byDay
      return right.posted_at.localeCompare(left.posted_at)
    })
  return rows[0] ?? null
}

async function loadAttention(
  can: AccountsCan,
  today: string,
  shops: CollectionShopRow[] | null,
): Promise<AccountsAttentionItem[]> {
  const items: AccountsAttentionItem[] = []

  if (can("orders.verify")) {
    const orders = await attempt(() => listOrders("submitted"))
    const waiting = (orders ?? []).filter((row) => row.status === "submitted")
    if (waiting.length > 0) {
      items.push({
        key: "orders",
        label: "Orders to verify",
        detail: "Packing cannot start before this",
        href: "/orders/verification",
        count: waiting.length,
        age_days: Math.max(...waiting.map((row) => ageDays(row.submitted_at, today)), 0),
      })
    }
  }

  if (can("invoices.review")) {
    const notes = await attempt(() => listInvoiceNotes({ status: "submitted" }))
    const waiting = notes ?? []
    if (waiting.length > 0) {
      items.push({
        key: "bills",
        label: "Bills to review",
        detail: "Submitted bills waiting for Accounts",
        href: "/invoices",
        count: waiting.length,
        age_days: Math.max(...waiting.map((row) => ageDays(row.created_at, today)), 0),
      })
    }
  }

  if (can("damage.inbound.verify")) {
    const damage = await attempt(() =>
      listDamageReports({ page: 1, pageSize: 100, status: "submitted" }),
    )
    const waiting = damage?.items ?? []
    if (waiting.length > 0) {
      // Only active holds still keep stock off sale. Reported cases can be higher.
      const cases = await activeHoldCases(waiting.map((row) => row.id), waiting)
      items.push({
        key: "damage",
        label: "Damage reports to verify",
        detail: casesHeldBackDetail(cases),
        href: "/damage/verification",
        count: waiting.length,
        age_days: Math.max(...waiting.map((row) => ageDays(row.created_at, today)), 0),
      })
    }
  }

  if (can("receiving.verify")) {
    const receipts = await attempt(() => listStockReceipts())
    const waiting = (receipts ?? []).filter((row) => row.status === "submitted")
    if (waiting.length > 0) {
      // The receipt list has no updated_at. Read it here; SQL prefers the submit audit row.
      const stamps = await attempt(() =>
        fetchAllRows<{ id: string; updated_at: string }>((start, end) =>
          client()
            .from("stock_receipts")
            .select("id, updated_at")
            .eq("status", "submitted")
            .order("id")
            .range(start, end),
        ),
      )
      const updatedAt = new Map((stamps ?? []).map((row) => [row.id, row.updated_at]))
      items.push({
        key: "receipts",
        label: "Stock receipts to check",
        detail: "Stock is not added until posted",
        href: "/receiving?panel=verification",
        count: waiting.length,
        age_days: Math.max(
          ...waiting.map((row) => ageDays(updatedAt.get(row.id) ?? row.received_date, today)),
          0,
        ),
      })
    }
  }

  if (can("po_intake.review")) {
    const queue = await attempt(() => listPoQueue("open"))
    const waiting = queue ?? []
    if (waiting.length > 0) {
      items.push({
        key: "po",
        label: purchaseOrdersFromEmailLabel(waiting.length),
        detail: "Match it to a shop and items",
        href: "/emails?view=po",
        count: waiting.length,
        age_days: Math.max(...waiting.map((row) => ageDays(row.created_at, today)), 0),
      })
    }
  }

  if (can("attendance.verify")) {
    const pending = await attempt(() => countPendingDeliveryAttendance())
    if ((pending ?? 0) > 0) {
      items.push({
        key: "attendance",
        label: "Attendance selfies",
        detail: "Delivery punches waiting for a check",
        href: "/alm/attendance-verification",
        count: pending ?? 0,
        age_days: 0,
      })
    }
  }

  if (can("products.price.manage") && shops) {
    const missing = shops.flatMap((shop) =>
      (shop.orders ?? []).filter((order) => !order.amount_available),
    )
    if (missing.length > 0) {
      items.push({
        key: "no_price",
        label: "Deliveries with no price",
        detail: "A bill cannot be prepared without a price",
        href: "/masters/prices",
        count: missing.length,
        age_days: Math.max(...missing.map((row) => ageDays(row.delivered_at, today)), 0),
      })
    }
  }

  return items.sort((left, right) => right.age_days - left.age_days || right.count - left.count)
}

async function unfinishedBills(can: AccountsCan, today: string): Promise<AccountsBillRow[]> {
  if (!can("invoices.review")) return []
  const [eligible, drafts, submitted, reviewed] = await Promise.all([
    attempt(() => listInvoiceEligibleDispatches()),
    attempt(() => listInvoiceNotes({ status: "draft" })),
    attempt(() => listInvoiceNotes({ status: "submitted" })),
    attempt(() => listInvoiceNotes({ status: "reviewed" })),
  ])

  const rows: AccountsBillRow[] = []
  for (const dispatch of eligible ?? []) {
    rows.push({
      dispatch_id: dispatch.dispatch_id,
      note_id: null,
      shop_name: dispatch.shop_name,
      step: "not_prepared",
      next_step: "Prepare bill",
      holder: "Store Keeper",
      // Eligible dispatches do not carry a rupee total. A missing price stays unset.
      amount: null,
      no_price: Boolean(dispatch.missing_selling_prices?.length),
      missing_prices: dispatch.missing_selling_prices ?? [],
      wait_days: ageDays(dispatch.dispatched_at, today),
    })
  }

  const addOpen = (
    notes: Awaited<ReturnType<typeof listInvoiceNotes>> | null,
    status: "draft" | "submitted" | "reviewed",
  ) => {
    for (const note of notes ?? []) {
      const step = unfinishedBillStep({
        openStatus: status,
        tallyReady: false,
        hasTally: false,
      })
      if (!step) continue
      rows.push({
        dispatch_id: note.dispatch_id,
        note_id: note.id,
        shop_name: note.shop_name,
        step,
        next_step:
          step === "not_submitted"
            ? "Submit bill"
            : step === "to_review"
              ? "Review bill"
              : "Add Tally number",
        holder: step === "not_submitted" ? "Store Keeper" : "Accounts",
        amount: billAmountOrMissing(asNumber(note.grand_total)),
        no_price: false,
        wait_days: ageDays(note.created_at, today),
      })
    }
  }

  addOpen(drafts, "draft")
  addOpen(submitted, "submitted")
  // Live database has no tally_invoice_references yet, so reviewed bills are finished.
  addOpen(reviewed, "reviewed")
  return rows.sort((left, right) => (right.wait_days ?? 0) - (left.wait_days ?? 0))
}

function billSteps(rows: AccountsBillRow[]) {
  const defs: { step: BillStepId; label: string; holder: string; setup: boolean }[] = [
    { step: "not_prepared", label: "Not prepared", holder: "Store Keeper", setup: true },
    { step: "not_submitted", label: "Not submitted", holder: "Store Keeper", setup: true },
    { step: "to_review", label: "To review", holder: "Accounts", setup: true },
    { step: "tally_number", label: "Tally number", holder: "Accounts", setup: false },
  ]
  return defs.map((def) => {
    const matched = rows.filter((row) => row.step === def.step)
    const priced = matched.filter((row) => row.amount != null)
    return {
      ...def,
      count: matched.length,
      // No known amount stays null. The card then says Amount not known.
      amount: priced.length === 0 ? null : priced.reduce((sum, row) => sum + (row.amount ?? 0), 0),
      no_price: matched.filter((row) => row.no_price).length,
      without_amount: matched.filter((row) => row.amount == null).length,
      oldest_wait_days:
        matched.length === 0 ? null : Math.max(...matched.map((row) => row.wait_days ?? 0)),
    }
  })
}

/** First screen from the boards already live. */
export async function loadAccountsOverviewFallback(
  from: string,
  to: string,
  can: AccountsCan,
): Promise<AccountsOverview> {
  const today = accountsIstDay()
  const period = periodFromDates(from, to)
  const previous = previousAccountsPeriod(period)
  const chartFrom = period.days === 1 ? shiftAccountsDay(to, -6) : from

  const collections = moneyVisible(can)
    ? await attempt(() => listShopCollections({ view: "all" }))
    : null
  const receipts = moneyVisible(can) ? await loadReceipts() : null
  const shops = collections?.shops ?? []
  const owing = shops.filter((shop) => asNumber(shop.yet_to_collect) > 0)

  const deliveredIn = (start: string, end: string) => {
    let amount = 0
    let missing = 0
    let priced = 0
    for (const shop of shops) {
      for (const order of shop.orders ?? []) {
        const day = istDay(order.delivered_at) ?? order.delivery_date
        if (!day || day < start || day > end) continue
        if (!order.amount_available || order.amount == null) missing += 1
        else {
          priced += 1
          amount += asNumber(order.amount)
        }
      }
    }
    return { amount, missing, priced }
  }

  const collectedIn = (start: string, end: string) =>
    (receipts ?? [])
      .filter((row) => row.received_on >= start && row.received_on <= end)
      .reduce((sum, row) => sum + asNumber(row.amount), 0)

  const delivered = deliveredIn(from, to)
  const deliveredPrev = deliveredIn(previous.from, previous.to)
  const yet = owing.reduce((sum, shop) => sum + asNumber(shop.yet_to_collect), 0)

  const ageingTotals = owing.reduce(
    (sum, shop) => {
      const groups = shopAgeing(shop, today)
      sum.days_0_7 += groups.days_0_7
      sum.days_8_15 += groups.days_8_15
      sum.days_16_30 += groups.days_16_30
      sum.days_over_30 += groups.days_over_30
      sum.no_delivery_date += groups.no_delivery_date
      if (groups.days_0_7 > 0) sum.shops_0_7 += 1
      if (groups.days_8_15 > 0) sum.shops_8_15 += 1
      if (groups.days_16_30 > 0) sum.shops_16_30 += 1
      if (groups.days_over_30 > 0) sum.shops_over_30 += 1
      if (groups.no_delivery_date > 0) sum.shops_no_date += 1
      return sum
    },
    {
      days_0_7: 0,
      days_8_15: 0,
      days_16_30: 0,
      days_over_30: 0,
      no_delivery_date: 0,
      shops_0_7: 0,
      shops_8_15: 0,
      shops_16_30: 0,
      shops_over_30: 0,
      shops_no_date: 0,
    },
  )

  const chart = eachAccountsDay(chartFrom, to).map((day) => {
    const dayRows = (receipts ?? []).filter((row) => row.received_on === day)
    return {
      day,
      cash: dayRows
        .filter((row) => row.payment_method === "cash")
        .reduce((sum, row) => sum + asNumber(row.amount), 0),
      upi: dayRows
        .filter((row) => row.payment_method === "upi")
        .reduce((sum, row) => sum + asNumber(row.amount), 0),
      bank: dayRows
        .filter((row) => row.payment_method === "bank")
        .reduce((sum, row) => sum + asNumber(row.amount), 0),
    }
  })

  const bills = await unfinishedBills(can, today)
  const petty =
    can("purchasing.pettycash.manage") ||
    can("purchasing.pettycash.review") ||
    can("purchasing.pettycash.request")
      ? await attempt(() => getPettyCashOverview(today))
      : null

  const pettySpend = Boolean(petty) || can("purchasing.pettycash.manage") || can("purchasing.pettycash.review")
  const recurringSpend = can("purchasing.recurring.read") || can("purchasing.recurring.manage")
  const spentVisible = pettySpend || recurringSpend
  let pettyExpenses: number | null = pettySpend ? null : 0
  if (pettySpend) {
    const entries = await loadPettyEntries()
    // A failed read stays null. Treating it as zero would understate Money spent.
    if (entries) pettyExpenses = pettyExpenseTotal(entries, from, to)
  }
  let recurringPayments: number | null = recurringSpend ? null : 0
  if (recurringSpend) {
    const payments = await attempt(() =>
      fetchAllRows<{ amount: number | string; paid_on: string }>((start, end) =>
        client()
          .from("recurring_cost_payments")
          .select("amount, paid_on")
          .gte("paid_on", from)
          .lte("paid_on", to)
          .order("paid_on")
          .range(start, end),
      ),
    )
    if (payments) {
      recurringPayments = payments.reduce((sum, row) => sum + asNumber(row.amount), 0)
    }
  }
  const spentAmount = accountsMoneySpent({
    pettyExpenses,
    recurringPayments,
    pettyRequired: pettySpend,
    recurringRequired: recurringSpend,
  })

  const attention = await loadAttention(can, today, collections ? shops : null)

  return {
    timezone: "Asia/Kolkata",
    from,
    to,
    previous_from: previous.from,
    previous_to: previous.to,
    today,
    waiting_count: attention.reduce((sum, item) => sum + item.count, 0),
    money: collections
      ? {
          visible: true,
          yet_to_collect: yet,
          shops_owing: owing.length,
          collected: receipts ? collectedIn(from, to) : undefined,
          collected_previous: receipts ? collectedIn(previous.from, previous.to) : undefined,
          delivered_value: delivered.amount,
          delivered_value_previous: deliveredPrev.amount,
          deliveries_without_price: delivered.missing,
          priced_deliveries: delivered.priced,
          chart: receipts ? chart : undefined,
          chart_from: chartFrom,
          chart_says_seven_days: period.days === 1,
        }
      : { visible: false },
    bills: can("invoices.review")
      ? {
          visible: true,
          tally_ready: false,
          unfinished: bills.length,
          steps: billSteps(bills),
        }
      : { visible: false },
    petty: petty
      ? { visible: true, balance: asNumber(petty.balance) }
      : can("purchasing.pettycash.manage") || can("purchasing.pettycash.request")
        ? { visible: true, balance: null }
        : { visible: false },
    spent: spentVisible
      ? {
          visible: true,
          amount: spentAmount,
          note: "Without staff pay",
          negative_commission: null,
        }
      : { visible: false },
    ageing: collections ? { visible: true, ...ageingTotals } : { visible: false },
    attention,
  }
}

async function shopsDetail(can: AccountsCan, today: string): Promise<AccountsDetail> {
  if (!moneyVisible(can)) return { tab: "shops", visible: false, shops: [] }
  const collections = await listShopCollections({ view: "due" })
  const receipts = await loadReceipts()
  const shops: AccountsShopRow[] = collections.shops
    .filter((shop) => asNumber(shop.yet_to_collect) > 0)
    .map((shop) => {
      const groups = shopAgeing(shop, today)
      const paid = lastPayment(receipts, shop.shop_id)
      return {
        shop_id: shop.shop_id,
        shop_name: shop.shop_name,
        route_name: shop.route_name,
        owes: asNumber(shop.yet_to_collect),
        oldest_unpaid_days: groups.oldest_unpaid_days,
        last_payment_on: paid?.received_on ?? null,
        last_payment_method: paid?.payment_method ?? null,
        days_0_7: groups.days_0_7,
        days_8_15: groups.days_8_15,
        days_16_30: groups.days_16_30,
        days_over_30: groups.days_over_30,
        no_delivery_date: groups.no_delivery_date,
      }
    })
    .sort((left, right) => right.owes - left.owes)
  return { tab: "shops", visible: true, shops }
}

async function billsDetail(can: AccountsCan, today: string): Promise<AccountsDetail> {
  if (!can("invoices.review")) {
    return { tab: "bills", visible: false, bills: [], blockers: null }
  }
  const bills = await unfinishedBills(can, today)
  const products = await loadProducts()
  const prices = await attempt(() => listProductSellingPrices({ includeInactive: false }))
  const active = (products ?? []).filter((row) => row.is_active)
  const priced = new Set(
    (prices ?? [])
      .filter(
        (row) =>
          row.is_active &&
          row.effective_from <= today &&
          (row.effective_to == null || row.effective_to >= today),
      )
      .map((row) => row.product_id),
  )
  return {
    tab: "bills",
    visible: true,
    tally_ready: false,
    bills,
    blockers: products
      ? {
          active_items: active.length,
          with_price: active.filter((row) => priced.has(row.id)).length,
          with_hsn: active.filter((row) => Boolean(row.hsn_sac_code?.trim())).length,
        }
      : null,
  }
}

async function spendingDetail(from: string, to: string, can: AccountsCan, today: string) {
  const pettyAllowed =
    can("purchasing.pettycash.manage") ||
    can("purchasing.pettycash.review") ||
    can("purchasing.pettycash.request")
  const days = eachAccountsDay(shiftAccountsDay(today, -29), today)
  let pettyDays: { day: string; balance: number }[] | null = null
  if (pettyAllowed) {
    const overview = await attempt(() => getPettyCashOverview(today))
    const entries = await loadPettyEntries()
    if (overview && entries) {
      pettyDays = days.map((day) => {
        const later = entries
          .filter((row) => row.entry_date > day)
          .reduce((sum, row) => {
            if (row.entry_kind === "expense") return sum + asNumber(row.amount)
            return sum - asNumber(row.amount)
          }, 0)
        return { day, balance: asNumber(overview.balance) + later }
      })
    }
  }

  const spendMap = new Map<string, number>()
  let spendUnavailable = false
  if (pettyAllowed) {
    const entries = await loadPettyEntries()
    const categories = await loadPettyCategories()
    if (!entries) spendUnavailable = true
    const names = new Map((categories ?? []).map((row) => [row.id, row.name]))
    for (const row of entries ?? []) {
      if (row.entry_kind !== "expense" || row.entry_date < from || row.entry_date > to) continue
      const name = (row.category_id && names.get(row.category_id)) || "Petty cash"
      spendMap.set(name, (spendMap.get(name) ?? 0) + asNumber(row.amount))
    }
  }
  if (can("purchasing.recurring.read") || can("purchasing.recurring.manage")) {
    const payments = await attempt(() =>
      fetchAllRows<{ amount: number | string; paid_on: string }>((start, end) =>
        client()
          .from("recurring_cost_payments")
          .select("amount, paid_on")
          .gte("paid_on", from)
          .lte("paid_on", to)
          .range(start, end),
      ),
    )
    if (!payments) spendUnavailable = true
    const total = (payments ?? []).reduce((sum, row) => sum + asNumber(row.amount), 0)
    if (total) spendMap.set("Recurring costs", total)
  }

  let recurring: {
    id: string
    name: string
    amount: number
    next_due_date: string
    late: boolean
  }[] | null = null
  if (can("purchasing.recurring.read") || can("purchasing.recurring.manage")) {
    const list = await attempt(() =>
      listRecurringCosts({
        search: "",
        status: "active",
        due_state: "",
        category_id: "",
        page: 1,
        page_size: 50,
      }),
    )
    recurring = (list?.items ?? [])
      .slice()
      .sort((left, right) => left.next_due_date.localeCompare(right.next_due_date))
      .slice(0, 5)
      .map((row) => ({
        id: row.id,
        name: row.name,
        amount: asNumber(row.amount),
        next_due_date: row.next_due_date,
        late: row.next_due_date < today,
      }))
  }

  return {
    tab: "spending" as const,
    petty_visible: pettyAllowed,
    petty_days: pettyDays,
    spend_visible: pettyAllowed || can("purchasing.recurring.read") || can("purchasing.recurring.manage"),
    spend_unavailable: spendUnavailable,
    spend: spendUnavailable
      ? []
      : [...spendMap.entries()]
          .map(([name, amount]) => ({ name, amount }))
          .filter((row) => row.amount !== 0)
          .sort((left, right) => right.amount - left.amount),
    negative_commission: null,
    recurring_visible: can("purchasing.recurring.read") || can("purchasing.recurring.manage"),
    recurring,
  }
}

async function payDetail(can: AccountsCan, today: string): Promise<AccountsDetail> {
  const yearMonth = today.slice(0, 7)
  let payroll: Extract<AccountsDetail, { tab: "pay" }>["payroll"] = null
  if (can("payroll.access")) {
    const runs = await attempt(() => listPayrollRuns())
    const run = (runs ?? []).find((row) => row.year_month === yearMonth && row.branch_id == null)
    const lines = run ? await attempt(() => listPayrollRunLines(run.id)) : []
    const battaOnPayroll = (lines ?? []).some((line) => asNumber(line.batta) > 0)
    let battaEarned: number | null = 0
    if (can("commission_batta.read") || can("commission_batta.manage")) {
      const monthRows = await attempt(() =>
        fetchAllRows<CommissionRow>((start, end) =>
          client()
            .from("commission_batta_entries")
            .select("entry_type, payable_amount, occurred_on, created_at, year_month")
            .eq("year_month", yearMonth)
            .order("created_at")
            .range(start, end),
        ),
      )
      // Unread batta stays null. Zero would look like nothing was earned.
      battaEarned = monthRows
        ? monthRows
            .filter((row) => row.entry_type === "batta")
            .reduce((sum, row) => sum + asNumber(row.payable_amount), 0)
        : null
    }
    payroll = {
      status: run?.status ?? "open",
      net_total: run ? run.net_total : null,
      staff_count: run?.employee_count ?? 0,
      batta_not_added: battaEarned != null && battaEarned !== 0 && !battaOnPayroll,
      batta_earned: battaEarned,
    }
  }

  let commission: { name: string; amount: number }[] | null = null
  let calculated: string | null = null
  let commissionUnavailable = false
  if (can("commission_batta.read") || can("commission_batta.manage")) {
    const monthRows = await attempt(() =>
      fetchAllRows<CommissionRow>((start, end) =>
        client()
          .from("commission_batta_entries")
          .select("entry_type, payable_amount, occurred_on, created_at, year_month")
          .eq("year_month", yearMonth)
          .order("created_at")
          .range(start, end),
      ),
    )
    if (!monthRows) {
      commissionUnavailable = true
    }
    const map = new Map<string, number>()
    for (const row of monthRows ?? []) {
      const name =
        row.entry_type === "sales"
          ? "Sales"
          : row.entry_type === "collection"
            ? "Collection"
            : row.entry_type === "delivery"
              ? "Delivery"
              : row.entry_type === "overtime"
                ? "Overtime"
                : row.entry_type === "batta"
                  ? "Batta"
                  : null
      if (!name) continue
      map.set(name, (map.get(name) ?? 0) + asNumber(row.payable_amount))
      if (!calculated || row.created_at > calculated) calculated = row.created_at
    }
    commission = commissionUnavailable
      ? null
      : [...map.entries()]
          .map(([name, amount]) => ({ name, amount }))
          .filter((row) => row.amount !== 0)
          .sort((left, right) => right.amount - left.amount)
  }

  return {
    tab: "pay",
    year_month: yearMonth,
    payroll_visible: can("payroll.access"),
    payroll,
    commission_visible: can("commission_batta.read") || can("commission_batta.manage"),
    commission_unavailable: commissionUnavailable,
    commission,
    commission_calculated_at: calculated,
  }
}

async function stockDetail(can: AccountsCan, today: string): Promise<AccountsDetail> {
  if (!can("stock.read")) return { tab: "stock", visible: false, items: [] }
  const salesFrom = shiftAccountsDay(today, -29)
  // Delivered cases sit on dispatches. Without dispatch visibility the read
  // returns no rows, which is not the same as no sales.
  if (!canViewDispatches(can)) {
    return { tab: "stock", visible: true, unavailable: true, items: [] }
  }
  const lots = await attempt(() => listStockLotBalances())
  const products = await loadProducts()
  const outcomes = await attempt(() =>
    fetchAllRows<OutcomeRow & { delivered_at?: string }>((start, end) =>
      client()
        .from("stock_dispatch_outcome_lines")
        .select("dispatch_id, product_id, delivered_cases")
        .order("dispatch_id")
        .range(start, end),
    ),
  )
  // Outcome rows alone do not carry the delivery day. Prefer the collection
  // orders already scoped to fully delivered dispatches.
  const sold = new Map<string, { cases: number; deliveries: Set<string> }>()
  const dispatches = await attempt(() =>
    fetchAllRows<{ id: string; delivered_at: string | null }>((start, end) =>
      client()
        .from("stock_dispatch_requests")
        .select("id, delivered_at")
        .not("delivered_at", "is", null)
        .order("delivered_at")
        .range(start, end),
    ),
  )
  const refills = await attempt(() =>
    listStockRefillRequests({ page: 1, pageSize: 100, status: "approved" }),
  )
  if (!lots || !products || !outcomes || !dispatches || !refills) {
    return { tab: "stock", visible: true, unavailable: true, items: [] }
  }
  const deliveredDay = new Map(
    dispatches
      .map((row) => [row.id, istDay(row.delivered_at)] as const)
      .filter((row): row is readonly [string, string] => Boolean(row[1])),
  )
  for (const row of outcomes) {
    const day = deliveredDay.get(row.dispatch_id)
    if (!day || day < salesFrom || day > today || row.delivered_cases <= 0) continue
    const current = sold.get(row.product_id) ?? { cases: 0, deliveries: new Set<string>() }
    current.cases += row.delivered_cases
    current.deliveries.add(row.dispatch_id)
    sold.set(row.product_id, current)
  }

  const free = new Map<string, number>()
  for (const lot of lots) {
    free.set(lot.product_id, (free.get(lot.product_id) ?? 0) + lot.quantity)
  }

  const onOrder = new Map<string, number>()
  for (const request of refills.items) {
    const receiving = await attempt(() => getStockRefillReceivingReconciliation(request.id))
    // An unread receipt would understate cases on order and invent a buy quantity.
    if (!receiving) {
      return { tab: "stock", visible: true, unavailable: true, items: [] }
    }
    for (const line of receiving.receiving.lines ?? []) {
      onOrder.set(
        line.product_id,
        (onOrder.get(line.product_id) ?? 0) + Math.max(line.outstanding_cases, 0),
      )
    }
  }

  const items = products
    .filter((product) => product.is_active && (sold.get(product.id)?.cases ?? 0) > 0)
    .map((product) => {
      const soldRow = sold.get(product.id) ?? { cases: 0, deliveries: new Set<string>() }
      const soldPerDay = soldRow.cases / 30
      const decision = stockBuyDecision({
        freeCases: free.get(product.id) ?? 0,
        onOrderCases: onOrder.get(product.id) ?? 0,
        soldPerDay,
        deliveryCount: soldRow.deliveries.size,
      })
      return {
        product_id: product.id,
        name: product.name,
        sku: product.sku,
        free_cases: free.get(product.id) ?? 0,
        on_order_cases: onOrder.get(product.id) ?? 0,
        sold_per_day: soldPerDay,
        delivery_count: soldRow.deliveries.size,
        lasts_days: decision.lastsDays,
        too_few: decision.tooFew,
        should_buy: decision.shouldBuy,
        buy_cases: decision.buyCases,
      }
    })
    .sort((left, right) => {
      if (left.should_buy !== right.should_buy) return left.should_buy ? -1 : 1
      return (left.lasts_days ?? 9999) - (right.lasts_days ?? 9999)
    })
    .slice(0, 10)

  return {
    tab: "stock",
    visible: true,
    sales_from: salesFrom,
    sales_to: today,
    delivery_days: 4,
    safety_days: 5,
    cover_days: 14,
    round_to: 10,
    items,
  }
}

export async function loadAccountsOverviewDetailFallback(
  tab: AccountsTabId,
  from: string,
  to: string,
  can: AccountsCan,
): Promise<AccountsDetail> {
  const today = accountsIstDay()
  if (tab === "shops") return shopsDetail(can, today)
  if (tab === "bills") return billsDetail(can, today)
  if (tab === "spending") return spendingDetail(from, to, can, today)
  if (tab === "pay") return payDetail(can, today)
  return stockDetail(can, today)
}

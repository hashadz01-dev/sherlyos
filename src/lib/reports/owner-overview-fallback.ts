/**
 * Live owner Overview figures while get_owner_overview is not on the connected database.
 * Reads the same boards the rest of the app already uses. Never calls commission_batta_month.
 * A missing amount stays unset so the page can say Not available instead of zero.
 */

import { listDeviceUserDailyForDate, listDeviceUserDailyRange } from "@/lib/attendance/api"
import { countPendingDeliveryAttendance } from "@/lib/attendance/delivery-attendance"
import {
  buildOverviewKpis,
  isAttendanceExpectedDay,
  mergeDeviceUserDailyByPerson,
} from "@/lib/attendance/overview"
import { listShopCollections, type CollectionOrderRow, type CollectionShopRow } from "@/lib/collections/api"
import { formatIstDate } from "@/lib/datetime/ist"
import { listRouteDayCrew } from "@/lib/delivery-schedule/api"
import { listDispatchQueue, listPlanVehicles } from "@/lib/dispatch/api"
import { listDamageReports } from "@/lib/damage/api"
import { listCurrentEmployeeShifts, listEmployeeDirectory } from "@/lib/employees/api"
import { listStockBalances, listStockLotBalances } from "@/lib/inventory/api"
import { listHolidays, listLeaveApplicationsInRange, type Holiday } from "@/lib/leave/api"
import { callRpc, loadRows } from "@/lib/masters/api"
import { listOrders } from "@/lib/orders/api"
import { listPayrollRunLines, listPayrollRuns } from "@/lib/payroll/api"
import { listPickingRequests } from "@/lib/picking/api"
import { listProductSellingPrices } from "@/lib/pricing/api"
import { listTickets } from "@/lib/purchasing/api"
import { getOperationsDashboard } from "@/lib/reports/api"
import {
  beforeShiftStart,
  deliveredFullRate,
  generalShiftStart,
  inclusiveDayCount,
  orderFullyDelivered,
  ownerIstDay,
  ownerOrderStep,
  previousOwnerPeriod,
  staffDayCounts,
  type OwnerAttentionItem,
  type OwnerDetail,
  type OwnerGodown,
  type OwnerGodownDetail,
  type OwnerMoneyDetail,
  type OwnerNamedAmount,
  type OwnerOverview,
  type OwnerRecordsDetail,
  type OwnerStaffDay,
  type OwnerStaffDetail,
  type OwnerTabId,
} from "@/lib/reports/owner-overview"
import { listStockReceipts } from "@/lib/receiving/api"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { listStockVerifications } from "@/lib/verification/api"
import {
  listVisibleHolds,
  listVisibleReservations,
  listWarehouseCrates,
  listWarehouseZones,
} from "@/lib/warehouse/api"

export type OwnerCan = (permission: string) => boolean

type ReceiptRow = { id: string; amount: number | string; received_on: string }
type SpendEntry = { name: string; amount: number }
type CommissionRow = {
  entry_type: string
  payable_amount: number | string
  occurred_on: string
  created_at: string
  year_month: string | null
}
type DispatchOutcomeRow = {
  status: string
  delivery_outcome: string | null
  delivered_at: string | null
  attempted_at: string | null
  exception_at: string | null
}
type OutcomeRow = { dispatch_id: string; product_id: string; delivered_cases: number }
type ProductRow = { id: string; name: string; is_active: boolean; expiry_policy: string | null }
type MoveRow = {
  id: string
  transaction_type: string
  quantity: number
  posted_at: string
}
type DamageHeader = {
  id: string
  scenario: string
  status: string
  verified_at: string | null
}
type DamageLine = { damage_report_id: string; quantity_cases: number }

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  return supabase
}

function asNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, date + delta)).toISOString().slice(0, 10)
}

function eachDay(from: string, to: string): string[] {
  const days: string[] = []
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day)
  return days
}

function istDay(value: string | null | undefined): string | null {
  if (!value) return null
  const day = formatIstDate(value)
  return day === "—" ? null : day
}

function inRange(day: string | null, from: string, to: string): boolean {
  return day != null && day >= from && day <= to
}

async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run()
  } catch {
    return null
  }
}

async function selectAll<T>(table: string, columns: string, orderBy: string): Promise<T[]> {
  const supabase = client()
  return fetchAllRows<T>(
    (from, to) =>
      supabase.from(table).select(columns).order(orderBy).order("id").range(from, to) as PromiseLike<{
        data: T[] | null
        error: { message: string } | null
      }>,
  )
}

function moneyVisible(can: OwnerCan) {
  return can("collections.read") && (can("shops.read_all") || can("shops.assign"))
}

function collectionOrders(shops: CollectionShopRow[]): Array<CollectionOrderRow & { shop: CollectionShopRow }> {
  return shops.flatMap((shop) => shop.orders.map((order) => ({ ...order, shop })))
}

/** Period delivered value from Collection orders. Missing prices stay out of the sum. */
export function deliveredInWindow(
  orders: CollectionOrderRow[],
  from: string,
  to: string,
): { amount: number; missing: number; priced: number } {
  let amount = 0
  let missing = 0
  let priced = 0
  for (const order of orders) {
    if (!inRange(istDay(order.delivered_at), from, to)) continue
    if (!order.amount_available || order.amount == null) {
      missing += 1
      continue
    }
    amount += asNumber(order.amount)
    priced += 1
  }
  return { amount, missing, priced }
}

export function collectedInWindow(receipts: ReceiptRow[], from: string, to: string): number {
  return receipts
    .filter((row) => inRange(row.received_on, from, to))
    .reduce((sum, row) => sum + asNumber(row.amount), 0)
}

/** Running delivered value and collected cash for the chart days. */
export function moneyChart(
  orders: CollectionOrderRow[],
  receipts: ReceiptRow[],
  from: string,
  to: string,
) {
  let delivered = 0
  let collected = 0
  return eachDay(from, to).map((day) => {
    delivered += deliveredInWindow(orders, day, day).amount
    collected += collectedInWindow(receipts, day, day)
    return { day, delivered, collected }
  })
}

export function expiryBuckets(
  lots: { quantity: number; expiry_date: string | null }[],
  today: string,
) {
  const expiry = {
    expired: 0,
    within_30: 0,
    days_31_60: 0,
    days_61_90: 0,
    over_90: 0,
    no_date: 0,
    lot_on_hand: 0,
  }
  for (const lot of lots) {
    if (lot.quantity <= 0) continue
    expiry.lot_on_hand += lot.quantity
    if (!lot.expiry_date) {
      expiry.no_date += lot.quantity
      continue
    }
    const days = Math.round(
      (Date.parse(`${lot.expiry_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
    )
    if (days < 0) expiry.expired += lot.quantity
    else if (days <= 30) expiry.within_30 += lot.quantity
    else if (days <= 60) expiry.days_31_60 += lot.quantity
    else if (days <= 90) expiry.days_61_90 += lot.quantity
    else expiry.over_90 += lot.quantity
  }
  return expiry
}

function attentionItem(
  key: string,
  label: string,
  detail: string,
  href: string,
  count: number,
): OwnerAttentionItem | null {
  if (count <= 0) return null
  return { key, label, detail, href, count }
}

async function loadHolidays(from: string, to: string): Promise<Holiday[]> {
  const years = new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])
  const rows = await Promise.all([...years].map((year) => attempt(() => listHolidays(year))))
  return rows.flatMap((row) => row ?? [])
}

async function loadReceipts(from: string, to: string): Promise<ReceiptRow[] | null> {
  return attempt(() =>
    fetchAllRows<ReceiptRow>((start, end) =>
      client()
        .from("shop_payment_receipts")
        .select("id, amount, received_on")
        .gte("received_on", from)
        .lte("received_on", to)
        .order("received_on")
        .order("id")
        .range(start, end),
    ),
  )
}

async function loadSpend(from: string, to: string, can: OwnerCan) {
  const petty =
    can("purchasing.pettycash.manage") ||
    can("purchasing.pettycash.review") ||
    can("purchasing.pettycash.request")
    ? await attempt(async () => {
        const entries = await fetchAllRows<{
          id: string
          entry_kind: string
          entry_date: string
          amount: number | string
          category_id: string | null
          category_other: string | null
        }>((start, end) =>
          client()
            .from("petty_cash_entries")
            .select("id, entry_kind, entry_date, amount, category_id, category_other")
            .eq("entry_kind", "expense")
            .gte("entry_date", from)
            .lte("entry_date", to)
            .order("entry_date")
            .order("id")
            .range(start, end),
        )
        const categories = await attempt(() =>
          selectAll<{ id: string; name: string }>("petty_cash_categories", "id, name", "name"),
        )
        const names = new Map((categories ?? []).map((row) => [row.id, row.name]))
        return entries.map((row) => ({
          name: names.get(row.category_id ?? "") || row.category_other || "Petty cash",
          amount: asNumber(row.amount),
        }))
      })
    : null

  const recurring = can("purchasing.recurring.read") || can("purchasing.recurring.manage")
    ? await attempt(() =>
        fetchAllRows<{ id: string; amount: number | string; paid_on: string }>((start, end) =>
          client()
            .from("recurring_cost_payments")
            .select("id, amount, paid_on")
            .gte("paid_on", from)
            .lte("paid_on", to)
            .order("paid_on")
            .order("id")
            .range(start, end),
        ),
      )
    : null

  const bars: SpendEntry[] = []
  for (const row of petty ?? []) bars.push(row)
  if (recurring) {
    const amount = recurring.reduce((sum, row) => sum + asNumber(row.amount), 0)
    if (amount !== 0) bars.push({ name: "Recurring costs", amount })
  }

  const grouped = new Map<string, number>()
  for (const row of bars) grouped.set(row.name, (grouped.get(row.name) ?? 0) + row.amount)
  const spend = [...grouped.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount)

  // Commission, overtime, and batta are calculated, not paid, so they stay out of spend.
  const readable = petty != null || recurring != null
  const amount = spend.reduce((sum, row) => sum + row.amount, 0)

  return {
    visible: readable,
    amount: readable ? amount : undefined,
    note: readable ? "Without staff pay" : undefined,
    spend,
    negative: null,
    calculatedAt: null,
    commission: null,
  }
}

async function loadGodowns(can: OwnerCan): Promise<OwnerOverview["stock"]> {
  if (!can("stock.read") && !can("operations.monitor")) return { visible: false, godowns: [] }

  const [balances, lots, reservations, holds, crates, zones, dashboard] = await Promise.all([
    attempt(() => listStockBalances()),
    attempt(() => listStockLotBalances()),
    attempt(() => listVisibleReservations()),
    attempt(() => listVisibleHolds()),
    attempt(() => listWarehouseCrates()),
    attempt(() => listWarehouseZones()),
    attempt(() => getOperationsDashboard(null)),
  ])
  if (!balances) return { visible: false, godowns: [] }

  const zoneById = new Map((zones ?? []).map((zone) => [zone.id, zone]))
  const crateById = new Map((crates ?? []).map((crate) => [crate.id, crate]))
  const quarantine = new Set(
    (crates ?? [])
      .filter((crate) => {
        const zone = zoneById.get(crate.zone_id)
        return crate.location_role === "quarantine" || zone?.location_role === "quarantine"
      })
      .map((crate) => crate.id),
  )

  const onHandByGodown = new Map<string, number>()
  const godownMeta = new Map<string, { code: string; name: string }>()
  for (const row of balances) {
    onHandByGodown.set(row.godown_id, (onHandByGodown.get(row.godown_id) ?? 0) + asNumber(row.quantity))
    godownMeta.set(row.godown_id, { code: row.godown_code, name: row.godown_name })
  }
  for (const branch of dashboard?.authorized_branches ?? []) {
    if (!godownMeta.has(branch.id)) {
      godownMeta.set(branch.id, { code: branch.code, name: branch.name })
      onHandByGodown.set(branch.id, onHandByGodown.get(branch.id) ?? 0)
    }
  }

  const canSplit = Boolean(lots && reservations?.visible && holds?.visible && crates && zones)
  const reservedByLot = new Map<string, number>()
  const holdByLot = new Map<string, number>()
  const reservedByGodown = new Map<string, number>()
  const holdByGodown = new Map<string, number>()

  if (canSplit && reservations && holds) {
    for (const row of reservations.rows) {
      const key = `${row.lot_id ?? ""}:${row.crate_id}`
      reservedByLot.set(key, (reservedByLot.get(key) ?? 0) + asNumber(row.reserved_cases))
      const crate = crateById.get(row.crate_id)
      const branchId = crate ? zoneById.get(crate.zone_id)?.branch_id : undefined
      if (branchId) {
        reservedByGodown.set(branchId, (reservedByGodown.get(branchId) ?? 0) + asNumber(row.reserved_cases))
      }
    }
    for (const row of holds.rows) {
      if (row.status !== "active" && row.status !== "transferred") continue
      const key = `${row.lot_id ?? ""}:${row.crate_id}`
      holdByLot.set(key, (holdByLot.get(key) ?? 0) + asNumber(row.quantity_cases))
    }

    const balanceByCrateProduct = new Map<string, number>()
    for (const row of balances) {
      const key = `${row.crate_id}:${row.product_id}`
      balanceByCrateProduct.set(key, (balanceByCrateProduct.get(key) ?? 0) + asNumber(row.quantity))
    }
    const heldByCrateProduct = new Map<string, number>()
    for (const row of holds.rows) {
      if (row.status !== "active") continue
      const key = `${row.crate_id}:${row.product_id}`
      heldByCrateProduct.set(key, (heldByCrateProduct.get(key) ?? 0) + asNumber(row.quantity_cases))
    }
    for (const [key, held] of heldByCrateProduct) {
      const onHand = balanceByCrateProduct.get(key) ?? 0
      if (onHand <= 0) continue
      const crateId = key.split(":")[0]
      const crate = crateById.get(crateId)
      const branchId = crate ? zoneById.get(crate.zone_id)?.branch_id : undefined
      if (!branchId) continue
      holdByGodown.set(branchId, (holdByGodown.get(branchId) ?? 0) + Math.min(held, onHand))
    }
  }

  const freeByGodown = new Map<string, number>()
  if (canSplit && lots) {
    for (const lot of lots) {
      if (lot.quantity <= 0 || lot.lot_status !== "available") continue
      const free = quarantine.has(lot.crate_id)
        ? 0
        : Math.max(
            lot.quantity -
              (reservedByLot.get(`${lot.lot_id}:${lot.crate_id}`) ?? 0) -
              (holdByLot.get(`${lot.lot_id}:${lot.crate_id}`) ?? 0),
            0,
          )
      freeByGodown.set(lot.godown_id, (freeByGodown.get(lot.godown_id) ?? 0) + free)
    }
  }

  const godowns: OwnerGodown[] = [...godownMeta.entries()]
    .sort((a, b) => a[1].code.localeCompare(b[1].code))
    .map(([branchId, meta]) => {
      const onHand = onHandByGodown.get(branchId) ?? 0
      const free = canSplit ? (freeByGodown.get(branchId) ?? 0) : null
      const reserved = canSplit ? (reservedByGodown.get(branchId) ?? 0) : 0
      const onHold = canSplit ? (holdByGodown.get(branchId) ?? 0) : 0
      return {
        branch_id: branchId,
        code: meta.code,
        name: meta.name,
        on_hand: onHand,
        free,
        reserved,
        on_hold: onHold,
        not_sellable: free == null ? null : onHand - free - reserved - onHold,
        planned_capacity: 1200,
      }
    })

  const onHand = [...onHandByGodown.values()].reduce((sum, value) => sum + value, 0)
  const dashboardFree =
    dashboard?.inventory.available_to_pick?.state === "available"
      ? dashboard.inventory.available_to_pick.value
      : null
  const free = canSplit
    ? godowns.reduce((sum, row) => sum + (row.free ?? 0), 0)
    : dashboardFree

  return {
    visible: true,
    on_hand: onHand,
    free,
    free_available: free != null,
    planned_capacity: 1200,
    godowns,
  }
}

/**
 * Commission entries are closed to a direct table read. The read-only function
 * returns the same rows and never calls commission_batta_month.
 */
async function loadCommissionEntries(from: string, to: string): Promise<CommissionRow[] | null> {
  const fromRpc = await attempt(async () => {
    const rows = await callRpc<CommissionRow[]>("list_owner_commission_entries", {
      p_from: from,
      p_to: to,
    })
    return Array.isArray(rows) ? rows : []
  })
  if (fromRpc) return fromRpc
  return attempt(() =>
    fetchAllRows<CommissionRow>((start, end) =>
      client()
        .from("commission_batta_entries")
        .select("id, entry_type, payable_amount, occurred_on, created_at, year_month")
        .order("occurred_on")
        .order("id")
        .range(start, end),
    ),
  )
}

async function loadStaff(today: string, can: OwnerCan): Promise<OwnerOverview["staff"]> {
  if (!can("attendance.read")) return { visible: false }
  const [employees, punches, leave, holidays, shifts] = await Promise.all([
    attempt(() => listEmployeeDirectory()),
    attempt(() => listDeviceUserDailyForDate(today)),
    attempt(() => listLeaveApplicationsInRange(today, today)),
    loadHolidays(today, today),
    attempt(() => listCurrentEmployeeShifts()),
  ])
  if (!employees || !punches) return { visible: false }

  const merged = mergeDeviceUserDailyByPerson(punches)
  const kpis = buildOverviewKpis(employees, merged, "all")
  const presentIds = new Set(
    merged.map((row) => row.employee_id).filter((id): id is string => Boolean(id)),
  )
  const staffIds = new Set(
    employees
      .filter((row) => row.status === "active" && row.designation.trim() !== "Owner")
      .map((row) => row.id),
  )
  const onLeaveIds = new Set(
    (leave ?? [])
      .filter(
        (row) =>
          row.status === "approved" &&
          row.from_date <= today &&
          row.to_date >= today &&
          staffIds.has(row.employee_id),
      )
      .map((row) => row.employee_id),
  )
  const onLeaveWithoutPunch = [...onLeaveIds].filter((id) => !presentIds.has(id)).length
  const expected = isAttendanceExpectedDay(today, holidays)
  const counts = staffDayCounts({
    staff: kpis.activeStaff,
    present: kpis.present,
    onLeaveWithoutPunch,
    attendanceExpected: expected,
    punchRows: merged.length,
    isToday: true,
  })
  const shiftStart = generalShiftStart((shifts ?? []).map((row) => row.start_time))
  return {
    visible: true,
    present: kpis.present,
    staff: kpis.activeStaff,
    on_leave: onLeaveIds.size,
    no_punch: counts.no_punch,
    not_in_yet: counts.not_in_yet,
    before_shift: expected && beforeShiftStart(new Date(), shiftStart, today),
  }
}

async function loadOrders(can: OwnerCan) {
  if (!can("operations.monitor") && !can("orders.verify") && !can("orders.capture")) {
    return { visible: false as const }
  }
  const [orders, picking, dispatch, collections] = await Promise.all([
    attempt(() => listOrders(null)),
    attempt(() => listPickingRequests(null)),
    attempt(() => listDispatchQueue(null)),
    attempt(() => listShopCollections({ view: "all" })),
  ])
  if (!orders || !picking || !dispatch) return { visible: false as const }

  const deliveredOrders = new Set(
    (collections?.shops ?? []).flatMap((shop) => shop.orders.map((order) => order.order_id)),
  )
  const steps = { to_verify: 0, to_pack: 0, packing: 0, ready: 0, loading: 0, on_the_road: 0, open: 0 }
  const keys = ["to_verify", "to_pack", "packing", "ready", "loading", "on_the_road"] as const

  for (const order of orders) {
    const dispatches = dispatch.filter((row) => row.kind === "dispatch" && row.order_id === order.id)
    const dispatchStatuses = dispatches.map((row) => row.status)
    const step = ownerOrderStep({
      status: order.status,
      // Fulfilment can say fulfilled while the dispatch is still in transit.
      fullyDelivered: orderFullyDelivered({
        dispatchStatuses,
        collectionDelivered: deliveredOrders.has(order.id),
      }),
      hasException: dispatches.some((row) => row.status === "exception"),
      dispatchStatuses,
      pickingStatuses: picking.filter((row) => row.order_id === order.id).map((row) => row.status),
    })
    if (step == null) continue
    steps[keys[step - 1]] += 1
    steps.open += 1
  }

  return {
    visible: true as const,
    steps,
    blocked: picking.filter((row) => row.status === "blocked").length,
    failed: dispatch.filter((row) => row.kind === "dispatch" && row.status === "exception").length,
    noProof: dispatch.filter(
      (row) =>
        row.kind === "dispatch" &&
        (row.status === "dispatched" || row.status === "in_transit") &&
        row.stock_consumed,
    ).length,
  }
}

/** First-screen figures from the live boards already on this database. */
export async function loadOwnerOverviewFallback(
  from: string,
  to: string,
  can: OwnerCan,
): Promise<OwnerOverview> {
  const today = ownerIstDay()
  const days = inclusiveDayCount(from, to)
  const previous = previousOwnerPeriod({ id: days === 1 ? "today" : days === 7 ? "7" : "30", from, to, days })
  const chartFrom = days === 1 ? shiftDay(to, -6) : from
  const receiptFrom = previous.from < chartFrom ? previous.from : chartFrom

  const collections = moneyVisible(can) ? await attempt(() => listShopCollections({ view: "all" })) : null
  const receipts = collections ? await loadReceipts(receiptFrom, to) : null
  const orders = collectionOrders(collections?.shops ?? [])

  const [stock, staff, orderState, spend, vehicles, crew, lots, receiptsOpen, damage, leave, selfies, purchases] =
    await Promise.all([
      loadGodowns(can),
      loadStaff(today, can),
      loadOrders(can),
      loadSpend(from, to, can),
      can("vehicles.view") ? attempt(() => listPlanVehicles()) : Promise.resolve(null),
      can("vehicles.view") ? attempt(() => listRouteDayCrew(today)) : Promise.resolve(null),
      can("stock.read") ? attempt(() => listStockLotBalances()) : Promise.resolve(null),
      can("operations.monitor") || can("receiving.verify") || can("receiving.execute")
        ? attempt(() => listStockReceipts())
        : Promise.resolve(null),
      can("damage.read")
        ? attempt(() => listDamageReports({ status: "submitted", page: 1, pageSize: 1 }))
        : Promise.resolve(null),
      can("leave.approve") || can("leave.manage")
        ? attempt(() => listLeaveApplicationsInRange(shiftDay(today, -60), shiftDay(today, 120)))
        : Promise.resolve(null),
      can("attendance.verify") ? attempt(() => countPendingDeliveryAttendance()) : Promise.resolve(null),
      can("purchasing.approve")
        ? attempt(async () => {
            const statuses = ["submitted", "under_review", "on_hold"]
            const pages = await Promise.all(
              statuses.map((status) =>
                listTickets({
                  view: "all",
                  status,
                  priority: "",
                  categoryId: "",
                  branchId: "",
                  search: "",
                  createdFrom: "",
                  createdTo: "",
                  page: 1,
                  pageSize: 1,
                }),
              ),
            )
            return pages.reduce((sum, page) => sum + page.total, 0)
          })
        : Promise.resolve(null),
    ])

  const delivered = collections ? deliveredInWindow(orders, from, to) : null
  const deliveredPrev = collections ? deliveredInWindow(orders, previous.from, previous.to) : null
  const yet = collections
    ? collections.shops.reduce((sum, shop) => sum + asNumber(shop.yet_to_collect), 0)
    : null
  const shopsOwing = collections
    ? collections.shops.filter((shop) => asNumber(shop.yet_to_collect) > 0).length
    : null

  const money: OwnerOverview["money"] = collections
    ? {
        visible: true,
        delivered_value: delivered?.amount,
        delivered_value_previous: deliveredPrev?.amount,
        deliveries_without_price: delivered?.missing,
        deliveries_without_price_previous: deliveredPrev?.missing,
        priced_deliveries: delivered?.priced,
        collected: receipts ? collectedInWindow(receipts, from, to) : undefined,
        collected_previous: receipts ? collectedInWindow(receipts, previous.from, previous.to) : undefined,
        yet_to_collect: yet ?? undefined,
        shops_owing: shopsOwing ?? undefined,
        chart_from: chartFrom,
        chart_says_seven_days: days === 1,
        chart: receipts ? moneyChart(orders, receipts, chartFrom, to) : undefined,
      }
    : { visible: false }

  const deliveryVisible = can("dispatch.view") || can("operations.monitor")
  const deliveredOrders = orders.filter((order) => inRange(istDay(order.delivered_at), from, to))
  const orderRows = deliveryVisible ? await attempt(() => listOrders(null)) : null
  const submitted = new Map((orderRows ?? []).map((row) => [row.id, row.submitted_at]))
  const durations = deliveredOrders
    .map((order) => {
      const start = submitted.get(order.order_id)
      if (!start || !order.delivered_at) return null
      return (Date.parse(order.delivered_at) - Date.parse(start)) / 86_400_000
    })
    .filter((value): value is number => value != null && Number.isFinite(value))
  const outcomeRows = deliveryVisible
    ? await attempt(() =>
        selectAll<DispatchOutcomeRow>(
          "stock_dispatch_requests",
          "id, status, delivery_outcome, delivered_at, attempted_at, exception_at",
          "id",
        ),
      )
    : null
  const periodOutcomes = (outcomeRows ?? [])
    .filter((row) =>
      inRange(istDay(row.delivered_at ?? row.attempted_at ?? row.exception_at), from, to),
    )
    .map((row) => row.delivery_outcome)
  const full = outcomeRows ? deliveredFullRate(periodOutcomes) : null

  const attention = [
    attentionItem(
      "expired",
      "Expired cases on hand",
      "Take off the racks",
      "/inventory/lots",
      (lots ?? [])
        .filter((lot) => lot.quantity > 0 && lot.expiry_date != null && lot.expiry_date < today)
        .reduce((sum, lot) => sum + lot.quantity, 0),
    ),
    attentionItem("failed", "Failed deliveries", "Open the delivery run", "/delivery-runs", orderState.visible ? orderState.failed : 0),
    attentionItem(
      "to_pack",
      "Orders waiting to be packed",
      "Verified, nothing reserved",
      "/orders",
      orderState.visible ? orderState.steps.to_pack : 0,
    ),
    attentionItem(
      "packing_blocked",
      "Packing blocked",
      "Open packing exceptions",
      "/picking/exceptions",
      orderState.visible ? orderState.blocked : 0,
    ),
    attentionItem("damage", "Damage reports to verify", "Cases are held back from sale", "/damage/verification", damage?.total ?? 0),
    attentionItem("no_proof", "Deliveries without proof", "On the road now", "/delivery-runs", orderState.visible ? orderState.noProof : 0),
    attentionItem(
      "no_price",
      "Deliveries with no price",
      "Left out of delivered value",
      "/collections",
      delivered?.missing ?? 0,
    ),
    attentionItem(
      "receipts",
      "Receipts to finish",
      "Stock is not added until posted",
      "/receiving?panel=verification",
      (receiptsOpen ?? []).filter((row) => ["draft", "submitted", "held"].includes(row.status)).length,
    ),
    attentionItem("purchases", "Purchase requests", "Waiting for a decision", "/purchasing/approvals", purchases ?? 0),
    attentionItem(
      "leave",
      "Leave to approve",
      "Waiting for a decision",
      "/alm/leave",
      (leave ?? []).filter((row) => row.status === "pending").length,
    ),
    attentionItem("selfies", "Selfies to approve", "Delivery attendance", "/alm/attendance-verification", selfies ?? 0),
  ].filter((item): item is OwnerAttentionItem => item != null)

  return {
    timezone: "Asia/Kolkata",
    from,
    to,
    previous_from: previous.from,
    previous_to: previous.to,
    money,
    orders: orderState.visible ? { visible: true, steps: orderState.steps } : { visible: false },
    delivery: deliveryVisible
      ? {
          visible: true,
          delivered_count: full ? full.delivered : deliveredOrders.length,
          outcome_count: full ? full.outcomes : deliveredOrders.length,
          full_rate: full?.rate ?? null,
          full_rate_reason: outcomeRows
            ? full?.reason ?? null
            : "Delivery outcomes could not be read.",
          avg_days:
            durations.length === 0
              ? null
              : Math.round((durations.reduce((sum, value) => sum + value, 0) / durations.length) * 10) / 10,
        }
      : { visible: false },
    vehicles:
      vehicles && crew
        ? {
            visible: true,
            out: new Set(crew.map((row) => row.vehicle_id).filter((id): id is string => Boolean(id))).size,
            active: vehicles.length,
          }
        : { visible: false },
    stock,
    staff,
    spent: spend.visible
      ? { visible: true, amount: spend.amount, note: spend.note }
      : { visible: false },
    attention,
  }
}

function topAmounts(rows: OwnerNamedAmount[], limit: number) {
  const sorted = [...rows].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name))
  return {
    top: sorted.slice(0, limit),
    other: sorted.slice(limit).reduce((sum, row) => sum + row.amount, 0),
  }
}

async function loadMoneyDetail(from: string, to: string, can: OwnerCan): Promise<OwnerMoneyDetail> {
  const collections = moneyVisible(can) ? await attempt(() => listShopCollections({ view: "all" })) : null
  const spend = await loadSpend(from, to, can)
  const shops = collections
    ? topAmounts(
        collections.shops
          .filter((shop) => asNumber(shop.yet_to_collect) > 0)
          .map((shop) => ({ name: shop.shop_name, amount: asNumber(shop.yet_to_collect) })),
        4,
      )
    : null

  const routeTotals = new Map<string, number>()
  if (collections) {
    for (const shop of collections.shops) {
      for (const order of shop.orders) {
        if (!inRange(istDay(order.delivered_at), from, to)) continue
        if (!order.amount_available || order.amount == null) continue
        const name = shop.route_name?.trim() || "No route"
        routeTotals.set(name, (routeTotals.get(name) ?? 0) + asNumber(order.amount))
      }
    }
  }

  let items: OwnerMoneyDetail["items"] = null
  if (can("dispatch.view") || can("operations.monitor")) {
    const outcomes = await attempt(() =>
      selectAll<OutcomeRow>("stock_dispatch_outcome_lines", "id, dispatch_id, product_id, delivered_cases", "dispatch_id"),
    )
    const products = await attempt(() => loadRows<ProductRow>("products", "id, name, is_active, expiry_policy", "name"))
    if (outcomes && products && collections) {
      const deliveredIds = new Set(
        collectionOrders(collections.shops)
          .filter((order) => inRange(istDay(order.delivered_at), from, to))
          .map((order) => order.dispatch_id),
      )
      const names = new Map(products.map((row) => [row.id, row.name]))
      const totals = new Map<string, number>()
      for (const line of outcomes) {
        if (!deliveredIds.has(line.dispatch_id) || line.delivered_cases <= 0) continue
        const name = names.get(line.product_id) || "Item"
        totals.set(name, (totals.get(name) ?? 0) + line.delivered_cases)
      }
      const ranked = [...totals.entries()]
        .map(([name, cases]) => ({ name, cases }))
        .sort((a, b) => b.cases - a.cases || a.name.localeCompare(b.name))
      items = {
        top: ranked.slice(0, 5),
        other: ranked.slice(5).reduce((sum, row) => sum + row.cases, 0),
      }
    }
  }

  return {
    tab: "money",
    shops_visible: Boolean(collections),
    shops: shops?.top ?? null,
    shops_other: shops?.other ?? null,
    routes_visible: Boolean(collections),
    routes: collections
      ? [...routeTotals.entries()]
          .map(([name, amount]) => ({ name, amount }))
          .sort((a, b) => b.amount - a.amount)
      : null,
    items_visible: can("dispatch.view") || can("operations.monitor"),
    items,
    spend_visible: spend.visible,
    spend: spend.spend,
    negative_commission: spend.negative,
    commission_calculated_at: spend.calculatedAt,
  }
}

async function loadGodownDetail(from: string, to: string, can: OwnerCan): Promise<OwnerGodownDetail> {
  const days = inclusiveDayCount(from, to)
  const chartFrom = days === 1 ? shiftDay(to, -6) : from
  const today = ownerIstDay()
  const inventory = can("stock.read") || can("operations.monitor")
  const lots = inventory ? await attempt(() => listStockLotBalances()) : null
  const moves = inventory
    ? await attempt(() =>
        fetchAllRows<MoveRow>((start, end) =>
          client()
            .from("stock_transactions")
            .select("id, transaction_type, quantity, posted_at")
            .in("transaction_type", ["RECEIPT", "DISPATCH"])
            .order("posted_at")
            .order("id")
            .range(start, end),
        ),
      )
    : null

  const daily = eachDay(chartFrom, to).map((day) => {
    const rows = (moves ?? []).filter((row) => istDay(row.posted_at) === day)
    return {
      day,
      received: rows
        .filter((row) => row.transaction_type === "RECEIPT")
        .reduce((sum, row) => sum + Math.abs(asNumber(row.quantity)), 0),
      dispatched: rows
        .filter((row) => row.transaction_type === "DISPATCH")
        .reduce((sum, row) => sum + Math.abs(asNumber(row.quantity)), 0),
    }
  })
  const flow =
    days === 30
      ? Array.from({ length: 5 }, (_, bucket) => {
          const slice = daily.slice(bucket * 6, bucket * 6 + 6)
          return {
            label: `${slice[0]?.day ?? ""} to ${slice[slice.length - 1]?.day ?? ""}`,
            received: slice.reduce((sum, row) => sum + row.received, 0),
            dispatched: slice.reduce((sum, row) => sum + row.dispatched, 0),
          }
        })
      : daily.map((row) => ({ label: row.day, received: row.received, dispatched: row.dispatched }))

  let damage: OwnerGodownDetail["damage"] = null
  let held: number | null = null
  let quarantine: number | null = null
  if (can("damage.read")) {
    const headers = await attempt(() =>
      selectAll<DamageHeader>("damage_reports", "id, scenario, status, verified_at", "id"),
    )
    const lines = await attempt(() =>
      selectAll<DamageLine>("damage_report_lines", "id, damage_report_id, quantity_cases", "id"),
    )
    if (headers && lines) {
      const inPeriod = new Set(
        headers
          .filter((row) => row.status === "verified" && inRange(istDay(row.verified_at), from, to))
          .map((row) => row.id),
      )
      const scenario = new Map(headers.map((row) => [row.id, row.scenario]))
      const totals = new Map<string, number>()
      for (const line of lines) {
        if (!inPeriod.has(line.damage_report_id)) continue
        const name = scenario.get(line.damage_report_id) || "Damage"
        totals.set(name, (totals.get(name) ?? 0) + asNumber(line.quantity_cases))
      }
      damage = [...totals.entries()]
        .map(([name, cases]) => ({ scenario: name, cases }))
        .sort((a, b) => b.cases - a.cases)
    }
    const holds = await attempt(() => listVisibleHolds())
    const crates = await attempt(() => listWarehouseCrates())
    const zones = await attempt(() => listWarehouseZones())
    if (holds?.visible) {
      held = holds.rows
        .filter((row) => row.status === "active" || row.status === "transferred")
        .reduce((sum, row) => sum + asNumber(row.quantity_cases), 0)
      const zoneById = new Map((zones ?? []).map((zone) => [zone.id, zone]))
      const quarantineCrates = new Set(
        (crates ?? [])
          .filter((crate) => {
            const zone = zoneById.get(crate.zone_id)
            return crate.location_role === "quarantine" || zone?.location_role === "quarantine"
          })
          .map((crate) => crate.id),
      )
      quarantine = holds.rows
        .filter(
          (row) =>
            (row.status === "active" || row.status === "transferred") && quarantineCrates.has(row.crate_id),
        )
        .reduce((sum, row) => sum + asNumber(row.quantity_cases), 0)
    }
  }

  return {
    tab: "godown",
    expiry_visible: Boolean(lots),
    expiry: lots ? expiryBuckets(lots, today) : null,
    flow_visible: Boolean(moves),
    flow_grouped: days === 30,
    flow_says_seven_days: days === 1,
    flow: moves ? flow : null,
    damage_visible: can("damage.read"),
    damage,
    held_cases: held,
    quarantine_cases: quarantine,
  }
}

async function loadStaffDetail(from: string, to: string, can: OwnerCan): Promise<OwnerStaffDetail> {
  const days = inclusiveDayCount(from, to)
  const chartFrom = days === 1 ? shiftDay(to, -6) : from
  const attendanceVisible = can("attendance.read")
  let attendance: OwnerStaffDay[] | null = null
  if (attendanceVisible) {
    const [employees, punches, leave, holidays] = await Promise.all([
      attempt(() => listEmployeeDirectory()),
      attempt(() => listDeviceUserDailyRange(chartFrom, to)),
      attempt(() => listLeaveApplicationsInRange(chartFrom, to)),
      loadHolidays(chartFrom, to),
    ])
    if (employees && punches) {
      const merged = mergeDeviceUserDailyByPerson(punches)
      attendance = eachDay(chartFrom, to).map((day) => {
        const dayRows = merged.filter((row) => row.work_date === day)
        const kpis = buildOverviewKpis(employees, dayRows, "all")
        const presentIds = new Set(
          dayRows.map((row) => row.employee_id).filter((id): id is string => Boolean(id)),
        )
        const staffIds = new Set(
          employees
            .filter((row) => row.status === "active" && row.designation.trim() !== "Owner")
            .map((row) => row.id),
        )
        const onLeave = (leave ?? []).filter(
          (row) =>
            row.status === "approved" &&
            row.from_date <= day &&
            row.to_date >= day &&
            staffIds.has(row.employee_id),
        )
        const onLeaveIds = new Set(onLeave.map((row) => row.employee_id))
        const off = !isAttendanceExpectedDay(day, holidays)
        const counts = staffDayCounts({
          staff: kpis.activeStaff,
          present: kpis.present,
          onLeaveWithoutPunch: [...onLeaveIds].filter((id) => !presentIds.has(id)).length,
          attendanceExpected: !off,
          punchRows: dayRows.length,
          isToday: day === ownerIstDay(),
        })
        return {
          day,
          off,
          present: kpis.present,
          on_leave: onLeaveIds.size,
          no_punch: counts.no_punch,
          not_in_yet: counts.not_in_yet,
          no_records: counts.no_records,
        }
      })
    }
  }

  let payroll: OwnerStaffDetail["payroll"] = null
  if (can("payroll.access")) {
    const month = ownerIstDay().slice(0, 7)
    const runs = ((await attempt(() => listPayrollRuns())) ?? []).filter((run) => run.year_month === month)
    if (runs.length > 0) {
      const lines = (
        await Promise.all(runs.map((run) => attempt(() => listPayrollRunLines(run.id))))
      ).flatMap((row) => row ?? [])
      const monthStart = `${month}-01`
      const commissionRows =
        can("commission_batta.read") || can("commission_batta.manage")
          ? await loadCommissionEntries(monthStart, ownerIstDay())
          : null
      const monthEntries = (commissionRows ?? []).filter(
        (row) => row.year_month === month || (!row.year_month && row.occurred_on.startsWith(month)),
      )
      const battaEarned = monthEntries
        .filter((row) => row.entry_type === "batta")
        .reduce((sum, row) => sum + asNumber(row.payable_amount), 0)
      const commissionEarned = monthEntries
        .filter((row) => ["sales", "collection", "delivery"].includes(row.entry_type))
        .reduce((sum, row) => sum + asNumber(row.payable_amount), 0)
      const overtimeEarned = monthEntries
        .filter((row) => row.entry_type === "overtime")
        .reduce((sum, row) => sum + asNumber(row.payable_amount), 0)
      const battaOnPayroll = lines.reduce((sum, line) => sum + asNumber(line.batta), 0)
      const statuses = new Set(runs.map((run) => run.status))
      payroll = {
        year_month: month,
        status: statuses.size === 1 ? runs[0].status : "mixed",
        employee_count: runs.reduce((sum, run) => sum + run.employee_count, 0),
        net_total: runs.reduce((sum, run) => sum + run.net_total, 0),
        // Entries are calculated amounts. They are not paid until payroll is disbursed.
        commission_total: commissionRows ? commissionEarned : null,
        overtime_total: commissionRows ? overtimeEarned : null,
        batta_earned: commissionRows ? battaEarned : null,
        batta_on_payroll: battaOnPayroll,
        batta_not_added: Boolean(commissionRows && battaEarned > 0 && battaOnPayroll === 0),
        run_count: runs.length,
      }
    }
  }

  return {
    tab: "staff",
    attendance_visible: attendanceVisible,
    attendance_says_seven_days: days === 1,
    attendance,
    payroll_visible: can("payroll.access"),
    payroll,
  }
}

async function loadRecordsDetail(can: OwnerCan): Promise<OwnerRecordsDetail> {
  const today = ownerIstDay()
  const products = await attempt(() =>
    loadRows<ProductRow>("products", "id, name, is_active, expiry_policy", "name"),
  )
  const active = (products ?? []).filter((row) => row.is_active)
  const pricesVisible = can("products.price.read") || can("products.price.manage")
  const prices = pricesVisible ? await attempt(() => listProductSellingPrices({ includeInactive: false })) : null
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
  const verifications = await attempt(() => listStockVerifications())
  const dashboard = await attempt(() => getOperationsDashboard(null))
  const counted = new Set(
    (verifications?.verifications ?? [])
      .filter((row) => row.business_date === today && row.status === "closed")
      .map((row) => row.godown_id),
  )

  return {
    tab: "records",
    expiry_rules: {
      with_rule: active.filter((row) => Boolean(row.expiry_policy?.trim())).length,
      total: active.length,
    },
    prices_visible: pricesVisible,
    prices: pricesVisible
      ? { with_price: [...priced].filter((id) => active.some((row) => row.id === id)).length, total: active.length }
      : null,
    counts_visible: true,
    counts: {
      counted: counted.size,
      godowns: dashboard?.authorized_branches.length ?? 0,
    },
  }
}

/** One tab of owner detail, assembled from the same live reads as the first screen. */
export async function loadOwnerOverviewDetailFallback(
  tab: OwnerTabId,
  from: string,
  to: string,
  can: OwnerCan,
): Promise<OwnerDetail> {
  if (tab === "godown") return loadGodownDetail(from, to, can)
  if (tab === "staff") return loadStaffDetail(from, to, can)
  if (tab === "records") return loadRecordsDetail(can)
  return loadMoneyDetail(from, to, can)
}

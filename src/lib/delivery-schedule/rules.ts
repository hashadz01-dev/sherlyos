/**
 * Pure rules for delivery planning: dates, the "send day" for a run sheet, labels and grouping.
 * No network and no React, so every rule here is unit tested.
 *
 * Dates travel as plain `YYYY-MM-DD` strings. They are never converted through `Date` in the
 * browser's time zone, because the server decides "today" in Asia/Kolkata and a shifted date
 * would schedule a delivery on the wrong day.
 */
import type { StatusTone } from "@/components/shared/StatusBadge"

/** Time zone the server uses for "today" (matches app_private.india_today). */
export const BUSINESS_TIME_ZONE = "Asia/Kolkata"

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

/** Splits an ISO day into numbers; returns null for anything that is not a real calendar day. */
function parseParts(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  // UTC arithmetic keeps day maths independent of the browser time zone and daylight saving.
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day, probe }
}

/** True when the value is a real `YYYY-MM-DD` calendar day. */
export function isIsoDay(value: string | null | undefined): value is string {
  return typeof value === "string" && parseParts(value) !== null
}

/** Adds (or subtracts) whole days to an ISO day. */
export function addDays(iso: string, days: number): string {
  const parts = parseParts(iso)
  if (!parts) throw new Error(`Invalid date: ${iso}`)
  const moved = new Date(parts.probe.getTime() + days * 86_400_000)
  const month = String(moved.getUTCMonth() + 1).padStart(2, "0")
  const day = String(moved.getUTCDate()).padStart(2, "0")
  return `${moved.getUTCFullYear()}-${month}-${day}`
}

/** Day of week, 0 = Sunday … 6 = Saturday. */
export function weekdayIndex(iso: string): number {
  const parts = parseParts(iso)
  if (!parts) throw new Error(`Invalid date: ${iso}`)
  return parts.probe.getUTCDay()
}

/** No route runs on Sunday, so a Sunday can neither be a delivery day nor a send day. */
export function isSunday(iso: string): boolean {
  return weekdayIndex(iso) === 0
}

/** Today in the business time zone, as an ISO day. */
export function businessToday(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD, which is exactly the shape we pass around.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

/** Earliest day a delivery can be scheduled: tomorrow, so the run sheet can go the day before. */
export function earliestDeliveryDay(now: Date = new Date()): string {
  return addDays(businessToday(now), 1)
}

/**
 * The day the run sheet goes to the Store Keeper: the working day before delivery.
 * A Monday delivery is therefore sent on Saturday, because Sunday is not worked.
 */
export function sendDayFor(deliveryDay: string): string {
  const previous = addDays(deliveryDay, -1)
  return isSunday(previous) ? addDays(previous, -1) : previous
}

/** "Mon 8 Dec 2026". Returns an em dash for empty input and the raw text for bad input. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—"
  const parts = parseParts(iso)
  if (!parts) return iso
  return `${WEEKDAYS[parts.probe.getUTCDay()]} ${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`
}

/** Why a chosen delivery date is not allowed, or null when it is fine. */
export function deliveryDayProblem(
  iso: string | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!iso) return "Choose a delivery date."
  if (!isIsoDay(iso)) return "Enter a valid delivery date."
  if (iso < earliestDeliveryDay(now)) return "Delivery must be tomorrow or later."
  if (isSunday(iso)) return "No deliveries run on Sunday."
  return null
}

/** Run sheet lifecycle as stored on `delivery_runs.status`. */
export type DeliveryRunStatus = "draft" | "sent" | "acknowledged" | "cancelled"

/** Label shown to staff; the stored word "draft" reads better as "Not sent yet". */
export function runStatusLabel(status: DeliveryRunStatus): string {
  switch (status) {
    case "draft":
      return "Not sent yet"
    case "sent":
      // Sent sheets wait for the Store Keeper to accept them.
      return "To be acknowledged"
    case "acknowledged":
      return "Accepted"
    case "cancelled":
      return "Cancelled"
  }
}

export function runStatusTone(status: DeliveryRunStatus): StatusTone {
  switch (status) {
    case "draft":
      return "neutral"
    case "sent":
      return "warning"
    case "acknowledged":
      return "success"
    case "cancelled":
      return "danger"
  }
}

/** Stock hold result for one delivery note on an accepted run sheet. */
export type AllocationStatus = "pending" | "allocated" | "blocked"

export function allocationLabel(status: AllocationStatus): string {
  switch (status) {
    case "pending":
      return "Waiting"
    case "allocated":
      return "Stock held"
    case "blocked":
      return "Needs attention"
  }
}

export function allocationTone(status: AllocationStatus): StatusTone {
  switch (status) {
    case "pending":
      return "neutral"
    case "allocated":
      return "success"
    case "blocked":
      return "danger"
  }
}

/** Store Keeper packs from the accepted run sheet; the button names the next packing step. */
export function packingActionLabel(status: string | null | undefined) {
  switch (status) {
    case "allocated":
      return "Start packing"
    case "picking":
      return "Continue packing"
    case "picked":
      return "Finish packing"
    case "ready_for_dispatch":
      return "Open packing"
    default:
      return "Open packing"
  }
}

/** One row the Office Manager works from. Mirrors list_delivery_schedule. */
export type ScheduleRowLike = {
  delivery_date: string | null
  delivery_person_id: string | null
}

/** A group of scheduled rows sharing one delivery day. */
export type ScheduleDayGroup<T extends ScheduleRowLike> = {
  date: string
  rows: T[]
}

/** One delivery person's bucket within a day. */
export type SchedulePersonBucket<T extends ScheduleRowLike> = {
  personId: string | null
  personName: string
  rows: T[]
}

/** Split a day's notes into the four (or fewer) delivery-person buckets. */
export function groupByDeliveryPerson<
  T extends ScheduleRowLike & {
    delivery_person_name?: string | null
  },
>(rows: readonly T[]): SchedulePersonBucket<T>[] {
  const byPerson = new Map<string, SchedulePersonBucket<T>>()
  for (const row of rows) {
    const key = row.delivery_person_id ?? ""
    const existing = byPerson.get(key)
    if (existing) existing.rows.push(row)
    else {
      byPerson.set(key, {
        personId: row.delivery_person_id,
        personName: row.delivery_person_name?.trim() || "Unassigned",
        rows: [row],
      })
    }
  }
  return [...byPerson.values()].sort((left, right) =>
    left.personName.localeCompare(right.personName),
  )
}

/** Notes still waiting for a date. */
export function unscheduledRows<T extends ScheduleRowLike>(rows: readonly T[]): T[] {
  return rows.filter((row) => !row.delivery_date)
}

/** Scheduled notes grouped by delivery day, earliest day first. */
export function groupByDeliveryDay<T extends ScheduleRowLike>(
  rows: readonly T[],
): ScheduleDayGroup<T>[] {
  const byDay = new Map<string, T[]>()
  for (const row of rows) {
    if (!row.delivery_date) continue
    const bucket = byDay.get(row.delivery_date)
    if (bucket) bucket.push(row)
    else byDay.set(row.delivery_date, [row])
  }
  return [...byDay.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([date, grouped]) => ({ date, rows: grouped }))
}

/**
 * How many scheduled notes of a day are not on any run sheet yet. The Office Manager builds run
 * sheets for the day while this is above zero.
 */
export function notesWaitingForRunSheet<T extends ScheduleRowLike & { run_id: string | null }>(
  rows: readonly T[],
): number {
  return rows.filter((row) => row.delivery_date && !row.run_id).length
}

/**
 * Weekday columns for the route-day beaker board (Mon→Sun). Sunday stays visible but closed —
 * no route runs that day.
 */
export const BEAKER_WEEKDAYS = [
  { key: "monday", index: 1, short: "Mon", label: "Monday", closed: false },
  { key: "tuesday", index: 2, short: "Tue", label: "Tuesday", closed: false },
  { key: "wednesday", index: 3, short: "Wed", label: "Wednesday", closed: false },
  { key: "thursday", index: 4, short: "Thu", label: "Thursday", closed: false },
  { key: "friday", index: 5, short: "Fri", label: "Friday", closed: false },
  { key: "saturday", index: 6, short: "Sat", label: "Saturday", closed: false },
  { key: "sunday", index: 0, short: "Sun", label: "Sunday", closed: true },
] as const

export type BeakerWeekdayKey = (typeof BEAKER_WEEKDAYS)[number]["key"]

/** One Mon–Sun column on the Delivery plan beaker board. */
export type BeakerDayColumn<T extends ScheduleRowLike> = {
  key: BeakerWeekdayKey
  label: string
  shortLabel: string
  /** Next occurrence of this weekday on or after the earliest delivery day. */
  date: string
  /** Sunday columns never accept deliveries. */
  closed: boolean
  rows: T[]
}

/** First calendar day on or after `from` whose weekday index matches `targetIndex`. */
export function nextWeekdayOnOrAfter(from: string, targetIndex: number): string {
  let cursor = from
  for (let step = 0; step < 7; step += 1) {
    if (weekdayIndex(cursor) === targetIndex) return cursor
    cursor = addDays(cursor, 1)
  }
  throw new Error(`No weekday ${targetIndex} within a week of ${from}`)
}

/**
 * Builds the Mon–Sun beaker week for planning: each column is the next occurrence of that
 * weekday from the earliest bookable delivery day, filled with notes scheduled on that date.
 */
export function planningBeakerWeek<T extends ScheduleRowLike>(
  rows: readonly T[],
  now: Date = new Date(),
): BeakerDayColumn<T>[] {
  const from = earliestDeliveryDay(now)
  const byDate = new Map<string, T[]>()
  for (const row of rows) {
    if (!row.delivery_date) continue
    const bucket = byDate.get(row.delivery_date)
    if (bucket) bucket.push(row)
    else byDate.set(row.delivery_date, [row])
  }

  return BEAKER_WEEKDAYS.map((day) => {
    const date = nextWeekdayOnOrAfter(from, day.index)
    return {
      key: day.key,
      label: day.label,
      shortLabel: day.short,
      date,
      closed: day.closed,
      rows: day.closed ? [] : (byDate.get(date) ?? []),
    }
  })
}

/** Soft fill for the beaker glass (0–1). Scales against the busiest peer, with a small floor. */
export function beakerFillRatio(orderCount: number, peakCount: number): number {
  if (orderCount <= 0) return 0
  const scale = Math.max(peakCount, 4)
  return Math.min(1, orderCount / scale)
}

/** Route row needed to lay out beakers like the Routes master (by route list + weekday). */
export type BeakerRouteSource = {
  id: string
  name: string
  weekday: string | null
  sort_order: number
  is_active: boolean
  route_list?: string | null
  /** Shops on the master route (visit order), for the beaker body. */
  shops: Array<{ id: string; name: string; visitSequence: number }>
}

/** Verified order still waiting for a delivery note — fills beakers before Create & send. */
export type BeakerPendingOrder = {
  id: string
  order_number: string
  shop_id: string
  shop_name?: string | null
  route_id?: string | null
  route_name?: string | null
  route_weekday?: string | null
  salesperson_name?: string | null
  verified_at?: string | null
}

/** One route glass under a salesperson (route list) weekday column. */
export type RouteBeakerCell<T extends ScheduleRowLike> = {
  routeId: string
  routeName: string
  routeList: string | null
  weekdayKey: BeakerWeekdayKey | "unconfirmed"
  label: string
  shortLabel: string
  /** Next delivery date for this weekday, or null when the route has no weekday. */
  date: string | null
  closed: boolean
  shopCount: number
  shops: Array<{ id: string; name: string; visitSequence: number }>
  /** Scheduled delivery notes already on this route day. */
  rows: T[]
  /** Verified orders for shops on this route that still need Create & send. */
  pendingOrders: BeakerPendingOrder[]
  deliveryPersonId: string | null
  deliveryPersonName: string | null
}

export type RouteBeakerListGroup<T extends ScheduleRowLike> = {
  routeList: string | null
  label: string
  deliveryPersonName: string | null
  routeCount: number
  shopCount: number
  orderCount: number
  /** Mon–Sat columns that have at least one route (Sunday omitted — closed for deliveries). */
  days: Array<{
    weekdayKey: BeakerWeekdayKey | "unconfirmed"
    label: string
    shortLabel: string
    date: string | null
    closed: boolean
    beakers: RouteBeakerCell<T>[]
  }>
}

type ScheduleRouteRow = ScheduleRowLike & {
  delivery_route_id?: string | null
  delivery_date?: string | null
}

/** Notes + pending verified orders shown on a beaker glass. */
export function beakerOrderCount(beaker: {
  rows: readonly unknown[]
  pendingOrders?: readonly unknown[]
}) {
  return beaker.rows.length + (beaker.pendingOrders?.length ?? 0)
}

const WEEKDAY_KEY_TO_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
}

/**
 * Resolve which sales route a pending verified order belongs on.
 * Prefer the server route_id; otherwise a single shop membership on an active weekday route.
 */
export function resolvePendingOrderRouteId(
  order: BeakerPendingOrder,
  routes: readonly BeakerRouteSource[],
): string | null {
  if (order.route_id) {
    const known = routes.find((route) => route.id === order.route_id && route.is_active)
    if (known) return known.id
  }
  const onShop = routes.filter(
    (route) =>
      route.is_active &&
      Boolean(route.weekday) &&
      route.shops.some((shop) => shop.id === order.shop_id),
  )
  if (onShop.length === 1) return onShop[0].id
  return null
}

/**
 * Routes-master layout for Delivery plan: one board per route list (Tom, Liji, …), weekday
 * columns, and a beaker per geographic route filled with scheduled notes and verified orders
 * still waiting for Create & send.
 */
export function planningRouteBeakerBoard<T extends ScheduleRouteRow>(args: {
  routes: BeakerRouteSource[]
  rows: readonly T[]
  /** Verified orders without a DN — bucketed onto route glasses by shop/route. */
  pendingOrders?: readonly BeakerPendingOrder[]
  /** Optional display name per route list. The delivery plan leaves this empty and uses the route-day driver. */
  peopleByList?: Record<string, string | null | undefined>
  /** Optional profile id per route list. The delivery plan leaves this empty. */
  personIdsByList?: Record<string, string | null | undefined>
  /** Preferred display order for known route lists. */
  listOrder?: readonly string[]
  now?: Date
}): RouteBeakerListGroup<T>[] {
  const now = args.now ?? new Date()
  const from = earliestDeliveryDay(now)
  const listOrder = args.listOrder ?? []
  const peopleByList = args.peopleByList ?? {}
  const personIdsByList = args.personIdsByList ?? {}
  const active = args.routes.filter((route) => route.is_active)

  const notesByRouteDate = new Map<string, T[]>()
  for (const row of args.rows) {
    if (!row.delivery_date || !row.delivery_route_id) continue
    const key = `${row.delivery_route_id}:${row.delivery_date}`
    const bucket = notesByRouteDate.get(key)
    if (bucket) bucket.push(row)
    else notesByRouteDate.set(key, [row])
  }

  // Pending verified orders → route id, then onto that route's next weekday beaker.
  const pendingByRoute = new Map<string, BeakerPendingOrder[]>()
  for (const order of args.pendingOrders ?? []) {
    const routeId = resolvePendingOrderRouteId(order, active)
    if (!routeId) continue
    const bucket = pendingByRoute.get(routeId)
    if (bucket) bucket.push(order)
    else pendingByRoute.set(routeId, [order])
  }

  const byList = new Map<string | null, BeakerRouteSource[]>()
  for (const route of active) {
    const list = route.route_list?.trim() || null
    const bucket = byList.get(list) ?? []
    bucket.push(route)
    byList.set(list, bucket)
  }

  const named = [...byList.keys()].filter((name): name is string => name !== null)
  named.sort((left, right) => {
    const leftRank = listOrder.indexOf(left)
    const rightRank = listOrder.indexOf(right)
    const a = leftRank === -1 ? listOrder.length : leftRank
    const b = rightRank === -1 ? listOrder.length : rightRank
    return a - b || left.localeCompare(right)
  })
  const orderedLists: Array<string | null> = byList.has(null) ? [...named, null] : named

  // Open weekdays only (Mon–Sat); Sunday never gets a delivery beaker.
  const openDays = BEAKER_WEEKDAYS.filter((day) => !day.closed)

  return orderedLists.map((listName) => {
    const listRoutes = (byList.get(listName) ?? [])
      .slice()
      .sort((left, right) => left.sort_order - right.sort_order)
    const personName = listName ? (peopleByList[listName] ?? null) : null
    const personId = listName ? (personIdsByList[listName] ?? null) : null

    // Annotate so the unconfirmed column can join Mon–Sat without literal narrowing.
    const dayColumns: RouteBeakerListGroup<T>["days"] = openDays
      .map((day) => {
        const date = nextWeekdayOnOrAfter(from, day.index)
        const dayRoutes = listRoutes.filter((route) => route.weekday === day.key)
        const beakers = dayRoutes.map((route) => {
          const rows = notesByRouteDate.get(`${route.id}:${date}`) ?? []
          const pendingOrders = pendingByRoute.get(route.id) ?? []
          return {
            routeId: route.id,
            routeName: route.name,
            routeList: listName,
            weekdayKey: day.key,
            label: day.label,
            shortLabel: day.short,
            date,
            closed: false,
            shopCount: route.shops.length,
            shops: route.shops,
            rows,
            pendingOrders,
            deliveryPersonId: personId,
            deliveryPersonName: personName,
          } satisfies RouteBeakerCell<T>
        })
        return {
          weekdayKey: day.key as BeakerWeekdayKey,
          label: day.label,
          shortLabel: day.short,
          date,
          closed: false,
          beakers,
        }
      })
      .filter((column) => column.beakers.length > 0)

    const unconfirmedRoutes = listRoutes.filter((route) => !route.weekday)
    if (unconfirmedRoutes.length > 0) {
      dayColumns.push({
        weekdayKey: "unconfirmed",
        label: "Unconfirmed",
        shortLabel: "—",
        date: null,
        closed: true,
        beakers: unconfirmedRoutes.map((route) => ({
          routeId: route.id,
          routeName: route.name,
          routeList: listName,
          weekdayKey: "unconfirmed",
          label: "Unconfirmed",
          shortLabel: "—",
          date: null,
          closed: true,
          shopCount: route.shops.length,
          shops: route.shops,
          rows: [],
          // Still surface pending orders on unconfirmed routes so OM sees the gap.
          pendingOrders: pendingByRoute.get(route.id) ?? [],
          deliveryPersonId: personId,
          deliveryPersonName: personName,
        })),
      })
    }

    const allBeakers = dayColumns.flatMap((column) => column.beakers)
    return {
      routeList: listName,
      label: listName ?? "No route list",
      deliveryPersonName: personName,
      routeCount: listRoutes.length,
      shopCount: listRoutes.reduce((sum, route) => sum + route.shops.length, 0),
      orderCount: allBeakers.reduce((sum, beaker) => sum + beakerOrderCount(beaker), 0),
      days: dayColumns,
    }
  })
}

/** Map a lowercase weekday name to the calendar index used by nextWeekdayOnOrAfter. */
export function weekdayKeyIndex(weekday: string | null | undefined): number | null {
  if (!weekday) return null
  const index = WEEKDAY_KEY_TO_INDEX[weekday.trim().toLowerCase()]
  return index == null ? null : index
}

/**
 * One real Mon→Sun calendar week containing `anchor` (ISO day).
 * Fixes the old beaker board that mixed next-weekday dates out of order.
 */
export function calendarWeekContaining(anchor: string): string[] {
  const index = weekdayIndex(anchor)
  // Monday = start. Sunday (0) rolls back 6 days to the week's Monday.
  const mondayOffset = index === 0 ? -6 : 1 - index
  const monday = addDays(anchor, mondayOffset)
  return Array.from({ length: 7 }, (_, step) => addDays(monday, step))
}

/** Local send cutoff hour (Asia/Kolkata wall clock) the day before delivery. */
export const GODOWN_SEND_CUTOFF_HOUR = 18

/** ISO datetime string for the send-to-godown deadline of a delivery day. */
export function godownSendCutoffAt(deliveryDay: string): string {
  const sendDay = sendDayFor(deliveryDay)
  const hour = String(GODOWN_SEND_CUTOFF_HOUR).padStart(2, "0")
  return `${sendDay}T${hour}:00:00+05:30`
}

export type CutoffUrgency = "ok" | "soon" | "overdue"

/** How urgent the send cutoff is relative to `now`. */
export function cutoffUrgency(
  deliveryDay: string,
  now: Date = new Date(),
): { sendDay: string; cutoffAt: string; urgency: CutoffUrgency; label: string } {
  const sendDay = sendDayFor(deliveryDay)
  const cutoffAt = godownSendCutoffAt(deliveryDay)
  const cutoffMs = Date.parse(cutoffAt)
  const remainingMs = cutoffMs - now.getTime()
  const hour = GODOWN_SEND_CUTOFF_HOUR
  const label = `Send notes to godown by ${formatDay(sendDay)}, ${hour > 12 ? hour - 12 : hour}:00 ${
    hour >= 12 ? "PM" : "AM"
  }`
  if (!Number.isFinite(cutoffMs) || remainingMs < 0) {
    return { sendDay, cutoffAt, urgency: "overdue", label }
  }
  // Amber inside the last 4 hours before cutoff.
  if (remainingMs <= 4 * 60 * 60 * 1000) {
    return { sendDay, cutoffAt, urgency: "soon", label }
  }
  return { sendDay, cutoffAt, urgency: "ok", label }
}

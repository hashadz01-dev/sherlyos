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
 * The day the run sheet goes to the Godown Manager: the working day before delivery.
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
      return "With Godown Manager"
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

/**
 * ALM Dash helpers — KPI counts and punch-in graph series for one employee month.
 * Figures come from classified staff-calendar days, not sample values.
 */

import type { StaffDayView } from "@/lib/attendance/staff-calendar"
import { countPresentDays } from "@/lib/attendance/staff-calendar"

const IST_TIME_ZONE = "Asia/Kolkata"

export type AlmDashKpis = {
  present: number
  halfLop: number
  lop: number
  leave: number
  pendingLeaveDays: number
}

export type AlmDashPunchPoint = {
  dateKey: string
  label: string
  /** Minutes after IST midnight, or null when that day has no punch-in. */
  punchInMinutes: number | null
  punchInLabel: string | null
}

export type AlmDashStatusPoint = {
  name: string
  days: number
  fill: string
}

/**
 * Count attendance and leave days already classified for the visible month.
 * Future days stay out of LOP so the dashboard does not invent absences.
 */
export function buildAlmDashKpis(days: readonly StaffDayView[]): AlmDashKpis {
  return {
    present: countPresentDays(days),
    halfLop: days.filter((day) => day.kind === "half_lop").length,
    lop: days.filter((day) => day.kind === "lop").length,
    leave: days.filter((day) => day.kind === "leave").length,
    pendingLeaveDays: days.filter((day) => day.kind === "leave_pending").length,
  }
}

/** Convert a punch timestamp to minutes after IST midnight for the graph axis. */
export function istPunchInMinutes(iso: string | null | undefined): number | null {
  if (!iso) return null
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso))
  const hour = Number(parts.find((part) => part.type === "hour")?.value)
  const minute = Number(parts.find((part) => part.type === "minute")?.value)
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null
  return hour * 60 + minute
}

const DAY_MINUTES = 24 * 60

/**
 * Clock label for a punch-in graph tick, e.g. 8:32 AM.
 * Recharts nice ticks can land past midnight (25:00). Wrap those onto the
 * same IST day so 1:00 AM is not shown as 1:00 PM.
 */
export function formatPunchInAxis(minutes: number): string {
  const wrapped = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  const hour24 = Math.floor(wrapped / 60)
  const minute = wrapped % 60
  const suffix = hour24 >= 12 ? "PM" : "AM"
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`
}

/** Compact hour tick so the punch-in axis stays on one line, e.g. 8 AM. */
export function formatPunchInTick(minutes: number): string {
  const label = formatPunchInAxis(minutes)
  return label.replace(":00 ", " ")
}

/**
 * Hour ticks for the punch-in graph, kept inside one IST day.
 * Auto nice-ticks were stretching past midnight and flattening morning punches.
 */
export function punchInAxisScale(series: readonly AlmDashPunchPoint[]): {
  domain: [number, number]
  ticks: number[]
} {
  const values = series
    .map((point) => point.punchInMinutes)
    .filter((value): value is number => value != null)
  const min = values.length ? Math.min(...values) : 8 * 60
  const max = values.length ? Math.max(...values) : 10 * 60
  const start = Math.max(0, Math.floor((min - 30) / 60) * 60)
  let end = Math.min(DAY_MINUTES - 60, Math.ceil((max + 30) / 60) * 60)
  if (end <= start) end = Math.min(DAY_MINUTES - 60, start + 120)
  const step = end - start > 8 * 60 ? 120 : 60
  const ticks: number[] = []
  for (let tick = start; tick <= end; tick += step) ticks.push(tick)
  if (ticks[ticks.length - 1] !== end) ticks.push(end)
  return { domain: [start, end], ticks }
}

/**
 * One point per calendar day that belongs to the selected month.
 * Missing punches stay null so the line gaps instead of dropping to midnight.
 */
export function buildPunchInSeries(
  days: readonly StaffDayView[],
  punches: ReadonlyMap<string, { first_punch_at: string }>,
): AlmDashPunchPoint[] {
  return days
    .filter((day) => day.kind !== "future")
    .map((day) => {
      const punch = punches.get(day.dateKey)
      const minutes = istPunchInMinutes(punch?.first_punch_at)
      return {
        dateKey: day.dateKey,
        label: day.dateKey.slice(8),
        punchInMinutes: minutes,
        punchInLabel: minutes == null ? null : formatPunchInAxis(minutes),
      }
    })
}

/** Month totals for the attendance mix bar chart. Zero counts stay visible. */
export function buildStatusMix(kpis: AlmDashKpis): AlmDashStatusPoint[] {
  return [
    { name: "Present", days: kpis.present, fill: "#059669" },
    { name: "½ LOP", days: kpis.halfLop, fill: "#d97706" },
    { name: "LOP", days: kpis.lop, fill: "#e11d48" },
    { name: "Leave", days: kpis.leave, fill: "#0284c7" },
  ]
}

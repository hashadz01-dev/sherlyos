/**
 * ALM punch attendance rules: permission names, deep-sync limit, and IST date and time
 * formatting. The device, the server, and the site all run on IST, so every date and time
 * shown on these screens is converted to IST rather than the browser's zone.
 */

export const ATTENDANCE_READ = "attendance.read"
export const ATTENDANCE_MANAGE = "attendance.manage"

/** Deep sync window. Matches DEEP_SYNC_MAX_DAYS in the attendance-sync function. */
export const DEEP_SYNC_DAYS = 60

/**
 * Earliest punch date retained in SherlysOS (IST calendar day).
 * The attendance-sync Edge Function clamps pull windows and drops older rows.
 */
export const ATTENDANCE_DATA_FROM_IST = "2026-12-01"

export const IST_TIME_ZONE = "Asia/Kolkata"

/**
 * Today's date in IST as yyyy-mm-dd, the value a date input and the work_date column use.
 * @param date - Instant to convert (defaults to now)
 * @returns Date key in IST
 */
export function istDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

/**
 * Shows an instant as a time in IST, e.g. "09:14 am". Empty values show a dash.
 * @param iso - Timestamp from the database (timestamptz), or null
 * @returns Formatted time
 */
export function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso))
}

/**
 * Shows an instant as a date and time in IST, e.g. "4 Dec 2026, 05:22 pm".
 * @param iso - Timestamp from the database (timestamptz), or null
 * @returns Formatted date and time
 */
export function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never"
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso))
}

/**
 * Labels a day from the punch count. One punch means the out punch is still missing,
 * so the register flags it rather than showing a finished day.
 * @param punchCount - Punches recorded for the employee on the day
 * @returns Short status label and whether it needs attention
 */
export function dayStatus(punchCount: number): { label: string; needsAttention: boolean } {
  if (punchCount <= 0) return { label: "No punch", needsAttention: true }
  if (punchCount === 1) return { label: "Missing out punch", needsAttention: true }
  return { label: "Complete", needsAttention: false }
}
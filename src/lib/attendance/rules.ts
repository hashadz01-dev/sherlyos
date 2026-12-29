/**
 * ALM punch attendance rules: permission names, deep-sync limit, and IST date and time
 * formatting. The device, the server, and the site all run on IST, so every date and time
 * shown on these screens is converted to IST rather than the browser's zone.
 */

export const ATTENDANCE_READ = "attendance.read"
export const ATTENDANCE_MANAGE = "attendance.manage"
export const ATTENDANCE_VERIFY = "attendance.verify"

/**
 * Synthetic serial for daily-register punch corrections.
 * It is stored on attendance_devices so correction punches have a home, and it is
 * not a physical punch-in device.
 */
export const MANUAL_CORRECTION_SERIAL = "MANUAL"

/**
 * Synthetic serial for Driver and Helper selfie attendance.
 * It is stored on attendance_devices so those marks count as punches, and it is
 * not a physical punch-in device.
 */
export const DELIVERY_ATTENDANCE_SERIAL = "DELIVERY-ATTENDANCE"

/**
 * Physical Office and Godown devices only. MANUAL stays in the ledger for
 * corrections and is left out of punch-in device tabs and filters.
 * @param serialNumber - attendance_devices.serial_number
 */
export function isPunchInDevice(serialNumber: string): boolean {
  return (
    serialNumber !== MANUAL_CORRECTION_SERIAL &&
    serialNumber !== DELIVERY_ATTENDANCE_SERIAL
  )
}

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
 * How early before shift end a punch may count as Out / Complete.
 * LOP / half-day cutoffs can reuse or replace this later.
 */
export const VALID_OUT_BEFORE_SHIFT_END_MINUTES = 60

/** Fallback when an employee has no current shift row (company day: 8:30–5:30). */
export const DEFAULT_SHIFT_START = "08:30"
export const DEFAULT_SHIFT_END = "17:30"

export type DayStatusInput = {
  punchCount: number
  /** ISO timestamptz of the day's last device punch (candidate Out). */
  lastPunchAt?: string | null
  /** ISO timestamptz of the day's first punch. Used when an early Out is allowed. */
  firstPunchAt?: string | null
  /** Driver and Helper delivery Out can close the day before the office window. */
  allowEarlyOut?: boolean
  /** IST work_date key (yyyy-mm-dd). */
  workDate: string
  /** HH:MM or HH:MM:SS — used to detect overnight shifts. */
  shiftStart?: string | null
  /** HH:MM or HH:MM:SS — Out is valid from (end − VALID_OUT_BEFORE_SHIFT_END_MINUTES). */
  shiftEnd?: string | null
  /** Clock used to decide Waiting vs Missing after shift end (defaults to now). */
  now?: Date
}

export type DayStatusResult = {
  label: string
  needsAttention: boolean
  /** True when lastPunchAt falls in the configured out window. */
  hasValidOut: boolean
}

/**
 * Parse HH:MM[:SS] to minutes from midnight, or null when invalid.
 */
function clockToMinutes(value: string | null | undefined): number | null {
  if (!value) return null
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

/** Normalize DB/time-input values to HH:MM for IST wall-clock ISO. */
function clockToHhMm(value: string | null | undefined, fallback: string): string {
  const minutes = clockToMinutes(value) ?? clockToMinutes(fallback)
  if (minutes == null) return fallback.slice(0, 5)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

/**
 * Build a UTC ms instant for an IST calendar day + wall-clock time.
 * Asia/Kolkata has no DST, so a fixed +05:30 offset is correct.
 */
export function istWallClockToUtcMs(dateKey: string, timeHHmm: string): number {
  const hhmm = clockToHhMm(timeHHmm, "00:00")
  return Date.parse(`${dateKey}T${hhmm}:00+05:30`)
}

/**
 * Shift start instant for a work day.
 */
export function shiftStartUtcMs(
  workDate: string,
  shiftStart?: string | null,
): number {
  return istWallClockToUtcMs(workDate, clockToHhMm(shiftStart, DEFAULT_SHIFT_START))
}

/**
 * Shift end instant for a work day (next IST day when the shift is overnight).
 */
export function shiftEndUtcMs(
  workDate: string,
  shiftStart?: string | null,
  shiftEnd?: string | null,
): number {
  const startMin = clockToMinutes(shiftStart) ?? clockToMinutes(DEFAULT_SHIFT_START) ?? 9 * 60
  const endMin = clockToMinutes(shiftEnd) ?? clockToMinutes(DEFAULT_SHIFT_END) ?? 17 * 60
  const overnight = endMin < startMin
  const endDate = overnight ? nextIstDateKey(workDate) : workDate
  return istWallClockToUtcMs(endDate, clockToHhMm(shiftEnd, DEFAULT_SHIFT_END))
}

/** Next IST calendar day after dateKey (yyyy-mm-dd). */
function nextIstDateKey(dateKey: string): string {
  // Noon UTC avoids DST edge cases; IST date of that instant + 1 day via formatter.
  const base = Date.parse(`${dateKey}T12:00:00+05:30`)
  const next = new Date(base + 24 * 60 * 60 * 1000)
  return istDateKey(next)
}

/**
 * A candidate Out counts only when punch_count ≥ 2 and last punch is at/after
 * (shift end − VALID_OUT_BEFORE_SHIFT_END_MINUTES). Early/repeated punch-ins do not Complete.
 */
export function isValidShiftOutPunch(input: {
  punchCount: number
  lastPunchAt?: string | null
  firstPunchAt?: string | null
  allowEarlyOut?: boolean
  workDate: string
  shiftStart?: string | null
  shiftEnd?: string | null
}): boolean {
  if (input.punchCount < 2 || !input.lastPunchAt) return false
  // Delivery crew finish routes at different hours, so a later Out selfie counts.
  if (input.allowEarlyOut) {
    if (!input.firstPunchAt) return true
    const firstMs = Date.parse(input.firstPunchAt)
    const lastMs = Date.parse(input.lastPunchAt)
    if (Number.isNaN(firstMs) || Number.isNaN(lastMs)) return false
    return lastMs > firstMs
  }
  const endMs = shiftEndUtcMs(input.workDate, input.shiftStart, input.shiftEnd)
  const windowStartMs = endMs - VALID_OUT_BEFORE_SHIFT_END_MINUTES * 60 * 1000
  const lastMs = Date.parse(input.lastPunchAt)
  if (Number.isNaN(lastMs)) return false
  return lastMs >= windowStartMs
}

/**
 * Labels a day using punches + shift end window.
 * - Pending punch-in: no punches
 * - Waiting for punch-out: in recorded, no valid out yet, shift not ended
 * - Missing out punch: shift ended without a valid out (LOP rules can refine later)
 * - Complete: last punch in the out window
 */
export function dayStatus(input: DayStatusInput): DayStatusResult {
  if (input.punchCount <= 0) {
    return { label: "Pending punch-in", needsAttention: true, hasValidOut: false }
  }

  const hasValidOut = isValidShiftOutPunch(input)
  if (hasValidOut) {
    return { label: "Complete", needsAttention: false, hasValidOut: true }
  }

  const endMs = shiftEndUtcMs(input.workDate, input.shiftStart, input.shiftEnd)
  const nowMs = (input.now ?? new Date()).getTime()
  if (nowMs >= endMs) {
    return { label: "Missing out punch", needsAttention: true, hasValidOut: false }
  }

  // Mid-shift (or early double punch-in): still on site — not Complete, not Missing yet.
  return { label: "Waiting for punch-out", needsAttention: false, hasValidOut: false }
}

/**
 * Out time to show on the register: only a punch that clears the shift-end window.
 */
export function dayOutPunchAt(input: DayStatusInput): string | null {
  if (!isValidShiftOutPunch(input)) return null
  return input.lastPunchAt ?? null
}
/**
 * Shared month-grid helpers for Holiday calendar and Staff calendar.
 * Grids start on Sunday to match the paper / Nucleus-style ALM calendars.
 */

export const WEEKDAY_HEADERS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const

export type CalendarCell = {
  /** yyyy-mm-dd when this cell is in the month; null for leading/trailing padding. */
  dateKey: string | null
  dayOfMonth: number | null
}

/** Zero-pad a calendar component. */
function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** Build yyyy-mm-dd from calendar parts (month is 1–12). */
export function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/** Parse yyyy-mm-dd into year / month (1–12) / day. */
export function parseDateKey(dateKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateKey.split("-").map(Number)
  return { year, month, day }
}

/** Number of days in a Gregorian month (month is 1–12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * Sunday-start month grid (6×7 cells). Empty corners use null dateKey.
 * @param year - Full year
 * @param month - 1–12
 */
export function buildMonthGrid(year: number, month: number): CalendarCell[] {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const totalDays = daysInMonth(year, month)
  const cells: CalendarCell[] = []

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push({ dateKey: null, dayOfMonth: null })
  }
  for (let day = 1; day <= totalDays; day += 1) {
    cells.push({ dateKey: toDateKey(year, month, day), dayOfMonth: day })
  }
  while (cells.length % 7 !== 0) {
    cells.push({ dateKey: null, dayOfMonth: null })
  }
  return cells
}

/** Long month label, e.g. "December 2026". */
export function formatMonthHeading(year: number, month: number): string {
  const date = new Date(Date.UTC(year, month - 1, 1, 6, 30, 0))
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    month: "long",
    year: "numeric",
  }).format(date)
}

/** Shift a month by delta (−1 / +1), returning year + month (1–12). */
export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

/** Friendly single-day label, e.g. "Wednesday, 8 July 2026". */
export function formatLongDayLabel(dateKey: string): string {
  const { year, month, day } = parseDateKey(dateKey)
  const date = new Date(Date.UTC(year, month - 1, day, 6, 30, 0))
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date)
}

/** Range label for holiday list rows. */
export function formatHolidayDateRange(startsOn: string, endsOn: string): string {
  if (startsOn === endsOn) return formatLongDayLabel(startsOn)
  return `${formatLongDayLabel(startsOn)} – ${formatLongDayLabel(endsOn)}`
}

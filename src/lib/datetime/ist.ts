/**
 * India Standard Time (Asia/Kolkata, UTC+05:30) display helpers.
 * These only change how instants are shown. Date filter windows and RPC
 * payloads stay on UTC day boundaries (see lib/reports/format.ts).
 */

/** IANA zone for IST. India has no DST, so Intl output is stable year-round. */
export const IST_TIME_ZONE = "Asia/Kolkata"

/**
 * Matches timestamps with no zone designator, such as "2026-12-04 05:18:00".
 * The database stores these in UTC, so they need an explicit "Z" before parsing.
 */
const ZONELESS_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/**
 * Parse an API timestamp into a Date. Zoneless strings are treated as UTC so
 * the result does not depend on the browser's local zone.
 * @param value - ISO string, epoch milliseconds, or Date
 * @returns Parsed Date, or null when the input is empty or invalid
 */
function parseInstant(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const text = typeof value === "string" && ZONELESS_TIMESTAMP.test(value.trim())
    ? `${value.trim().replace(" ", "T")}Z`
    : value
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Read one Intl part. A missing part stays empty so a short engine string cannot throw.
 * @param parts - Parts from formatToParts
 * @param type - Part to read
 * @returns Part text, or an empty string
 */
function istPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((item) => item.type === type)?.value ?? ""
}

/**
 * Format an instant as IST date and 12-hour time, e.g. "4 Dec 2026, 10:48 AM IST".
 * The suffix stays on every value so users never read it as UTC or device time.
 * AM/PM is forced uppercase so staff see the same clock on every screen.
 * @param value - ISO string, epoch milliseconds, or Date
 * @returns Formatted string, or an em dash when the value is missing or invalid
 */
export function formatIst(value: string | number | Date | null | undefined): string {
  const date = parseInstant(value)
  if (!date) return "—"
  // hour12 is explicit: en-GB would otherwise print a 24-hour clock such as 20:40.
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date)
  const day = istPart(parts, "day")
  const month = istPart(parts, "month")
  const year = istPart(parts, "year")
  const hour = istPart(parts, "hour")
  const minute = istPart(parts, "minute")
  const dayPeriod = istPart(parts, "dayPeriod").toUpperCase()
  return `${day} ${month} ${year}, ${hour}:${minute} ${dayPeriod} IST`
}

/**
 * Format an instant as an IST calendar day, "YYYY-MM-DD".
 * Use this instead of slicing the ISO string, which yields the UTC day.
 * @param value - ISO string, epoch milliseconds, or Date
 * @returns Day string, or an em dash when the value is missing or invalid
 */
export function formatIstDate(value: string | number | Date | null | undefined): string {
  const date = parseInstant(value)
  if (!date) return "—"
  // en-CA yields ISO-style YYYY-MM-DD, matching the earlier slice-based display.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}

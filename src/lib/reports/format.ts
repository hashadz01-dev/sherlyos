/** Date inputs are UTC calendar days with a half-open end bound. */
export function utcDayStart(date: string) {
  if (!date) return null
  return `${date}T00:00:00Z`
}

export function utcDayEndExclusive(date: string) {
  if (!date) return null
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString()
}

/**
 * Timestamp display moved to IST. Use formatIst from lib/datetime/ist.ts.
 * Date filter helpers above stay on UTC day boundaries.
 */

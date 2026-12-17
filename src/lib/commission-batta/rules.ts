/**
 * Commission & Batta display helpers and the default rates shown before Config is saved.
 * The month RPC remains the source of payable amounts.
 */

export const COMMISSION_BATTA_GROUP = "Commission & Batta" as const

export const commissionBattaPermissions = [
  "commission_batta.read",
  "commission_batta.manage",
] as const

export const commissionEntryTypes = [
  "sales",
  "collection",
  "delivery",
  "overtime",
  "batta",
  "negative",
] as const

export type CommissionEntryType = (typeof commissionEntryTypes)[number]

export function formatCommissionEntryType(value: string): string {
  if (value === "sales") return "Sales commission"
  if (value === "collection") return "Collection commission"
  if (value === "delivery") return "Delivery commission"
  if (value === "overtime") return "Overtime"
  if (value === "batta") return "Batta"
  if (value === "negative") return "Negative commission"
  return value
}

/** Current IST month as YYYY-MM. */
export function istYearMonth(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now)
  const year = parts.find((part) => part.type === "year")?.value
  const month = parts.find((part) => part.type === "month")?.value
  return `${year}-${month}`
}

/** Display label for a YYYY-MM month, e.g. "December 2026". */
export function formatCommissionMonth(yearMonth: string): string {
  const [year, month] = yearMonth.split("-").map(Number)
  if (!year || !month) return yearMonth
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)))
}

/**
 * Split a delivery pool across the crew. The last person receives the rounding remainder
 * so the shares add back to the pool. Immigrant shares stay in the split and are unpaid.
 */
export function splitDeliveryPool(pool: number, crewCount: number): number[] {
  if (crewCount <= 0) return []
  const shares: number[] = []
  let allocated = 0
  for (let index = 0; index < crewCount; index += 1) {
    if (index === crewCount - 1) {
      shares.push(roundMoney(pool - allocated))
    } else {
      const share = roundMoney(pool / crewCount)
      shares.push(share)
      allocated = roundMoney(allocated + share)
    }
  }
  return shares
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** OT hours after shift end plus the unpaid grace. */
export function overtimeHours(input: {
  lastPunchMinutes: number
  shiftEndMinutes: number
  graceMinutes: number
}): number {
  const start = input.shiftEndMinutes + input.graceMinutes
  return Math.max((input.lastPunchMinutes - start) / 60, 0)
}

/**
 * Commission rate selection for a new credit.
 * Crossing invoice stays at base % — revised applies only after progress >= target.
 */
export function ratePctForCredit(input: {
  progressBefore: number
  targetAmount: number
  baseRatePct: number
  revisedRatePct: number
}): number {
  if (input.progressBefore >= input.targetAmount) {
    return input.revisedRatePct
  }
  return input.baseRatePct
}

/** Round INR commission to 2 decimal places (matches SQL round). */
export function commissionAmount(invoiceAmount: number, ratePct: number): number {
  return Math.round((invoiceAmount * ratePct) / 100 * 100) / 100
}

export function pctToTarget(deliveredSum: number, targetAmount: number): number {
  if (targetAmount <= 0) return 0
  return Math.round(Math.min((deliveredSum / targetAmount) * 100, 9999) * 100) / 100
}

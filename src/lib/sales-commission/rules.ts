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

/** Outstanding clawback after FIFO clearings from later sale credits. */
export function negativeCommissionOutstanding(
  clawbackTotal: number,
  clearedTotal: number,
): number {
  return Math.max(0, roundMoney(clawbackTotal) - roundMoney(clearedTotal))
}

/** Net payable after all clawbacks (clearings are the pay-down mechanism). */
export function commissionPayable(
  earnedTotal: number,
  clawbackTotal: number,
): number {
  return Math.max(0, roundMoney(earnedTotal) - roundMoney(clawbackTotal))
}

/** How much of a new credit clears outstanding negative before becoming payable. */
export function clearingFromCredit(
  creditCommission: number,
  outstandingNegative: number,
): { cleared: number; remainderPayable: number } {
  const credit = Math.max(0, roundMoney(creditCommission))
  const outstanding = Math.max(0, roundMoney(outstandingNegative))
  const cleared = Math.min(credit, outstanding)
  return {
    cleared,
    remainderPayable: roundMoney(credit - cleared),
  }
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

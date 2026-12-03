/**
 * Exact money handling for Purchasing & Cost.
 * Amounts never pass through floating point. They are parsed from text into whole
 * minor units (paise, or thousandths for quantity) held in a bigint, matching the
 * `numeric(14,2)` columns and the rounding of `pc_save_ticket` (round half away from zero).
 */

/** Largest value the database column accepts: numeric(14,2). */
const MAX_AMOUNT_MINOR = 99_999_999_999_999n

/**
 * Parses a decimal such as "1,500.10" into minor units at the given scale.
 * Returns null for empty, negative, malformed or over-precise input.
 */
export function parseDecimal(input: string, scale: number): bigint | null {
  const cleaned = input.trim().replace(/,/g, "")
  if (cleaned === "") return null
  const match = /^(\d+)(?:\.(\d*))?$/.exec(cleaned)
  if (!match) return null
  const fraction = match[2] ?? ""
  if (fraction.length > scale) return null
  const minor = BigInt(match[1] + fraction.padEnd(scale, "0"))
  return minor
}

/** Money in paise (2 decimal places). */
export function parseAmount(input: string): bigint | null {
  const value = parseDecimal(input, 2)
  if (value === null || value > MAX_AMOUNT_MINOR) return null
  return value
}

/** Quantity in thousandths (3 decimal places). */
export function parseQuantity(input: string): bigint | null {
  return parseDecimal(input, 3)
}

/**
 * Line total in paise from quantity (thousandths) and unit cost (paise).
 * Rounds half up, the same as `round(quantity * cost, 2)` for positive values.
 */
export function lineTotalMinor(quantityMilli: bigint, unitCostMinor: bigint): bigint {
  return (quantityMilli * unitCostMinor + 500n) / 1000n
}

/** Sum of line totals when every line has a valid quantity and cost, otherwise null. */
export function itemsTotalMinor(
  items: { quantity: string; estimatedUnitCost: string }[],
): bigint | null {
  if (items.length === 0) return null
  let total = 0n
  for (const item of items) {
    const quantity = parseQuantity(item.quantity)
    const cost = parseAmount(item.estimatedUnitCost)
    if (quantity === null || cost === null) return null
    total += lineTotalMinor(quantity, cost)
  }
  return total
}

/** Plain decimal text for minor units, e.g. 450030n -> "4500.30". */
export function minorToDecimal(minor: bigint, scale = 2): string {
  const negative = minor < 0n
  const digits = (negative ? -minor : minor).toString().padStart(scale + 1, "0")
  const whole = digits.slice(0, digits.length - scale)
  const fraction = digits.slice(digits.length - scale)
  return `${negative ? "-" : ""}${whole}${scale > 0 ? `.${fraction}` : ""}`
}

/**
 * Formats a database amount (text such as "4500.30") as Indian rupees with lakh grouping.
 * Null stays a dash: an amount that is unavailable is never shown as zero.
 */
export function formatRupees(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—"
  const minor = parseDecimal(value, 2)
  if (minor === null) return value
  const text = minorToDecimal(minor)
  const [whole, fraction] = text.split(".")
  // Indian grouping: last three digits, then pairs.
  const head = whole.slice(0, -3)
  const tail = whole.slice(-3)
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${tail}` : tail
  return `₹${grouped}.${fraction}`
}

/** Quantity text from the database, trimmed of trailing zeros ("2.500" -> "2.5"). */
export function formatQuantity(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—"
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value
}

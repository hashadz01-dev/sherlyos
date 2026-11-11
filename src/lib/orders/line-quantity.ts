/**
 * Order capture still posts integer requested_cases.
 * - With pack size: cases + pieces convert via billed_units_per_case.
 * - Without pack size: pieces-only (or cases + pieces) still posts as that unit count.
 */

export type CaptureLineQuantity = {
  cases: number
  pieces: number
  unitsPerCase: number | null
}

/** Normalize billed_units_per_case from PostgREST numeric/string payloads. */
export function parseUnitsPerCase(value: unknown): number | null {
  if (value == null || value === "") return null
  const units = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(units) || units <= 0) return null
  return units
}

/**
 * Convert cases + pieces into integer requested_cases for create_order / set_order.
 * Pieces-only is allowed. Missing pack size posts cases+pieces as the quantity.
 */
export function requestedCasesFromCapture(input: CaptureLineQuantity): number | null {
  const cases = Number.isFinite(input.cases) ? Math.max(0, Math.floor(input.cases)) : 0
  const pieces = Number.isFinite(input.pieces) ? Math.max(0, Math.floor(input.pieces)) : 0
  if (cases === 0 && pieces === 0) return null

  const units = input.unitsPerCase
  if (units == null) {
    // No pack size: accept cases-only, pieces-only, or both as posted units.
    const total = cases + pieces
    return total >= 1 ? total : null
  }

  if (pieces === 0) {
    return cases >= 1 ? cases : null
  }

  const totalUnits = cases * units + pieces
  const requested = Math.ceil(totalUnits / units)
  return requested >= 1 ? requested : null
}

export function captureLineIsValid(input: CaptureLineQuantity & { productId: string }) {
  if (!input.productId) return false
  return requestedCasesFromCapture(input) != null
}

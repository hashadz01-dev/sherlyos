/**
 * Product / load weight helpers for piece → case → order containment.
 * Piece weight is grams; case weight is piece × billed units per case.
 */

export type LoadWeightSummary = {
  order_id?: string
  line_count: number
  total_weight_grams: number | string
  total_weight_kg: number | string
  complete: boolean
  missing_product_weights: boolean
}

function asNumber(value: number | string | null | undefined) {
  if (value == null || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Case net weight in grams when both piece weight and pack size are known. */
export function caseWeightGrams(
  pieceWeightGrams: number | string | null | undefined,
  billedUnitsPerCase: number | string | null | undefined,
) {
  const piece = asNumber(pieceWeightGrams)
  const units = asNumber(billedUnitsPerCase)
  if (piece == null || units == null || piece <= 0 || units <= 0) return null
  return Math.round(piece * units * 1000) / 1000
}

export function formatGrams(grams: number | string | null | undefined) {
  const value = asNumber(grams)
  if (value == null) return "—"
  if (value >= 1000) return `${formatKg(value / 1000)}`
  return `${trimNumber(value)} g`
}

export function formatKg(kg: number | string | null | undefined) {
  const value = asNumber(kg)
  if (value == null) return "—"
  return `${trimNumber(value)} kg`
}

function trimNumber(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/\.?0+$/, "")
}

/** True when vehicle capacity_kg is set and load kg exceeds it. */
export function vehicleOverweight(options: {
  loadKg: number | string | null | undefined
  capacityKg: number | string | null | undefined
  loadComplete?: boolean
}) {
  if (options.loadComplete === false) return false
  const load = asNumber(options.loadKg)
  const capacity = asNumber(options.capacityKg)
  if (load == null || capacity == null) return false
  return load > capacity
}

export function loadWeightLabel(summary: LoadWeightSummary | null | undefined) {
  if (!summary) return "Weight unavailable"
  const kg = formatKg(summary.total_weight_kg)
  if (!summary.complete) {
    return summary.line_count === 0
      ? "No lines"
      : `${kg} (incomplete — set piece weights on products)`
  }
  return kg
}

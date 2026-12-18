/**
 * Product / load weight helpers for piece → case → order containment.
 * Piece weight is grams; case weight is piece × billed units per case.
 * Order total = requested_cases × case weight (pieces already folded into cases).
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

/**
 * Best-effort net grams per piece from SKU/name pack size (100G, 1KG, 200ML, 1L).
 * ml/L use ≈1 g/ml for vehicle planning; bag counts without a mass unit return null.
 */
export function inferPieceWeightGrams(
  sku: string | null | undefined,
  name: string | null | undefined = null,
) {
  for (const source of [sku, name]) {
    if (!source?.trim()) continue
    const kg = source.match(/([0-9]+(?:\.[0-9]+)?)\s*kg\b/i)
    if (kg) return roundGrams(Number(kg[1]) * 1000)
    const g = source.match(/([0-9]+(?:\.[0-9]+)?)\s*g\b/i)
    if (g) return roundGrams(Number(g[1]))
    const ml = source.match(/([0-9]+(?:\.[0-9]+)?)\s*ml\b/i)
    if (ml) return roundGrams(Number(ml[1]))
    const liter = source.match(/([0-9]+(?:\.[0-9]+)?)\s*l\b/i)
    if (liter) return roundGrams(Number(liter[1]) * 1000)
  }
  return null
}

function roundGrams(value: number) {
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 1000) / 1000
}

/** Prefer the stored piece weight; otherwise infer from SKU/name. */
export function resolvePieceWeightGrams(options: {
  pieceWeightGrams?: number | string | null
  sku?: string | null
  name?: string | null
}) {
  return asNumber(options.pieceWeightGrams) ?? inferPieceWeightGrams(options.sku, options.name)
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

/**
 * Line containment grams: cases (including fractional from pieces) × pack size × piece grams.
 */
export function lineContainmentGrams(options: {
  requestedCases: number | string | null | undefined
  pieceWeightGrams?: number | string | null
  billedUnitsPerCase?: number | string | null
  sku?: string | null
  name?: string | null
}) {
  const cases = asNumber(options.requestedCases)
  const piece = resolvePieceWeightGrams(options)
  const caseGrams = caseWeightGrams(piece, options.billedUnitsPerCase)
  if (cases == null || cases < 0 || caseGrams == null) return null
  return Math.round(cases * caseGrams * 1000) / 1000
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

/** Sum several load summaries into one planning total for a route-day beaker. */
export function sumLoadWeights(summaries: readonly LoadWeightSummary[]) {
  let grams = 0
  let lines = 0
  let complete = true
  let missing = false
  for (const summary of summaries) {
    const g = asNumber(summary.total_weight_grams) ?? 0
    grams += g
    lines += summary.line_count
    if (!summary.complete) complete = false
    if (summary.missing_product_weights) missing = true
  }
  return {
    line_count: lines,
    total_weight_grams: Math.round(grams * 1000) / 1000,
    total_weight_kg: Math.round((grams / 1000) * 1000) / 1000,
    complete,
    missing_product_weights: missing,
  } satisfies LoadWeightSummary
}

type CapacityVehicle = {
  id: string
  capacity_kg?: number | string | null
  in_use?: boolean
}

/**
 * Prefer the lightest free vehicle that still covers the load. Falls back to the lightest free
 * vehicle when weights are incomplete so the Office Manager still has a starting pick.
 */
export function suggestVehicleForLoad<T extends CapacityVehicle>(
  vehicles: readonly T[],
  loadKg: number | string | null | undefined,
  options?: { loadComplete?: boolean; excludeBusy?: boolean },
): T | null {
  const excludeBusy = options?.excludeBusy !== false
  const candidates = vehicles.filter((row) => !(excludeBusy && row.in_use))
  if (candidates.length === 0) return null

  const load = asNumber(loadKg)
  const loadComplete = options?.loadComplete !== false
  const ranked = [...candidates].sort((left, right) => {
    const leftCap = asNumber(left.capacity_kg) ?? Number.POSITIVE_INFINITY
    const rightCap = asNumber(right.capacity_kg) ?? Number.POSITIVE_INFINITY
    return leftCap - rightCap
  })

  if (load != null && loadComplete) {
    const fit = ranked.find((row) => {
      const capacity = asNumber(row.capacity_kg)
      return capacity == null || capacity >= load
    })
    if (fit) return fit
    // Nothing fits: suggest the largest free vehicle so the gap is obvious in the picker.
    return ranked[ranked.length - 1] ?? null
  }

  return ranked[0] ?? null
}

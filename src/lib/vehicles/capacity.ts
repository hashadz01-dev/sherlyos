/**
 * Vehicle payload helpers for Vehicle Master and Delivery Plan.
 * Provisional capacities are planning estimates, not load authorization.
 */

import { formatKg, vehicleOverweight, type LoadWeightSummary } from "@/lib/products/weight"

export const CAPACITY_STATUS_PROVISIONAL = "provisional"
export const CAPACITY_STATUS_VERIFIED = "verified"

export type CapacityStatus = typeof CAPACITY_STATUS_PROVISIONAL | typeof CAPACITY_STATUS_VERIFIED

export const FLEET_PAYLOAD_INIT: ReadonlyArray<{
  registrationNumber: string
  payloadKg: number
}> = [
  { registrationNumber: "KL-43-P-0012", payloadKg: 1500 },
  { registrationNumber: "KL-43-F-948", payloadKg: 5000 },
  { registrationNumber: "KL-43-K-3458", payloadKg: 3000 },
  { registrationNumber: "KL-43-R-5470", payloadKg: 7000 },
  { registrationNumber: "KL-43-R-6725", payloadKg: 1500 },
  { registrationNumber: "KL-43-N-3241", payloadKg: 1500 },
  { registrationNumber: "KL-43-Q-1561", payloadKg: 1700 },
  { registrationNumber: "KL-43-T-5764", payloadKg: 4000 },
  { registrationNumber: "KL-43-R-1543", payloadKg: 3500 },
  { registrationNumber: "KL-43-P-7981", payloadKg: 3000 },
  { registrationNumber: "KL-43-S-7528", payloadKg: 1500 },
]

export function asCapacityKg(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

export function normalizeCapacityStatus(
  status: string | null | undefined,
  capacityKg: number | string | null | undefined,
): CapacityStatus | null {
  if (asCapacityKg(capacityKg) == null) return null
  if (status === CAPACITY_STATUS_VERIFIED) return CAPACITY_STATUS_VERIFIED
  return CAPACITY_STATUS_PROVISIONAL
}

export function capacityStatusLabel(status: CapacityStatus | null | undefined): string {
  if (status === CAPACITY_STATUS_VERIFIED) return "Verified"
  if (status === CAPACITY_STATUS_PROVISIONAL) return "Provisional"
  return "Not configured"
}

export function formatPayloadKg(value: number | string | null | undefined): string {
  const kg = asCapacityKg(value)
  if (kg == null) return "Capacity Not Configured"
  return `${kg.toLocaleString("en-IN")} kg`
}

export type PlanLoadAssessment = {
  kind:
    | "no_vehicle"
    | "capacity_missing"
    | "weight_incomplete"
    | "ok"
    | "overload"
  loadPercent: number | null
  loadKg: number | null
  remainingKg: number | null
  excessKg: number | null
  label: string
  planningEstimate: boolean
}

/**
 * Load % = shipment kg / configured payload × 100.
 * Missing weight or capacity never becomes a misleading 0%.
 */
export function assessPlanLoad(options: {
  vehicleAssigned: boolean
  capacityKg: number | string | null | undefined
  capacityStatus?: string | null
  load: LoadWeightSummary | null | undefined
}): PlanLoadAssessment {
  if (!options.vehicleAssigned) {
    return emptyAssessment("no_vehicle", "—")
  }

  const capacity = asCapacityKg(options.capacityKg)
  if (capacity == null) {
    return emptyAssessment("capacity_missing", "Capacity Not Configured")
  }

  const status = normalizeCapacityStatus(options.capacityStatus, capacity)
  const planningEstimate = status !== CAPACITY_STATUS_VERIFIED
  const load = options.load
  if (!load || !load.complete || load.missing_product_weights) {
    return {
      kind: "weight_incomplete",
      loadPercent: null,
      loadKg: load ? Number(load.total_weight_kg) : null,
      remainingKg: null,
      excessKg: null,
      label: "Weight Incomplete",
      planningEstimate,
    }
  }

  const loadKg = Number(load.total_weight_kg)
  const loadPercent = Math.round((loadKg / capacity) * 100)
  const remainingKg = Math.round((capacity - loadKg) * 1000) / 1000
  const overload = vehicleOverweight({
    loadKg,
    capacityKg: capacity,
    loadComplete: true,
  })

  if (overload) {
    return {
      kind: "overload",
      loadPercent,
      loadKg,
      remainingKg,
      excessKg: Math.round((loadKg - capacity) * 1000) / 1000,
      label: planningEstimate
        ? `${loadPercent}% estimate · overload`
        : `${loadPercent}% · overload`,
      planningEstimate,
    }
  }

  return {
    kind: "ok",
    loadPercent,
    loadKg,
    remainingKg,
    excessKg: null,
    label: planningEstimate ? `${loadPercent}% estimate` : `${loadPercent}%`,
    planningEstimate,
  }
}

function emptyAssessment(
  kind: PlanLoadAssessment["kind"],
  label: string,
): PlanLoadAssessment {
  return {
    kind,
    loadPercent: null,
    loadKg: null,
    remainingKg: null,
    excessKg: null,
    label,
    planningEstimate: false,
  }
}

export function formatKgPlain(value: number | null | undefined): string {
  if (value == null) return "—"
  return formatKg(value)
}

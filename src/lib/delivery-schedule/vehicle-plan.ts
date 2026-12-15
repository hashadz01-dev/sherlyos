/**
 * Session-scoped vehicle plan for a route-day beaker (delivery date + delivery person).
 * Persists until Dispatch confirms the vehicle on the packing request; no DB column yet.
 */

export type PlannedVehicle = { id: string; label: string }

export function vehiclePlanStorageKey(date: string, personId: string | null) {
  return `delivery-plan-vehicle:${date}:${personId ?? "none"}`
}

export function readPlannedVehicle(
  date: string,
  personId: string | null,
): PlannedVehicle | null {
  try {
    const raw = sessionStorage.getItem(vehiclePlanStorageKey(date, personId))
    if (!raw) return null
    if (raw.startsWith("{")) {
      const parsed = JSON.parse(raw) as PlannedVehicle
      if (parsed?.id && parsed?.label) return parsed
      return null
    }
    // Legacy: plain vehicle id from an earlier session.
    return { id: raw, label: raw }
  } catch {
    return null
  }
}

export function writePlannedVehicle(
  date: string,
  personId: string | null,
  vehicle: PlannedVehicle | null,
) {
  try {
    const key = vehiclePlanStorageKey(date, personId)
    if (!vehicle) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify(vehicle))
  } catch {
    /* Private mode / blocked storage — planning still works in memory. */
  }
}

/** Label shown on the printed delivery note when a beaker-day vehicle was planned. */
export function plannedVehicleLabel(
  deliveryDate: string | null | undefined,
  deliveryPersonId: string | null | undefined,
): string | null {
  if (!deliveryDate) return null
  return readPlannedVehicle(deliveryDate, deliveryPersonId ?? null)?.label ?? null
}

import type { AssignableVehicle } from "@/lib/dispatch/api"
import {
  capacityStatusLabel,
  formatPayloadKg,
  normalizeCapacityStatus,
} from "@/lib/vehicles/capacity"

/** Plan-board label: name, registration, payload, and provisional/verified status. */
export function planVehicleOptionLabel(vehicle: AssignableVehicle) {
  const status = normalizeCapacityStatus(vehicle.capacity_status, vehicle.capacity_kg)
  const kg =
    vehicle.capacity_kg != null && vehicle.capacity_kg !== ""
      ? ` · ${formatPayloadKg(vehicle.capacity_kg)}`
      : " · Capacity Not Configured"
  const statusBit = status ? ` · ${capacityStatusLabel(status)}` : ""
  return `${vehicle.display_name} · ${vehicle.registration_number}${kg}${statusBit}${
    vehicle.in_use ? " (in use)" : ""
  }`
}

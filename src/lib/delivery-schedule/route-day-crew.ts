/**
 * Store Keeper send waits until the route day has a vehicle, driver, and helper.
 * Planning can still save a partial crew; only the handoff is blocked.
 */
import type { RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"

export const ROUTE_DAY_CREW_REQUIRED =
  "Select a vehicle, driver, and helper before sending to the Store Keeper."

export function routeDayCrewReady(
  row: Pick<RouteDayPlanRow, "vehicleId" | "deliveryPersonId" | "helpers">,
) {
  return Boolean(row.vehicleId && row.deliveryPersonId && row.helpers.length > 0)
}

export function assertRouteDayCrewReady(
  row: Pick<RouteDayPlanRow, "vehicleId" | "deliveryPersonId" | "helpers">,
) {
  if (!routeDayCrewReady(row)) {
    throw new Error(ROUTE_DAY_CREW_REQUIRED)
  }
}

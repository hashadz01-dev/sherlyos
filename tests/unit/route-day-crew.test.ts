import { describe, expect, it } from "vitest"
import { applyRouteDayCrew, type RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"
import { routeDayCrewReady } from "@/lib/delivery-schedule/route-day-crew"

const baseRow: RouteDayPlanRow = {
  key: "route-1",
  routeId: "route-1",
  routeName: "Thripunithura",
  routeList: "Tom",
  deliveryDate: "2026-12-19",
  deliveryPersonId: null,
  deliveryPersonName: "Unassigned",
  shopCount: 41,
  shops: [],
  orderCount: 0,
  pendingCount: 0,
  noteCount: 0,
  totalCases: 0,
  rows: [],
  pendingOrders: [],
  runId: null,
  runNumber: null,
  runStatus: null,
  noteStatus: "planned",
  godownStatus: "waiting",
  vehicleId: null,
  vehicleLabel: null,
  vehicleCapacityKg: null,
  vehicleCapacityStatus: null,
  helpers: [],
}

describe("applyRouteDayCrew", () => {
  it("overlays vehicle capacity, driver, and multiple helpers onto a plan row", () => {
    const [row] = applyRouteDayCrew([baseRow], [
      {
        route_id: "route-1",
        vehicle_id: "veh-1",
        vehicle_label: "Bolero · KL-43-R-6725",
        capacity_kg: 500,
        driver_id: "drv-1",
        driver_name: "Test Driver",
        helpers: [
          { id: "h1", full_name: "Helper One" },
          { id: "h2", full_name: "Helper Two" },
        ],
      },
    ])
    expect(row.vehicleId).toBe("veh-1")
    expect(row.vehicleCapacityKg).toBe(500)
    expect(row.deliveryPersonName).toBe("Test Driver")
    expect(row.helpers).toHaveLength(2)
  })
})

describe("routeDayCrewReady", () => {
  it("requires a vehicle, driver, and at least one helper", () => {
    expect(routeDayCrewReady(baseRow)).toBe(false)
    expect(
      routeDayCrewReady({
        vehicleId: "veh-1",
        deliveryPersonId: "drv-1",
        helpers: [{ id: "h1", full_name: "Helper One" }],
      }),
    ).toBe(true)
  })
})

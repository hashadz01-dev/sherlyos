import { describe, expect, it } from "vitest"
import {
  suggestVehicleForLoad,
  sumLoadWeights,
  vehicleOverweight,
} from "@/lib/products/weight"

describe("sumLoadWeights", () => {
  it("adds route-day note weights into one planning total", () => {
    const total = sumLoadWeights([
      {
        line_count: 2,
        total_weight_grams: 1500,
        total_weight_kg: 1.5,
        complete: true,
        missing_product_weights: false,
      },
      {
        line_count: 1,
        total_weight_grams: 500,
        total_weight_kg: 0.5,
        complete: true,
        missing_product_weights: false,
      },
    ])
    expect(total.line_count).toBe(3)
    expect(total.total_weight_kg).toBe(2)
    expect(total.complete).toBe(true)
  })
})

describe("suggestVehicleForLoad", () => {
  const vehicles = [
    { id: "bike", capacity_kg: 50, in_use: false },
    { id: "van", capacity_kg: 800, in_use: false },
    { id: "truck", capacity_kg: 3000, in_use: true },
  ]

  it("picks the lightest free vehicle that covers the load", () => {
    expect(suggestVehicleForLoad(vehicles, 100)?.id).toBe("van")
    expect(suggestVehicleForLoad(vehicles, 20)?.id).toBe("bike")
  })

  it("skips busy vehicles and falls back to the largest free when none fit", () => {
    expect(suggestVehicleForLoad(vehicles, 2000)?.id).toBe("van")
  })
})

describe("vehicleOverweight", () => {
  it("flags capacity below the load when weights are complete", () => {
    expect(
      vehicleOverweight({ loadKg: 900, capacityKg: 800, loadComplete: true }),
    ).toBe(true)
    expect(
      vehicleOverweight({ loadKg: 900, capacityKg: 800, loadComplete: false }),
    ).toBe(false)
  })
})

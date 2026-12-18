import { describe, expect, it } from "vitest"
import { planVehicleOptionLabel } from "@/lib/delivery-schedule/vehicle-label"
import {
  FLEET_PAYLOAD_INIT,
  assessPlanLoad,
  formatPayloadKg,
  normalizeCapacityStatus,
} from "@/lib/vehicles/capacity"
import { vehicleSchema } from "@/lib/validations/masters"

describe("fleet payload initialization table", () => {
  it("lists eleven unique plates totaling 33,200 kg", () => {
    expect(FLEET_PAYLOAD_INIT).toHaveLength(11)
    expect(new Set(FLEET_PAYLOAD_INIT.map((row) => row.registrationNumber)).size).toBe(11)
    expect(FLEET_PAYLOAD_INIT.reduce((sum, row) => sum + row.payloadKg, 0)).toBe(33200)
  })
})

describe("capacity status", () => {
  it("treats configured kg without verified status as provisional", () => {
    expect(normalizeCapacityStatus(null, 1500)).toBe("provisional")
    expect(normalizeCapacityStatus("verified", 1500)).toBe("verified")
    expect(normalizeCapacityStatus("verified", null)).toBeNull()
  })

  it("formats missing payload as not configured", () => {
    expect(formatPayloadKg(null)).toBe("Capacity Not Configured")
    expect(formatPayloadKg(1500)).toBe("1,500 kg")
  })
})

describe("assessPlanLoad", () => {
  const completeLoad = {
    line_count: 2,
    total_weight_grams: 750000,
    total_weight_kg: 750,
    complete: true,
    missing_product_weights: false,
  }

  it("computes load percent from shipment kg and payload", () => {
    const result = assessPlanLoad({
      vehicleAssigned: true,
      capacityKg: 1500,
      capacityStatus: "provisional",
      load: completeLoad,
    })
    expect(result.loadPercent).toBe(50)
    expect(result.remainingKg).toBe(750)
    expect(result.planningEstimate).toBe(true)
    expect(result.label).toBe("50% estimate")
  })

  it("does not treat missing weight as 0%", () => {
    const result = assessPlanLoad({
      vehicleAssigned: true,
      capacityKg: 1500,
      capacityStatus: "provisional",
      load: {
        line_count: 1,
        total_weight_grams: 0,
        total_weight_kg: 0,
        complete: false,
        missing_product_weights: true,
      },
    })
    expect(result.kind).toBe("weight_incomplete")
    expect(result.loadPercent).toBeNull()
    expect(result.label).toBe("Weight Incomplete")
  })

  it("flags overload without authorizing the vehicle", () => {
    const result = assessPlanLoad({
      vehicleAssigned: true,
      capacityKg: 500,
      capacityStatus: "provisional",
      load: completeLoad,
    })
    expect(result.kind).toBe("overload")
    expect(result.excessKg).toBe(250)
  })

  it("reports capacity not configured", () => {
    const result = assessPlanLoad({
      vehicleAssigned: true,
      capacityKg: null,
      load: completeLoad,
    })
    expect(result.label).toBe("Capacity Not Configured")
  })
})

describe("plan vehicle dropdown label", () => {
  it("shows registration, payload, and provisional status from master data", () => {
    expect(
      planVehicleOptionLabel({
        id: "v1",
        display_name: "Bada Dost",
        registration_number: "KL-43-P-0012",
        vehicle_type: "other",
        capacity_kg: 1500,
        capacity_status: "provisional",
        in_use: false,
      }),
    ).toBe("Bada Dost · KL-43-P-0012 · 1,500 kg · Provisional")
  })
})

describe("vehicle form capacity validation", () => {
  it("rejects negative payload values", () => {
    const parsed = vehicleSchema.safeParse({
      registrationNumber: "KL-43-P-0012",
      vehicleType: "other",
      displayName: "Bada Dost",
      capacityCases: "",
      capacityKg: "-10",
      capacityStatus: "provisional",
      verificationBasis: "",
      notes: "",
    })
    expect(parsed.success).toBe(false)
  })
})

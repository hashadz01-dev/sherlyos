import { describe, expect, it } from "vitest"
import {
  caseWeightGrams,
  formatGrams,
  formatKg,
  inferPieceWeightGrams,
  lineContainmentGrams,
  loadWeightLabel,
  vehicleOverweight,
} from "@/lib/products/weight"

describe("product weight helpers", () => {
  it("infers piece grams from SKU or name pack size", () => {
    expect(inferPieceWeightGrams("AVT-COFFEE-100G", "AVT Coffee Powder 100g")).toBe(100)
    expect(inferPieceWeightGrams("AVT-CATER-BLEND-1KG", null)).toBe(1000)
    expect(inferPieceWeightGrams("AVT-GHEE-200ML", null)).toBe(200)
    expect(inferPieceWeightGrams("GOODLIFE-MILK-1L", "GoodLife Milk 1L")).toBe(1000)
    expect(inferPieceWeightGrams("AVT-TEABAG-100", "AVT Tea Bags 100")).toBeNull()
  })

  it("computes line containment as cases × pieces-per-case × piece grams", () => {
    // 2 cases × 120 pieces × 100 g = 24 kg
    expect(
      lineContainmentGrams({
        requestedCases: 2,
        sku: "AVT-COFFEE-100G",
        name: "AVT Coffee Powder 100g",
        billedUnitsPerCase: 120,
      }),
    ).toBe(24000)
  })

  it("computes case weight from piece grams and units per case", () => {
    expect(caseWeightGrams(250, 24)).toBe(6000)
    expect(caseWeightGrams("250", "12")).toBe(3000)
    expect(caseWeightGrams(null, 12)).toBeNull()
    expect(caseWeightGrams(250, null)).toBeNull()
  })

  it("formats grams and kilograms without inventing zero", () => {
    expect(formatGrams(250)).toBe("250 g")
    expect(formatGrams(6000)).toBe("6 kg")
    expect(formatKg(12.5)).toBe("12.5 kg")
    expect(formatGrams(null)).toBe("—")
  })

  it("marks overweight only when load and capacity are both known", () => {
    expect(
      vehicleOverweight({ loadKg: 120, capacityKg: 100, loadComplete: true }),
    ).toBe(true)
    expect(
      vehicleOverweight({ loadKg: 80, capacityKg: 100, loadComplete: true }),
    ).toBe(false)
    expect(
      vehicleOverweight({ loadKg: 120, capacityKg: null, loadComplete: true }),
    ).toBe(false)
    expect(
      vehicleOverweight({ loadKg: 120, capacityKg: 100, loadComplete: false }),
    ).toBe(false)
  })

  it("labels incomplete loads clearly", () => {
    expect(
      loadWeightLabel({
        line_count: 2,
        total_weight_grams: 3000,
        total_weight_kg: 3,
        complete: false,
        missing_product_weights: true,
      }),
    ).toMatch(/incomplete/)
  })
})

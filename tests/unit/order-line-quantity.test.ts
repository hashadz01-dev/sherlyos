import { describe, expect, it } from "vitest"
import {
  captureLineIsValid,
  parseUnitsPerCase,
  requestedCasesFromCapture,
} from "@/lib/orders/line-quantity"

describe("order line quantity capture", () => {
  it("keeps whole cases when no pieces are entered", () => {
    expect(
      requestedCasesFromCapture({ cases: 3, pieces: 0, unitsPerCase: 12 }),
    ).toBe(3)
  })

  it("converts pieces into cases using pack size", () => {
    expect(
      requestedCasesFromCapture({ cases: 1, pieces: 5, unitsPerCase: 12 }),
    ).toBe(2)
    expect(
      requestedCasesFromCapture({ cases: 0, pieces: 12, unitsPerCase: 12 }),
    ).toBe(1)
  })

  it("rejects pieces without a pack size", () => {
    expect(
      requestedCasesFromCapture({ cases: 0, pieces: 4, unitsPerCase: null }),
    ).toBeNull()
    expect(
      captureLineIsValid({
        productId: "p1",
        cases: 0,
        pieces: 4,
        unitsPerCase: null,
      }),
    ).toBe(false)
  })

  it("requires a product and a positive converted quantity", () => {
    expect(
      captureLineIsValid({
        productId: "",
        cases: 1,
        pieces: 0,
        unitsPerCase: null,
      }),
    ).toBe(false)
    expect(
      captureLineIsValid({
        productId: "p1",
        cases: 0,
        pieces: 0,
        unitsPerCase: 10,
      }),
    ).toBe(false)
    expect(
      captureLineIsValid({
        productId: "p1",
        cases: 1,
        pieces: 0,
        unitsPerCase: null,
      }),
    ).toBe(true)
  })

  it("parses billed units from numeric or string payloads", () => {
    expect(parseUnitsPerCase(12)).toBe(12)
    expect(parseUnitsPerCase("10.5")).toBe(10.5)
    expect(parseUnitsPerCase(0)).toBeNull()
    expect(parseUnitsPerCase(null)).toBeNull()
  })
})

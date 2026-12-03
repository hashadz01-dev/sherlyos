import { describe, expect, it } from "vitest"
import {
  formatQuantity,
  formatRupees,
  itemsTotalMinor,
  lineTotalMinor,
  minorToDecimal,
  parseAmount,
  parseDecimal,
  parseQuantity,
} from "@/lib/purchasing/money"

describe("purchasing money", () => {
  it("parses decimals exactly without floating point", () => {
    expect(parseAmount("1500.10")).toBe(150010n)
    expect(parseAmount("1,500.10")).toBe(150010n)
    expect(parseAmount("0.1")).toBe(10n)
    expect(parseAmount("7")).toBe(700n)
    // 0.1 + 0.2 style drift cannot happen with whole minor units.
    expect(parseAmount("0.1")! + parseAmount("0.2")!).toBe(parseAmount("0.3"))
  })

  it("rejects malformed, negative, over-precise and oversized input", () => {
    for (const bad of ["", "  ", "abc", "-5", "1.234", "1..2", "1e5", "₹5"]) {
      expect(parseAmount(bad)).toBeNull()
    }
    expect(parseAmount("999999999999.99")).toBe(99_999_999_999_999n)
    expect(parseAmount("1000000000000.00")).toBeNull()
    expect(parseQuantity("2.5")).toBe(2500n)
    expect(parseQuantity("2.5555")).toBeNull()
    expect(parseDecimal("12", 0)).toBe(12n)
  })

  it("totals lines the way the database rounds them", () => {
    // 3 x 1500.10 = 4500.30 and 2.5 x 100.01 = 250.025 -> 250.03, summed to 4750.33.
    expect(lineTotalMinor(3000n, 150010n)).toBe(450030n)
    expect(lineTotalMinor(2500n, 10001n)).toBe(25003n)
    expect(
      itemsTotalMinor([
        { quantity: "3", estimatedUnitCost: "1500.10" },
        { quantity: "2.5", estimatedUnitCost: "100.01" },
      ]),
    ).toBe(475033n)
  })

  it("gives no total when any line lacks a cost or there are no lines", () => {
    expect(itemsTotalMinor([])).toBeNull()
    expect(
      itemsTotalMinor([
        { quantity: "1", estimatedUnitCost: "10.00" },
        { quantity: "1", estimatedUnitCost: "" },
      ]),
    ).toBeNull()
  })

  it("formats rupees with lakh grouping and never turns a missing amount into zero", () => {
    expect(formatRupees("4500.30")).toBe("₹4,500.30")
    expect(formatRupees("123456789.05")).toBe("₹12,34,56,789.05")
    expect(formatRupees("0.00")).toBe("₹0.00")
    expect(formatRupees(null)).toBe("—")
    expect(formatRupees(undefined)).toBe("—")
    expect(formatRupees("")).toBe("—")
  })

  it("round-trips minor units and trims quantities", () => {
    expect(minorToDecimal(450030n)).toBe("4500.30")
    expect(minorToDecimal(5n)).toBe("0.05")
    expect(formatQuantity("2.500")).toBe("2.5")
    expect(formatQuantity("3.000")).toBe("3")
    expect(formatQuantity("10")).toBe("10")
    expect(formatQuantity(null)).toBe("—")
  })
})

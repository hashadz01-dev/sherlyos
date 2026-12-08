import { describe, expect, it } from "vitest"
import { computePayLine, roundPayrollAmount } from "@/lib/payroll/rules"

/** Draft policy mirroring the seeded sherlys_draft_2026 / Excel PF ceiling pattern. */
const draftPolicy = {
  pfEmployeeRate: 0.12,
  pfEmployerRate: 0.12,
  pfWageCeiling: 15000,
  esiEmployeeRate: 0.0075,
  esiEmployerRate: 0.0325,
  esiWageCeiling: 21000,
  ptAmount: 125,
  welfareAmount: 50,
  rounding: "nearest" as const,
}

describe("payroll compute (M10.1)", () => {
  it("rounds statutory amounts like the SQL helper", () => {
    expect(roundPayrollAmount(1800.4, "nearest")).toBe(1800)
    expect(roundPayrollAmount(1800.5, "nearest")).toBe(1801)
    expect(roundPayrollAmount(1800.1, "up")).toBe(1801)
    expect(roundPayrollAmount(1800.9, "down")).toBe(1800)
  })

  it("matches April 2026 Liju-style gross before statutory (Excel T Salary)", () => {
    const result = computePayLine(
      {
        basic: 11907,
        da: 4500,
        hra: 1500,
        travel: 0,
        food: 9200,
        salesCommission: 18806,
        cleaning: 0,
        incentive: 0,
        batta: 0,
        milkUnloading: 0,
        lop: 0,
        advanceRequest: 984,
        otherDeduction: 0,
        advanceOutstanding: 984,
        pfApplicable: true,
        esiApplicable: false,
        ptApplicable: true,
      },
      draftPolicy,
    )

    expect(result.gross).toBe(45913)
    expect(result.pfBase).toBe(15000)
    expect(result.pf).toBe(1800)
    expect(result.esi).toBe(0)
    expect(result.pt).toBe(125)
    expect(result.welfare).toBe(50)
    expect(result.advance).toBe(984)
    expect(result.net).toBe(45913 - 1800 - 125 - 50 - 984)
  })

  it("applies ESI when wages are under the ceiling", () => {
    const result = computePayLine(
      {
        basic: 10143,
        da: 4500,
        hra: 0,
        travel: 0,
        food: 10600,
        salesCommission: 4003,
        cleaning: 0,
        incentive: 0,
        batta: 0,
        milkUnloading: 0,
        lop: 0,
        advanceRequest: 0,
        otherDeduction: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: true,
        ptApplicable: true,
      },
      draftPolicy,
    )

    // 10143+4500+10600+4003 = 29246 — under ESI ceiling
    expect(result.gross).toBe(29246)
    expect(result.esi).toBe(roundPayrollAmount(29246 * 0.0075, "nearest"))
    expect(result.pfBase).toBe(15000)
    expect(result.pf).toBe(1800)
  })

  it("skips ESI when gross exceeds the ceiling", () => {
    const result = computePayLine(
      {
        basic: 11907,
        da: 4500,
        hra: 1500,
        travel: 0,
        food: 9200,
        salesCommission: 18806,
        cleaning: 0,
        incentive: 0,
        batta: 0,
        milkUnloading: 0,
        lop: 0,
        advanceRequest: 0,
        otherDeduction: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: true,
        ptApplicable: false,
      },
      draftPolicy,
    )

    expect(result.gross).toBe(45913)
    expect(result.esi).toBe(0)
    expect(result.esiBase).toBe(0)
  })

  it("subtracts LOP from earnings before statutory bases", () => {
    const result = computePayLine(
      {
        basic: 10000,
        da: 5000,
        hra: 0,
        travel: 0,
        food: 0,
        salesCommission: 0,
        cleaning: 0,
        incentive: 0,
        batta: 0,
        milkUnloading: 0,
        lop: 2000,
        advanceRequest: 0,
        otherDeduction: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: false,
        ptApplicable: false,
      },
      { ...draftPolicy, welfareAmount: 50, ptAmount: 0 },
    )

    expect(result.earnings).toBe(15000)
    expect(result.gross).toBe(13000)
    expect(result.pfBase).toBe(13000)
    expect(result.pf).toBe(roundPayrollAmount(13000 * 0.12, "nearest"))
  })
})

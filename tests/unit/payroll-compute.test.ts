import { describe, expect, it } from "vitest"
import { computePayLine, roundPayrollAmount } from "@/lib/payroll/rules"

/** Policy matching Salary statement 1.4.2026 onwards.xlsx. */
const draftPolicy = {
  pfEmployeeRate: 0.12,
  pfEmployerRate: 0.12,
  pfWageCeiling: 25000,
  esiEmployeeRate: 0.0075,
  esiEmployerRate: 0.0325,
  esiWageCeiling: 21000,
  ptAmount: 125,
  welfareAmount: 50,
  rounding: "nearest" as const,
}

const emptyVars = {
  travel: 0,
  cleaning: 0,
  incentive: 0,
  batta: 0,
  milkUnloading: 0,
  otherDeduction: 0,
}

describe("payroll compute (salary statement)", () => {
  it("rounds statutory amounts like the SQL helper", () => {
    expect(roundPayrollAmount(1800.4, "nearest")).toBe(1800)
    expect(roundPayrollAmount(1800.5, "nearest")).toBe(1801)
    expect(roundPayrollAmount(1800.1, "up")).toBe(1801)
    expect(roundPayrollAmount(1800.9, "down")).toBe(1800)
  })

  it("matches November 2026 Liju PF and net from the salary workbook", () => {
    const result = computePayLine(
      {
        basic: 11907,
        da: 5330,
        hra: 1500,
        food: 10200,
        salesCommission: 20521,
        lop: 0,
        advanceRequest: 60,
        advanceOutstanding: 60,
        pfApplicable: true,
        esiApplicable: false,
        ptApplicable: true,
        employmentType: "permanent",
        ...emptyVars,
      },
      draftPolicy,
    )

    expect(result.tSalary).toBe(49458)
    expect(result.pfBase).toBe(17237)
    expect(result.pf).toBe(2068)
    expect(result.esi).toBe(0)
    expect(result.pt).toBe(125)
    expect(result.welfare).toBe(50)
    expect(result.advance).toBe(60)
    expect(result.net).toBe(47155)
  })

  it("calculates ESI with ROUNDUP and excludes food from ESI CAL", () => {
    const result = computePayLine(
      {
        basic: 10143,
        da: 5330,
        hra: 0,
        food: 9563,
        salesCommission: 7670,
        lop: 0,
        advanceRequest: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: true,
        ptApplicable: true,
        employmentType: "permanent",
        ...emptyVars,
      },
      draftPolicy,
    )

    expect(result.esiBase).toBe(23143)
    expect(result.esi).toBe(174)
    expect(result.pfBase).toBe(15473)
    expect(result.pf).toBe(1857)
  })

  it("skips PF, ESI, P. Tax and welfare for temporary employees", () => {
    const result = computePayLine(
      {
        basic: 9750,
        da: 0,
        hra: 0,
        food: 0,
        salesCommission: 0,
        lop: 0,
        advanceRequest: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: true,
        ptApplicable: true,
        employmentType: "temporary",
        ...emptyVars,
      },
      draftPolicy,
    )

    expect(result.pf).toBe(0)
    expect(result.esi).toBe(0)
    expect(result.pt).toBe(0)
    expect(result.welfare).toBe(0)
    expect(result.net).toBe(9750)
  })

  it("caps PF CAL at the workbook ceiling", () => {
    const result = computePayLine(
      {
        basic: 24658,
        da: 5330,
        hra: 6500,
        food: 0,
        salesCommission: 2808,
        lop: 0,
        advanceRequest: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: false,
        ptApplicable: true,
        employmentType: "permanent",
        ...emptyVars,
      },
      draftPolicy,
    )

    expect(result.pfBase).toBe(25000)
    expect(result.pf).toBe(3000)
  })

  it("subtracts LOP from T Salary before statutory bases", () => {
    const result = computePayLine(
      {
        basic: 10000,
        da: 5000,
        hra: 0,
        food: 0,
        salesCommission: 0,
        lop: 2000,
        advanceRequest: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: false,
        ptApplicable: false,
        employmentType: "permanent",
        ...emptyVars,
      },
      { ...draftPolicy, welfareAmount: 50, ptAmount: 0 },
    )

    expect(result.tSalary).toBe(15000)
    expect(result.gross).toBe(13000)
    expect(result.pfBase).toBe(13000)
    expect(result.pf).toBe(roundPayrollAmount(13000 * 0.12, "nearest"))
  })

  it("keeps ESI above the old 21000 ceiling when the employee is ESI-applicable", () => {
    const result = computePayLine(
      {
        basic: 10143,
        da: 5330,
        hra: 0,
        food: 9563,
        salesCommission: 7670,
        lop: 0,
        advanceRequest: 0,
        advanceOutstanding: 0,
        pfApplicable: true,
        esiApplicable: true,
        ptApplicable: true,
        employmentType: "permanent",
        ...emptyVars,
      },
      draftPolicy,
    )

    expect(result.esiBase).toBeGreaterThan(21000)
    expect(result.esi).toBe(174)
  })
})

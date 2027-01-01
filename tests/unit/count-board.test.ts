import { describe, expect, it } from "vitest"
import type { VerificationDetail, VerificationLine } from "@/lib/verification/api"
import {
  buildCountBoard,
  closureFindings,
  formatBusinessDate,
  lineStep,
  nextPendingCrate,
  otherBlockers,
  planSlot,
  varianceLabel,
} from "@/lib/verification/count-board"
import type { VerificationStatus } from "@/lib/verification/rules"
import { MILK_GODOWN_PLAN } from "@/lib/warehouse/floor-plan"

function line(crate: string, values: Partial<VerificationLine> = {}) {
  return {
    id: `line-${crate}`,
    crate_id: crate,
    crate_code: crate,
    expected_cases: 10,
    counted_cases: null,
    recount_cases: null,
    recount_requested: false,
    movement_ids: [],
    acknowledged_ledger_ids: [],
    variance_reason_code: null,
    reviewed_at: null,
    final_variance_cases: null,
    ...values,
  } as unknown as VerificationLine
}

function board(
  scopes: [zone: string, crate: string][],
  lines: VerificationLine[],
  status: VerificationStatus = "counting",
) {
  return buildCountBoard(
    {
      verification: { status },
      scopes: scopes.map(([zone, crate]) => ({
        id: `scope-${crate}`,
        crate_id: crate,
        crate_code: crate,
        zone_code: zone,
      })) as unknown as VerificationDetail["scopes"],
      lines,
    },
    MILK_GODOWN_PLAN,
  )
}

describe("lineStep", () => {
  it("walks count, recount, reason and done", () => {
    expect(lineStep(line("A-01"), "counting")).toBe("count")
    expect(lineStep(line("A-01", { counted_cases: 10 }), "counting")).toBe("done")
    expect(lineStep(line("A-01", { counted_cases: 8 }), "counting")).toBe("recount")
    expect(lineStep(line("A-01", { counted_cases: 8, recount_cases: 10 }), "counting")).toBe("done")
    const short = { counted_cases: 8, recount_cases: 8 }
    expect(lineStep(line("A-01", short), "counting")).toBe("reason")
    expect(
      lineStep(line("A-01", { ...short, variance_reason_code: "other" }), "counting"),
    ).toBe("done")
  })

  it("asks for a review once the count is sent in", () => {
    const short = { counted_cases: 8, recount_cases: 8, variance_reason_code: "other" as const }
    expect(lineStep(line("A-01", short), "submitted")).toBe("review")
    expect(
      lineStep(line("A-01", { ...short, reviewed_at: "2026-12-31T00:00:00Z" }), "review"),
    ).toBe("done")
    expect(lineStep(line("A-01", { counted_cases: 10 }), "submitted")).toBe("done")
  })

  it("asks for a recount when the reviewer returned the line", () => {
    expect(
      lineStep(line("A-01", { counted_cases: 10, recount_requested: true }), "recount"),
    ).toBe("recount")
  })
})

describe("buildCountBoard", () => {
  const scopes: [string, string][] = [
    ["R", "R-A1"],
    ["B", "B-01"],
    ["A", "A-02"],
    ["A", "A-01"],
    ["A", "A-03"],
  ]

  it("counts progress from crates with stock only", () => {
    const result = board(scopes, [line("A-01", { counted_cases: 10 }), line("B-01")])
    expect(result.withStock).toBe(2)
    expect(result.finished).toBe(1)
    expect(result.todo).toEqual({ count: 1, recount: 0, reason: 0, review: 0 })
  })

  it("orders zones first and the rack last, and never drops a crate without a place", () => {
    const result = board([...scopes, ["QRN", "QRN-01"]], [])
    expect(result.crates.map((crate) => crate.id)).toEqual([
      "A-01",
      "A-02",
      "A-03",
      "B-01",
      "R-A1",
      "QRN-01",
    ])
    expect(result.zones.at(-1)?.kind).toBe("off-plan")
  })

  it("shows the most urgent step of a crate", () => {
    const result = board(
      [["A", "A-01"]],
      [
        line("A-01", { id: "one", counted_cases: 8 }),
        line("A-01", { id: "two", counted_cases: null }),
      ],
    )
    expect(result.crates[0]?.state).toBe("count")
  })

  it("moves to the next pending crate and wraps round", () => {
    const result = board(scopes, [
      line("A-01"),
      line("A-02", { counted_cases: 10 }),
      line("B-01"),
    ])
    expect(nextPendingCrate(result, "A-01")?.id).toBe("B-01")
    expect(nextPendingCrate(result, "B-01")?.id).toBe("A-01")
    expect(nextPendingCrate(board(scopes, []), null)).toBeNull()
  })
})

describe("count wording", () => {
  it("places crates on the plan by code", () => {
    expect(planSlot(MILK_GODOWN_PLAN, "A", "A-01")).toMatchObject({ kind: "floor", zoneKey: "A" })
    expect(planSlot(MILK_GODOWN_PLAN, "QRN", "QRN-01")).toMatchObject({
      kind: "off-plan",
      place: null,
    })
  })

  it("reads plainly", () => {
    expect(varianceLabel(-3)).toBe("3 short")
    expect(varianceLabel(2)).toBe("2 extra")
    expect(varianceLabel(0)).toBe("Matched")
    expect(formatBusinessDate("2026-12-29")).toBe("29 Dec 2026")
    expect(otherBlockers(["count is missing", "something new"])).toEqual(["something new"])
  })

  it("keeps a case difference and a found product for the closed count", () => {
    const findings = closureFindings([
      line("A-01", {
        product_name: "Tea",
        sku: "TEA",
        expected_cases: 10,
        counted_cases: 8,
        recount_cases: 8,
      }),
      line("A-02", {
        id: "found-oil",
        product_name: "Oil",
        sku: "OIL",
        expected_cases: 0,
        counted_cases: 3,
        recount_cases: 3,
      }),
      line("A-03", {
        product_name: "Soap",
        sku: "SOAP",
        expected_cases: 4,
        counted_cases: 4,
      }),
    ])
    expect(findings).toEqual([
      expect.objectContaining({
        crateCode: "A-01",
        productName: "Tea",
        variance: -2,
        found: false,
      }),
      expect.objectContaining({
        crateCode: "A-02",
        productName: "Oil",
        countedCases: 3,
        found: true,
      }),
    ])
  })
})

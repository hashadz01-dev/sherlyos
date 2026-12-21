import { describe, expect, it } from "vitest"
import {
  formatGodownLabel,
  formatStorageLocationCode,
  isNumberedGodownLabel,
} from "@/lib/warehouse/labels"
import { readableSiteLabel } from "@/lib/orders/verification"
import {
  MISSING_GODOWN_ASSIGNMENT_MESSAGE,
  missingSiteAssignmentMessage,
} from "@/lib/access/godown-scope"

describe("formatGodownLabel", () => {
  it("turns gd_n codes into Godown n", () => {
    expect(formatGodownLabel({ code: "gd_1" })).toBe("Godown 1")
    expect(formatGodownLabel({ code: "gd_7", name: "Godown-7" })).toBe(
      "Godown 7 (Reserved)",
    )
  })

  it("normalizes Godown-n titles when the code is missing", () => {
    expect(formatGodownLabel({ name: "Godown-3" })).toBe("Godown 3")
    expect(formatGodownLabel({ name: "godown_2" })).toBe("Godown 2")
    expect(formatGodownLabel({ name: "Godown-7" })).toBe("Godown 7 (Reserved)")
    expect(formatGodownLabel({ name: "Godown 7 (Reserved)" })).toBe(
      "Godown 7 (Reserved)",
    )
  })

  it("keeps custom warehouse names that are not numbered godown labels", () => {
    expect(
      formatGodownLabel({ code: "main", name: "Central warehouse" }),
    ).toBe("Central warehouse")
  })

  it("recognizes numbered godown labels", () => {
    expect(isNumberedGodownLabel("gd_1")).toBe(true)
    expect(isNumberedGodownLabel("Godown-1")).toBe(true)
    expect(isNumberedGodownLabel("Central warehouse")).toBe(false)
  })
})

describe("formatStorageLocationCode", () => {
  it("joins godown, zone, and crate into one location code", () => {
    expect(
      formatStorageLocationCode({
        godown_code: "gd_1",
        godown_name: "Godown-1",
        zone_code: "C",
        zone_name: "Zone C",
        crate_code: "C-02",
        crate_name: "Crate 02",
      }),
    ).toBe("G1-C-C-02")
    expect(
      formatStorageLocationCode({
        godown_code: "gd_2",
        zone_code: "A",
        crate_code: "A-01",
      }),
    ).toBe("G2-A-A-01")
  })
})

describe("readableSiteLabel godown titles", () => {
  it("shows Godown 1 instead of Godown-1", () => {
    expect(readableSiteLabel("Godown-1", "Godown")).toBe("Godown 1")
    expect(readableSiteLabel("gd_2", "Godown")).toBe("Godown 2")
  })
})

describe("missing godown assignment copy", () => {
  it("uses the spaced Godown 1 wording", () => {
    expect(MISSING_GODOWN_ASSIGNMENT_MESSAGE).toContain("Godown 1")
    expect(missingSiteAssignmentMessage("Godown-1")).toContain("Godown 1")
    expect(missingSiteAssignmentMessage("gd_1")).toContain("Godown 1")
  })
})

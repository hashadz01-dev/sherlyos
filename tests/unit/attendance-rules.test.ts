import { describe, expect, it } from "vitest"
import {
  DEEP_SYNC_DAYS,
  dayStatus,
  formatIstTime,
  istDateKey,
} from "../../src/lib/attendance/rules"

describe("istDateKey", () => {
  it("uses the IST calendar day, not the UTC day", () => {
    // 19:00 UTC on 4 Dec is 00:30 IST on 5 Dec
    expect(istDateKey(new Date("2026-12-04T19:00:00Z"))).toBe("2026-12-05")
  })

  it("keeps the same day before IST midnight", () => {
    expect(istDateKey(new Date("2026-12-04T10:00:00Z"))).toBe("2026-12-04")
  })
})

describe("formatIstTime", () => {
  it("shows a dash when there is no punch", () => {
    expect(formatIstTime(null)).toBe("—")
  })

  it("converts a UTC punch to IST", () => {
    // 08:42 UTC is 14:12 IST
    expect(formatIstTime("2026-12-04T08:42:26+00:00")).toContain("02:12")
  })
})

describe("dayStatus", () => {
  it("flags a day with no punch", () => {
    expect(dayStatus(0)).toEqual({ label: "No punch", needsAttention: true })
  })

  it("flags a single punch as a missing out punch", () => {
    expect(dayStatus(1)).toEqual({ label: "Missing out punch", needsAttention: true })
  })

  it("treats two or more punches as complete", () => {
    expect(dayStatus(2)).toEqual({ label: "Complete", needsAttention: false })
    expect(dayStatus(4)).toEqual({ label: "Complete", needsAttention: false })
  })
})

describe("DEEP_SYNC_DAYS", () => {
  it("matches the function's 60-day limit", () => {
    expect(DEEP_SYNC_DAYS).toBe(60)
  })
})

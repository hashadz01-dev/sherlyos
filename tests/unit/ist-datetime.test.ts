import { describe, expect, it } from "vitest"
import { formatIst, formatIstDate } from "@/lib/datetime/ist"

describe("formatIst", () => {
  it("shows a dash when the timestamp is missing or invalid", () => {
    expect(formatIst(null)).toBe("—")
    expect(formatIst(undefined)).toBe("—")
    expect(formatIst("")).toBe("—")
    expect(formatIst("not-a-date")).toBe("—")
  })

  it("shows afternoon and morning times on a 12-hour clock", () => {
    // 15:10 UTC is 20:40 IST.
    expect(formatIst("2026-12-27T15:10:00.000Z")).toBe("27 Dec 2026, 8:40 PM IST")
    // 05:18 UTC is 10:48 IST.
    expect(formatIst("2026-12-04T05:18:00.000Z")).toBe("4 Dec 2026, 10:48 AM IST")
  })

  it("keeps midnight and noon on the 12-hour clock", () => {
    // 18:30 UTC on 4 Dec is midnight IST on 5 Dec.
    expect(formatIst("2026-12-04T18:30:00.000Z")).toBe("5 Dec 2026, 12:00 AM IST")
    // 06:30 UTC is noon IST.
    expect(formatIst("2026-12-04T06:30:00.000Z")).toBe("4 Dec 2026, 12:00 PM IST")
  })

  it("treats a zoneless database timestamp as UTC before converting to IST", () => {
    expect(formatIst("2026-12-27 15:10:00")).toBe("27 Dec 2026, 8:40 PM IST")
  })
})

describe("formatIstDate", () => {
  it("keeps the IST calendar day and does not add a clock", () => {
    expect(formatIstDate("2026-12-27T15:10:00.000Z")).toBe("2026-12-27")
  })
})

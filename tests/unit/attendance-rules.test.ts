import { describe, expect, it } from "vitest"
import {
  DEEP_SYNC_DAYS,
  DEFAULT_SHIFT_END,
  VALID_OUT_BEFORE_SHIFT_END_MINUTES,
  dayOutPunchAt,
  dayStatus,
  formatIstTime,
  isPunchInDevice,
  isValidShiftOutPunch,
  istDateKey,
  istWallClockToUtcMs,
  shiftEndUtcMs,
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

describe("dayStatus / valid out window", () => {
  const workDate = "2026-12-15"
  // Mid-shift: 10:00 IST
  const midShift = new Date(istWallClockToUtcMs(workDate, "10:00"))
  // After default 17:00 end
  const afterShift = new Date(istWallClockToUtcMs(workDate, "18:00"))

  it("flags no punch as pending punch-in", () => {
    expect(
      dayStatus({ punchCount: 0, workDate, now: midShift }),
    ).toMatchObject({
      label: "Pending punch-in",
      needsAttention: true,
      hasValidOut: false,
    })
  })

  it("shows waiting for punch-out mid-shift with a single in punch", () => {
    expect(
      dayStatus({
        punchCount: 1,
        lastPunchAt: "2026-12-15T03:00:00+00:00", // 08:30 IST
        workDate,
        shiftEnd: DEFAULT_SHIFT_END,
        now: midShift,
      }),
    ).toMatchObject({
      label: "Waiting for punch-out",
      needsAttention: false,
      hasValidOut: false,
    })
  })

  it("does not treat an early double punch-in as Complete", () => {
    // Same morning timestamp twice (repeated punch-in) — not in the out window
    const early = "2026-12-15T03:00:00+00:00" // 08:30 IST
    expect(
      isValidShiftOutPunch({
        punchCount: 2,
        lastPunchAt: early,
        workDate,
        shiftEnd: "17:00",
      }),
    ).toBe(false)

    expect(
      dayStatus({
        punchCount: 2,
        lastPunchAt: early,
        workDate,
        shiftEnd: "17:00",
        now: midShift,
      }),
    ).toMatchObject({
      label: "Waiting for punch-out",
      needsAttention: false,
      hasValidOut: false,
    })

    expect(
      dayOutPunchAt({
        punchCount: 2,
        lastPunchAt: early,
        workDate,
        shiftEnd: "17:00",
      }),
    ).toBeNull()
  })

  it("marks Complete when last punch is within 1 hour before shift end", () => {
    // 16:15 IST with 17:00 end — inside VALID_OUT_BEFORE_SHIFT_END_MINUTES
    const late = "2026-12-15T10:45:00+00:00"
    expect(VALID_OUT_BEFORE_SHIFT_END_MINUTES).toBe(60)
    expect(
      isValidShiftOutPunch({
        punchCount: 2,
        firstPunchAt: "2026-12-30T03:10:00.000Z",
        lastPunchAt: "2026-12-30T09:40:00.000Z",
        allowEarlyOut: true,
        workDate: "2026-12-30",
        shiftStart: "08:30",
        shiftEnd: "17:30",
      }),
    ).toBe(true)
    expect(
      dayStatus({
        punchCount: 2,
        lastPunchAt: late,
        workDate,
        shiftStart: "09:00",
        shiftEnd: "17:00",
        now: afterShift,
      }),
    ).toMatchObject({
      label: "Complete",
      needsAttention: false,
      hasValidOut: true,
    })
    expect(
      dayOutPunchAt({
        punchCount: 2,
        lastPunchAt: late,
        workDate,
        shiftEnd: "17:00",
      }),
    ).toBe(late)
  })

  it("marks Missing out punch after shift end without a valid out", () => {
    expect(
      dayStatus({
        punchCount: 1,
        lastPunchAt: "2026-12-15T03:00:00+00:00",
        workDate,
        shiftEnd: "17:00",
        now: afterShift,
      }),
    ).toMatchObject({
      label: "Missing out punch",
      needsAttention: true,
      hasValidOut: false,
    })

    expect(
      dayStatus({
        punchCount: 2,
        lastPunchAt: "2026-12-15T03:00:00+00:00",
        workDate,
        shiftEnd: "17:00",
        now: afterShift,
      }),
    ).toMatchObject({
      label: "Missing out punch",
      needsAttention: true,
      hasValidOut: false,
    })
  })

  it("places overnight shift end on the next IST day", () => {
    // Night shift 22:00 → 06:00; end is 2026-12-16 06:00 IST
    const endMs = shiftEndUtcMs(workDate, "22:00", "06:00")
    expect(endMs).toBe(istWallClockToUtcMs("2026-12-16", "06:00"))
    expect(
      isValidShiftOutPunch({
        punchCount: 2,
        lastPunchAt: "2026-12-16T00:10:00+00:00", // 05:40 IST
        workDate,
        shiftStart: "22:00",
        shiftEnd: "06:00",
      }),
    ).toBe(true)
  })
})

describe("DEEP_SYNC_DAYS", () => {
  it("matches the function's 60-day limit", () => {
    expect(DEEP_SYNC_DAYS).toBe(60)
  })
})

describe("isPunchInDevice", () => {
  it("keeps Office and Godown and drops the manual correction serial", () => {
    expect(isPunchInDevice("PGG2241300249")).toBe(true)
    expect(isPunchInDevice("PGG2241300252")).toBe(true)
    expect(isPunchInDevice("MANUAL")).toBe(false)
    expect(isPunchInDevice("DELIVERY-ATTENDANCE")).toBe(false)
  })
})

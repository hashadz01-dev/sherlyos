import { describe, expect, it } from "vitest"
import {
  classifyDelayBand,
  classifyPunchDay,
  DEFAULT_ATTENDANCE_MERCY_RULES,
} from "@/lib/attendance/mercy-rules"
import { classifyStaffMonth } from "@/lib/attendance/staff-calendar"

const rules = DEFAULT_ATTENDANCE_MERCY_RULES

function punch(workDate: string, inTime: string, outTime: string) {
  return {
    first_punch_at: `${workDate}T${inTime}:00+05:30`,
    last_punch_at: `${workDate}T${outTime}:00+05:30`,
    punch_count: 2,
  }
}

describe("mercy delay bands", () => {
  it("uses a mercy for a delay inside 15 minutes while allowance remains", () => {
    expect(classifyDelayBand(10 * 60 * 1000, rules, 2)).toEqual({
      band: "mercy",
      merciesLeft: 1,
    })
  })

  it("turns the same short delay into half LOP after mercies are gone", () => {
    expect(classifyDelayBand(10 * 60 * 1000, rules, 0).band).toBe("half_lop")
  })

  it("uses half LOP inside the extra window and full LOP after it", () => {
    expect(classifyDelayBand(20 * 60 * 1000, rules, 2).band).toBe("half_lop")
    expect(classifyDelayBand(31 * 60 * 1000, rules, 2).band).toBe("lop")
  })
})

describe("punch day outcomes", () => {
  it("marks a missing evening punch-out as half LOP", () => {
    const result = classifyPunchDay({
      workDate: "2026-12-08",
      todayKey: "2026-12-15",
      punch: {
        first_punch_at: "2026-12-08T08:30:00+05:30",
        last_punch_at: "2026-12-08T08:30:00+05:30",
        punch_count: 1,
      },
      rules,
      merciesLeft: 2,
    })
    expect(result.band).toBe("half_lop")
  })

  it("accepts a Driver Out before the office punch-out window", () => {
    const result = classifyPunchDay({
      workDate: "2026-12-08",
      todayKey: "2026-12-15",
      punch: punch("2026-12-08", "08:30", "15:10"),
      allowEarlyOut: true,
      rules,
      merciesLeft: 2,
    })
    expect(result.band).toBe("ok")
  })
})

describe("monthly mercy calendar", () => {
  it("keeps the first two short delays present, then half LOP on the third", () => {
    const punches = new Map([
      ["2026-12-01", punch("2026-12-01", "08:40", "17:30")],
      ["2026-12-02", punch("2026-12-02", "08:30", "17:20")],
      ["2026-12-03", punch("2026-12-03", "08:42", "17:30")],
    ])
    const views = classifyStaffMonth({
      dateKeys: ["2026-12-01", "2026-12-02", "2026-12-03"],
      todayKey: "2026-12-15",
      punches,
      holidays: [],
      leaveApplications: [],
      shiftStart: "08:30",
      shiftEnd: "17:30",
      rules,
      now: new Date("2026-12-15T12:00:00+05:30"),
    })
    expect(views.get("2026-12-01")?.kind).toBe("present")
    expect(views.get("2026-12-02")?.kind).toBe("present")
    expect(views.get("2026-12-03")?.kind).toBe("half_lop")
  })

  it("marks a past day with no punch as full LOP", () => {
    const views = classifyStaffMonth({
      dateKeys: ["2026-12-04"],
      todayKey: "2026-12-15",
      punches: new Map(),
      holidays: [],
      leaveApplications: [],
      rules,
    })
    expect(views.get("2026-12-04")?.kind).toBe("lop")
  })
})

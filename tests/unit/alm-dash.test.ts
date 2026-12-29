import { describe, expect, it } from "vitest"
import {
  buildAlmDashKpis,
  buildPunchInSeries,
  buildStatusMix,
  formatPunchInAxis,
  formatPunchInTick,
  istPunchInMinutes,
  punchInAxisScale,
} from "@/lib/attendance/alm-dash"
import type { StaffDayView } from "@/lib/attendance/staff-calendar"
import { findNavigationItem, navigationItems } from "@/app/navigation"

function day(partial: Partial<StaffDayView> & Pick<StaffDayView, "dateKey" | "kind">): StaffDayView {
  return {
    label: "",
    inTime: null,
    outTime: null,
    holidayName: null,
    ...partial,
  }
}

describe("ALM Dash metrics", () => {
  it("counts present, LOP, and leave from classified days", () => {
    const kpis = buildAlmDashKpis([
      day({ dateKey: "2026-12-01", kind: "present" }),
      day({ dateKey: "2026-12-02", kind: "half_lop" }),
      day({ dateKey: "2026-12-03", kind: "lop" }),
      day({ dateKey: "2026-12-04", kind: "leave" }),
      day({ dateKey: "2026-12-05", kind: "leave_pending" }),
    ])
    expect(kpis).toEqual({
      present: 1,
      halfLop: 1,
      lop: 1,
      leave: 1,
      pendingLeaveDays: 1,
    })
    expect(buildStatusMix(kpis).map((row) => row.days)).toEqual([1, 1, 1, 1])
  })

  it("plots IST punch-in minutes and leaves missing days empty", () => {
    expect(istPunchInMinutes("2026-12-01T03:02:00.000Z")).toBe(8 * 60 + 32)
    expect(formatPunchInAxis(8 * 60 + 32)).toBe("8:32 AM")
    // Nice ticks past midnight must stay on the next-morning clock, not flip to PM.
    expect(formatPunchInAxis(25 * 60)).toBe("1:00 AM")
    expect(formatPunchInAxis(24 * 60)).toBe("12:00 AM")
    expect(formatPunchInTick(22 * 60)).toBe("10 PM")
    expect(formatPunchInTick(8 * 60 + 32)).toBe("8:32 AM")
    const series = buildPunchInSeries(
      [
        day({ dateKey: "2026-12-01", kind: "present" }),
        day({ dateKey: "2026-12-02", kind: "lop" }),
        day({ dateKey: "2026-12-31", kind: "future" }),
      ],
      new Map([["2026-12-01", { first_punch_at: "2026-12-01T03:02:00.000Z" }]]),
    )
    expect(series).toHaveLength(2)
    expect(series[0]?.punchInMinutes).toBe(8 * 60 + 32)
    expect(series[1]?.punchInMinutes).toBeNull()
    const scale = punchInAxisScale(series)
    expect(scale.domain[0]).toBeGreaterThanOrEqual(0)
    expect(scale.domain[1]).toBeLessThan(24 * 60)
    expect(scale.ticks[0]).toBe(scale.domain[0])
    expect(scale.ticks.at(-1)).toBe(scale.domain[1])
  })

  it("registers ALM Dash in the sidebar", () => {
    const item = navigationItems.find((row) => row.to === "/alm/dash")
    expect(item?.label).toBe("ALM Dash")
    expect(item?.hideInSidebar).toBeFalsy()
    expect(findNavigationItem("/alm/dash")?.title).toBe("ALM Dash")
    const sidebar = navigationItems.filter((row) => row.group === "ALM" && !row.hideInSidebar)
    expect(sidebar.findIndex((row) => row.to === "/alm/dash")).toBeLessThan(
      sidebar.findIndex((row) => row.to === "/alm/leave"),
    )
  })
})

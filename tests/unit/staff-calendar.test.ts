import { describe, expect, it } from "vitest"
import {
  classifyStaffDay,
  classifyStaffMonth,
  countPresentDays,
} from "@/lib/attendance/staff-calendar"
import { buildMonthGrid, shiftMonth } from "@/lib/leave/calendar-grid"
import type { Holiday, LeaveApplication } from "@/lib/leave/api"
import { findNavigationItem } from "@/app/navigation"

const holidays: Holiday[] = [
  {
    id: "h1",
    year: 2026,
    starts_on: "2026-12-25",
    ends_on: "2026-12-25",
    name: "Christmas",
    office_working: false,
    notes: null,
    created_by: null,
    created_at: "",
    updated_at: "",
  },
]

const leave: LeaveApplication[] = [
  {
    id: "l1",
    employee_id: "e1",
    leave_type: "casual",
    from_date: "2026-12-10",
    to_date: "2026-12-10",
    days: 1,
    reason: "personal",
    status: "pending",
    created_by: null,
    created_at: "",
    updated_at: "",
  },
]

describe("calendar grid", () => {
  it("builds a Sunday-start December 2026 grid", () => {
    const cells = buildMonthGrid(2026, 12)
    // 1 Dec 2026 is Tuesday → two leading pads (Sun, Mon)
    expect(cells[0]?.dateKey).toBeNull()
    expect(cells[2]?.dateKey).toBe("2026-12-01")
    expect(cells.filter((cell) => cell.dateKey).at(-1)?.dateKey).toBe("2026-12-31")
  })

  it("shifts months across year boundaries", () => {
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 })
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 })
  })
})

describe("staff day classification", () => {
  it("marks Sundays as off and closed holidays as holiday", () => {
    expect(
      classifyStaffDay({
        dateKey: "2026-12-06",
        todayKey: "2026-12-15",
        punch: null,
        holidays,
        leaveApplications: [],
      }).kind,
    ).toBe("off")
    expect(
      classifyStaffDay({
        dateKey: "2026-12-25",
        todayKey: "2026-12-15",
        punch: null,
        holidays,
        leaveApplications: [],
      }).kind,
    ).toBe("holiday")
  })

  it("prefers pending leave over LOP, and punches as present", () => {
    expect(
      classifyStaffDay({
        dateKey: "2026-12-10",
        todayKey: "2026-12-15",
        punch: null,
        holidays,
        leaveApplications: leave,
      }).kind,
    ).toBe("leave_pending")
    expect(
      classifyStaffDay({
        dateKey: "2026-12-08",
        todayKey: "2026-12-15",
        punch: {
          first_punch_at: "2026-12-08T03:00:00Z",
          last_punch_at: "2026-12-08T12:00:00Z",
          punch_count: 2,
        },
        holidays,
        leaveApplications: [],
      }).kind,
    ).toBe("present")
    expect(
      classifyStaffDay({
        dateKey: "2026-12-05",
        todayKey: "2026-12-15",
        punch: null,
        holidays,
        leaveApplications: [],
      }).kind,
    ).toBe("lop")
  })

  it("keeps a repeated morning punch-in as In and leaves Out blank", () => {
    const view = classifyStaffDay({
      dateKey: "2026-12-12",
      todayKey: "2026-12-23",
      punch: {
        first_punch_at: "2026-12-12T08:18:16+05:30",
        last_punch_at: "2026-12-12T08:18:31+05:30",
        punch_count: 3,
      },
      holidays: [],
      leaveApplications: [],
      shiftStart: "08:30",
      shiftEnd: "17:30",
    })
    expect(view.inTime).toContain("08:18")
    expect(view.outTime).toBeNull()
  })

  it("shows Out only for a same-day punch in the shift-end window", () => {
    const view = classifyStaffDay({
      dateKey: "2026-12-12",
      todayKey: "2026-12-23",
      punch: {
        first_punch_at: "2026-12-12T08:18:43+05:30",
        last_punch_at: "2026-12-12T17:17:37+05:30",
        punch_count: 2,
      },
      holidays: [],
      leaveApplications: [],
      shiftStart: "08:30",
      shiftEnd: "17:30",
    })
    expect(view.inTime).toContain("08:18")
    expect(view.outTime).toContain("05:17")
  })

  it("does not carry the next day's punch-in onto the previous day", () => {
    const views = classifyStaffMonth({
      dateKeys: ["2026-12-11", "2026-12-12"],
      todayKey: "2026-12-23",
      punches: new Map([
        [
          "2026-12-11",
          {
            first_punch_at: "2026-12-11T08:23:32+05:30",
            last_punch_at: "2026-12-11T08:23:32+05:30",
            punch_count: 1,
          },
        ],
        [
          "2026-12-12",
          {
            first_punch_at: "2026-12-12T08:18:16+05:30",
            last_punch_at: "2026-12-12T08:18:31+05:30",
            punch_count: 3,
          },
        ],
      ]),
      holidays: [],
      leaveApplications: [],
      shiftStart: "08:30",
      shiftEnd: "17:30",
      now: new Date("2026-12-23T12:00:00+05:30"),
    })
    expect(views.get("2026-12-11")?.inTime).toContain("08:23")
    expect(views.get("2026-12-11")?.outTime).toBeNull()
    expect(views.get("2026-12-12")?.inTime).toContain("08:18")
    expect(views.get("2026-12-12")?.outTime).toBeNull()
    expect(views.get("2026-12-11")?.kind).toBe("half_lop")
    expect(views.get("2026-12-12")?.kind).toBe("half_lop")
  })

  it("counts present days only", () => {
    const days = [
      classifyStaffDay({
        dateKey: "2026-12-08",
        todayKey: "2026-12-15",
        punch: {
          first_punch_at: "2026-12-08T03:00:00Z",
          last_punch_at: "2026-12-08T12:00:00Z",
          punch_count: 2,
        },
        holidays: [],
        leaveApplications: [],
      }),
      classifyStaffDay({
        dateKey: "2026-12-05",
        todayKey: "2026-12-15",
        punch: null,
        holidays: [],
        leaveApplications: [],
      }),
    ]
    expect(countPresentDays(days)).toBe(1)
  })
})

describe("staff calendar navigation", () => {
  it("registers Staff calendar under ALM with attendance.read", () => {
    const item = findNavigationItem("/alm/staff-calendar")
    expect(item?.label).toBe("Staff calendar")
    expect(item?.permission).toBe("attendance.read")
    expect(item?.group).toBe("ALM")
  })
})

describe("ALM profile navigation", () => {
  it("keeps Profile routable and off the ALM sidebar", () => {
    const item = findNavigationItem("/alm/profile")
    expect(item?.label).toBe("Profile")
    expect(item?.group).toBe("ALM")
    expect(item?.hideInSidebar).toBe(true)
    expect(item?.anyPermissions).toEqual(
      expect.arrayContaining(["leave.read", "leave.apply", "attendance.read"]),
    )
  })
})

import { describe, expect, it } from "vitest"
import type { DeviceUserDaily } from "@/lib/attendance/api"
import {
  buildOverviewKpis,
  buildTrendSeries,
  findHolidayCoveringDate,
  formatHolidayBannerDate,
  godownHolidayBannerText,
  isAttendanceExpectedDay,
  isGodownPunchDevice,
  isIstSunday,
  listIstDateKeys,
  mergeDeviceUserDailyByPerson,
  monthStartIstDateKey,
  punchDeviceLabel,
  shiftIstDateKey,
} from "@/lib/attendance/overview"
import type { EmployeeDirectoryRow } from "@/lib/employees/api"
import type { Holiday } from "@/lib/leave/api"

function employee(
  partial: Partial<EmployeeDirectoryRow> & Pick<EmployeeDirectoryRow, "id" | "full_name">,
): EmployeeDirectoryRow {
  return {
    employee_code: "E-1",
    designation: "Helper",
    designation_source: null,
    employment_type: "permanent",
    status: "active",
    department: null,
    phone: null,
    email: null,
    branch_id: null,
    branch_code: null,
    branch_name: null,
    auth_user_id: null,
    login_linked: false,
    date_of_joining: null,
    photo_path: null,
    is_immigrant_worker: false,
    ...partial,
  }
}

function punch(
  partial: Partial<DeviceUserDaily> & Pick<DeviceUserDaily, "device_user_id">,
): DeviceUserDaily {
  return {
    device_serial: "D1",
    work_date: "2026-12-10",
    punch_count: 2,
    first_punch_at: "2026-12-10T03:30:00Z",
    last_punch_at: "2026-12-10T12:00:00Z",
    employee_id: null,
    ...partial,
  }
}

describe("ALM overview aggregations", () => {
  it("shifts IST date keys by whole days", () => {
    expect(shiftIstDateKey("2026-12-10", -1)).toBe("2026-12-09")
    expect(listIstDateKeys("2026-12-08", "2026-12-10")).toEqual([
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ])
  })

  it("counts present from mapped punches and pending from active staff", () => {
    const staff = [
      employee({ id: "a", full_name: "A", employee_code: "A" }),
      employee({ id: "b", full_name: "B", employee_code: "B" }),
      employee({
        id: "c",
        full_name: "C",
        employee_code: "C",
        employment_type: "contract",
      }),
    ]
    const day = [
      punch({ device_user_id: "1", employee_id: "a", punch_count: 2 }),
      punch({ device_user_id: "2", employee_id: "b", punch_count: 1 }),
    ]

    const kpis = buildOverviewKpis(staff, day, "all")
    expect(kpis.activeStaff).toBe(3)
    expect(kpis.present).toBe(2)
    expect(kpis.pendingPunch).toBe(1)
    expect(kpis.dailyIdle).toBe(1)
    expect(kpis.contractIdle).toBe(1)
    expect(kpis.lop).toBe(0)
    expect(kpis.halfLop).toBe(0)
  })

  it("treats a Godown-only punch as Present (either device clears Pending punch)", () => {
    const staff = [
      employee({ id: "a", full_name: "A", employee_code: "A" }),
      employee({ id: "b", full_name: "B", employee_code: "B" }),
    ]
    // B punched only on the Godown device — still company Present.
    const mergedDay = mergeDeviceUserDailyByPerson([
      punch({
        device_user_id: "1",
        employee_id: "a",
        device_serial: "OFFICE-1",
        punch_count: 2,
      }),
      punch({
        device_user_id: "2",
        employee_id: "b",
        device_serial: "GODOWN-1",
        punch_count: 2,
      }),
    ])
    const kpis = buildOverviewKpis(staff, mergedDay, "all")
    expect(kpis.present).toBe(2)
    expect(kpis.pendingPunch).toBe(0)
  })

  it("labels Office and Godown punch-in devices", () => {
    expect(punchDeviceLabel("OFFICE", "Office")).toBe("Office Punch-in device")
    expect(punchDeviceLabel("GODOWN", "Godown")).toBe("Godown Punch-in device")
  })

  it("formats the godown holiday banner for a covering holiday", () => {
    const holiday: Holiday = {
      id: "h1",
      year: 2026,
      name: "Company Holiday",
      starts_on: "2026-12-11",
      ends_on: "2026-12-11",
      office_working: true,
      notes: null,
      created_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }

    expect(formatHolidayBannerDate("2026-12-11")).toBe("11/12/2026")
    expect(findHolidayCoveringDate([holiday], "2026-12-11")).toEqual(holiday)
    expect(findHolidayCoveringDate([holiday], "2026-12-10")).toBeNull()
    expect(godownHolidayBannerText("2026-12-11", holiday)).toBe(
      "Today 11/12/2026 is a holiday for the godown (Company Holiday). Attendance is not tracked for the godown today.",
    )
    expect(godownHolidayBannerText("2026-12-11", null)).toBeNull()
    expect(isGodownPunchDevice("Godown Punch-in device")).toBe(true)
    expect(isGodownPunchDevice("Office Punch-in device")).toBe(false)
  })

  it("treats Sundays and closed holidays as days without punch expectation", () => {
    // 13 Dec 2026 is a Sunday — weekly off, never “No punch”.
    expect(isIstSunday("2026-12-13")).toBe(true)
    expect(isAttendanceExpectedDay("2026-12-13", [])).toBe(false)
    // Weekday with no calendar holiday still expects punches.
    expect(isIstSunday("2026-12-15")).toBe(false)
    expect(isAttendanceExpectedDay("2026-12-15", [])).toBe(true)

    const closedHoliday: Holiday = {
      id: "h2",
      year: 2026,
      name: "Founders Day",
      starts_on: "2026-12-14",
      ends_on: "2026-12-14",
      office_working: false,
      notes: null,
      created_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }
    expect(isAttendanceExpectedDay("2026-12-14", [closedHoliday])).toBe(false)

    const officeWorkingHoliday: Holiday = {
      ...closedHoliday,
      id: "h3",
      office_working: true,
    }
    // Office still works — “No punch” remains meaningful.
    expect(isAttendanceExpectedDay("2026-12-14", [officeWorkingHoliday])).toBe(true)
  })

  it("builds a month-to-date trend that zeros No punch on Sundays", () => {
    expect(monthStartIstDateKey("2026-12-15")).toBe("2026-12-01")
    const keys = listIstDateKeys("2026-12-01", "2026-12-15")
    expect(keys[0]).toBe("2026-12-01")
    expect(keys.at(-1)).toBe("2026-12-15")
    expect(keys).toContain("2026-12-13")

    const series = buildTrendSeries(
      ["2026-12-12", "2026-12-13", "2026-12-15"],
      [
        punch({
          device_user_id: "1",
          employee_id: "a",
          work_date: "2026-12-12",
          punch_count: 2,
        }),
        punch({
          device_user_id: "1",
          employee_id: "a",
          work_date: "2026-12-15",
          punch_count: 2,
        }),
      ],
      47,
      [],
    )

    const friday = series.find((row) => row.date === "2026-12-12")
    const sunday = series.find((row) => row.date === "2026-12-13")
    const monday = series.find((row) => row.date === "2026-12-15")

    expect(friday?.present).toBe(1)
    expect(friday?.absent).toBe(46)
    expect(friday?.attendanceExpected).toBe(true)

    // Sunday: do not treat the whole roster as No punch.
    expect(sunday?.present).toBe(0)
    expect(sunday?.absent).toBe(0)
    expect(sunday?.attendanceExpected).toBe(false)

    expect(monday?.present).toBe(1)
    expect(monday?.absent).toBe(46)
    expect(monday?.attendanceExpected).toBe(true)
  })

  it("counts mapped staff as present so unmapped device IDs do not hide No punch", () => {
    const series = buildTrendSeries(
      ["2026-12-19"],
      [
        punch({
          device_user_id: "1",
          employee_id: "a",
          work_date: "2026-12-19",
          punch_count: 1,
        }),
        punch({
          device_user_id: "99",
          employee_id: null,
          work_date: "2026-12-19",
          punch_count: 1,
        }),
      ],
      47,
      [],
    )
    expect(series[0]?.present).toBe(1)
    expect(series[0]?.absent).toBe(46)
  })
})

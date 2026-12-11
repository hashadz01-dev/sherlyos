import { describe, expect, it } from "vitest"
import type { DeviceUserDaily } from "@/lib/attendance/api"
import {
  buildDeviceBreakdown,
  buildOverviewKpis,
  findHolidayCoveringDate,
  formatHolidayBannerDate,
  godownHolidayBannerText,
  isGodownPunchDevice,
  listIstDateKeys,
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
    phone: null,
    email: null,
    branch_id: null,
    branch_code: null,
    branch_name: null,
    auth_user_id: null,
    login_linked: false,
    date_of_joining: null,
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

  it("labels Office and Godown punch-in devices", () => {
    expect(punchDeviceLabel("OFFICE", "Office")).toBe("Office Punch-in device")
    expect(punchDeviceLabel("GODOWN", "Godown")).toBe("Godown Punch-in device")
  })

  it("builds a two-row punch-in device breakdown from day + roster punches", () => {
    const devices = [
      {
        serial_number: "PGG2241300252",
        device_name: "GODOWN",
        location: "Godown",
        is_active: true,
      },
      {
        serial_number: "PGG2241300249",
        device_name: "OFFICE",
        location: "Office",
        is_active: true,
      },
    ]
    const today = [
      punch({ device_user_id: "1", device_serial: "PGG2241300249", employee_id: "a" }),
      punch({ device_user_id: "2", device_serial: "PGG2241300249", employee_id: "b" }),
      punch({ device_user_id: "3", device_serial: "PGG2241300252", employee_id: "c" }),
    ]
    // Lookback includes one Office person who did not punch today.
    const roster = [
      ...today,
      punch({
        device_user_id: "4",
        device_serial: "PGG2241300249",
        employee_id: "d",
        work_date: "2026-12-09",
      }),
    ]

    const rows = buildDeviceBreakdown(today, devices, roster)

    expect(rows).toHaveLength(2)
    expect(rows[0]?.label).toBe("Office Punch-in device")
    expect(rows[0]?.present).toBe(2)
    expect(rows[0]?.active).toBe(3)
    expect(rows[0]?.attendanceRate).toBe(67)
    expect(rows[1]?.label).toBe("Godown Punch-in device")
    expect(rows[1]?.present).toBe(1)
    expect(rows[1]?.active).toBe(1)
    expect(rows[1]?.attendanceRate).toBe(100)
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
})

/**
 * Pure ALM overview aggregations. Punch-based figures come from device-user daily rows.
 * On-leave and leave-awaiting counts are filled by the page from live leave rows.
 */

import type { DeviceUserDaily } from "@/lib/attendance/api"
import { dayOutPunchAt, dayStatus, istDateKey } from "@/lib/attendance/rules"
import type { EmployeeDirectoryRow, EmployeeShift } from "@/lib/employees/api"
import {
  isAttendanceExemptDesignation,
  isDeliveryAttendanceDesignation,
} from "@/lib/employees/rules"
import type { Holiday } from "@/lib/leave/api"

/** Minimal shift clocks for out-window status (defaults apply when missing). */
export type AlmShiftClock = Pick<EmployeeShift, "employee_id" | "start_time" | "end_time">

export type AlmOverviewKpis = {
  activeStaff: number
  present: number
  halfLop: number
  lop: number
  contractIdle: number
  guestVisiting: number
  dailyIdle: number
  onLeave: number
  pendingPunch: number
  offHoliday: number
  /** Pending leave the signed-in reviewer can decide. Page overlays the live queue. */
  leaveAwaitingApproval: number
}

export type AlmAttentionRow = {
  key: string
  name: string
  detail: string
  tag: "½ day" | "Missing out" | "Unmapped" | "Pending punch-in"
  tone: "warning" | "danger" | "neutral" | "info"
}

export type AlmRecentPunchRow = {
  key: string
  name: string
  detail: string
  inTime: string
  outTime: string | null
  statusLabel: string
  sortAt: string
}

export type AlmTrendPoint = {
  date: string
  label: string
  present: number
  incomplete: number
  /** Staff with no punch — always 0 on Sundays and company holidays. */
  absent: number
  leave: number
  lop: number
  /** False on weekly off (Sunday) or a company holiday that closes attendance. */
  attendanceExpected: boolean
}

/** Display labels for the two known eTimeTrack devices. */
export function punchDeviceLabel(deviceName: string, location: string | null): string {
  const key = deviceName.trim().toUpperCase()
  if (key === "OFFICE") return "Office Punch-in device"
  if (key === "GODOWN") return "Godown Punch-in device"
  if (key === "DELIVERY-ATTENDANCE" || key === "DELIVERY ATTENDANCE") {
    return "Delivery attendance"
  }
  if (location?.toLowerCase() === "office") return "Office Punch-in device"
  if (location?.toLowerCase() === "godown") return "Godown Punch-in device"
  return deviceName || location || "Punch-in device"
}

function isContract(type: string) {
  return type === "contract" || type === "temporary"
}

/**
 * Shift an IST yyyy-mm-dd key by a whole number of calendar days.
 * @param workDate - Source date key
 * @param deltaDays - Days to add (negative allowed)
 */
export function shiftIstDateKey(workDate: string, deltaDays: number): string {
  const [y, m, d] = workDate.split("-").map(Number)
  const utc = Date.UTC(y, m - 1, d + deltaDays, 6, 30, 0)
  return istDateKey(new Date(utc))
}

/**
 * Inclusive list of IST date keys from `from` through `to`.
 */
export function listIstDateKeys(from: string, to: string): string[] {
  const keys: string[] = []
  let cursor = from
  // Hard stop guards a bad range from hanging the UI (month-to-date fits under 40).
  for (let i = 0; i < 62; i += 1) {
    keys.push(cursor)
    if (cursor === to) break
    cursor = shiftIstDateKey(cursor, 1)
    if (cursor > to) break
  }
  return keys
}

/** First calendar day of the IST month that contains `workDate` (yyyy-mm-01). */
export function monthStartIstDateKey(workDate: string): string {
  const [y, m] = workDate.split("-")
  if (!y || !m) return workDate
  return `${y}-${m}-01`
}

/**
 * Weekday of an IST date key (0 = Sunday … 6 = Saturday).
 * Uses the civil yyyy-mm-dd itself — work_date is already the IST calendar day.
 */
export function istWeekdayIndex(workDate: string): number {
  const [y, m, d] = workDate.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** True when the IST calendar day is Sunday (weekly off for ALM punch expectation). */
export function isIstSunday(workDate: string): boolean {
  return istWeekdayIndex(workDate) === 0
}

/**
 * Whether punch attendance is expected for overview “No punch” counts.
 * Sundays are weekly off. Company holidays close attendance unless marked
 * office_working (office still runs that day).
 */
export function isAttendanceExpectedDay(
  workDate: string,
  holidays: readonly Holiday[] = [],
): boolean {
  if (isIstSunday(workDate)) return false
  const holiday = findHolidayCoveringDate(holidays, workDate)
  if (!holiday) return true
  // office_working = red-alert style day where the office still works.
  return holiday.office_working === true
}

/**
 * Long weekday label for the overview header, e.g. "Thursday, 10 December 2026".
 */
export function formatOverviewDayLabel(workDate: string): string {
  const [y, m, d] = workDate.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 6, 30, 0))
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date)
}

/**
 * Short axis tick for trend charts, e.g. "7 Dec".
 */
export function formatTrendTick(workDate: string): string {
  const [y, m, d] = workDate.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 6, 30, 0))
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  }).format(date)
}

/**
 * Build KPIs for one day.
 * Present = distinct mapped staff who punched on any device that day (Office or
 * Godown — either device counts). Pending punch = active HR staff with no mapped
 * punch on any device that day.
 */
export function buildOverviewKpis(
  employees: EmployeeDirectoryRow[],
  dayRows: DeviceUserDaily[],
  branchId: string | "all",
): AlmOverviewKpis {
  // Owner (and other exempt designations) skip punch KPIs — leave-only profiles
  const staff = employees.filter((row) => {
    if (row.status !== "active") return false
    if (isAttendanceExemptDesignation(row.designation)) return false
    if (branchId === "all") return true
    return row.branch_id === branchId
  })

  const presentKeys = new Set(dayRows.map((row) => row.device_user_id))
  const mappedPresentIds = new Set(
    dayRows
      .map((row) => row.employee_id)
      .filter((id): id is string => Boolean(id)),
  )

  const presentStaff = staff.filter((row) => mappedPresentIds.has(row.id))
  const pendingStaff = staff.filter((row) => !mappedPresentIds.has(row.id))
  const incomplete = dayRows.filter((row) => row.punch_count === 1)

  const contractIdle = staff.filter(
    (row) => isContract(String(row.employment_type)) && !mappedPresentIds.has(row.id),
  ).length

  // Prefer mapped present when mappings exist; otherwise show device-user punches.
  const present =
    mappedPresentIds.size > 0 ? presentStaff.length : presentKeys.size

  return {
    activeStaff: staff.length,
    present,
    halfLop: 0,
    lop: 0,
    contractIdle,
    guestVisiting: staff.filter((row) => row.employment_type === "other").length,
    // Single-punch days: still on site or missing out — closest live proxy for "daily idle".
    dailyIdle: incomplete.length,
    onLeave: 0,
    pendingPunch: pendingStaff.length,
    offHoliday: 0,
    leaveAwaitingApproval: 0,
  }
}

/**
 * People who need a look today: missing out after shift end, unmapped IDs, or
 * active staff with no punch. Mid-shift "Waiting for punch-out" is not listed.
 */
export function buildAttentionRows(
  employees: EmployeeDirectoryRow[],
  dayRows: DeviceUserDaily[],
  branchId: string | "all",
  shifts: AlmShiftClock[] = [],
  now: Date = new Date(),
): AlmAttentionRow[] {
  const byId = new Map(employees.map((row) => [row.id, row]))
  const shiftById = new Map(shifts.map((row) => [row.employee_id, row]))
  const rows: AlmAttentionRow[] = []

  for (const punch of dayRows) {
    const employee = punch.employee_id ? byId.get(punch.employee_id) : undefined
    if (branchId !== "all" && employee && employee.branch_id !== branchId) continue
    if (branchId !== "all" && !employee) continue

    if (!punch.employee_id) {
      rows.push({
        key: `unmap-${punch.device_serial}-${punch.device_user_id}`,
        name: `Device user ${punch.device_user_id}`,
        detail: punch.device_serial,
        tag: "Unmapped",
        tone: "neutral",
      })
      continue
    }

    const shift = shiftById.get(punch.employee_id)
    const status = dayStatus({
      punchCount: punch.punch_count,
      lastPunchAt: punch.last_punch_at,
      firstPunchAt: punch.first_punch_at,
      allowEarlyOut: isDeliveryAttendanceDesignation(employee?.designation),
      workDate: punch.work_date,
      shiftStart: shift?.start_time,
      shiftEnd: shift?.end_time,
      now,
    })
    // Only after shift end without a valid out — not mid-shift waiting.
    if (status.label === "Missing out punch") {
      rows.push({
        key: `out-${punch.employee_id}`,
        name: employee?.full_name ?? "Mapped employee",
        detail:
          [employee?.designation, employee?.branch_name, employee?.employee_code]
            .filter(Boolean)
            .join(" · ") || "Missing out punch",
        tag: "Missing out",
        tone: "warning",
      })
    }
  }

  const mappedPresent = new Set(
    dayRows.map((row) => row.employee_id).filter((id): id is string => Boolean(id)),
  )
  for (const employee of employees) {
    if (employee.status !== "active") continue
    if (isAttendanceExemptDesignation(employee.designation)) continue
    if (branchId !== "all" && employee.branch_id !== branchId) continue
    if (mappedPresent.has(employee.id)) continue
    rows.push({
      key: `absent-${employee.id}`,
      name: employee.full_name,
      detail:
        [employee.designation, employee.branch_name, employee.employee_code]
          .filter(Boolean)
          .join(" · ") || "Pending punch-in",
      tag: "Pending punch-in",
      tone: "danger",
    })
  }

  return rows.slice(0, 40)
}

/**
 * Recent check-in / check-out list for the selected day (latest activity first).
 * Out time is only filled when the last punch clears the shift-end window.
 */
export function buildRecentPunchRows(
  employees: EmployeeDirectoryRow[],
  dayRows: DeviceUserDaily[],
  branchId: string | "all",
  shifts: AlmShiftClock[] = [],
  now: Date = new Date(),
): AlmRecentPunchRow[] {
  const byId = new Map(employees.map((row) => [row.id, row]))
  const shiftById = new Map(shifts.map((row) => [row.employee_id, row]))

  return dayRows
    .filter((row) => {
      if (branchId === "all") return true
      const employee = row.employee_id ? byId.get(row.employee_id) : undefined
      return employee?.branch_id === branchId
    })
    .map((row) => {
      const employee = row.employee_id ? byId.get(row.employee_id) : undefined
      const shift = row.employee_id ? shiftById.get(row.employee_id) : undefined
      const statusInput = {
        punchCount: row.punch_count,
        lastPunchAt: row.last_punch_at,
        firstPunchAt: row.first_punch_at,
        allowEarlyOut: isDeliveryAttendanceDesignation(employee?.designation),
        workDate: row.work_date,
        shiftStart: shift?.start_time,
        shiftEnd: shift?.end_time,
        now,
      }
      const status = dayStatus(statusInput)
      return {
        key: `${row.device_serial}-${row.device_user_id}`,
        name: employee
          ? `${employee.full_name} (${employee.employee_code})`
          : `Device user ${row.device_user_id}`,
        detail:
          [employee?.designation, employee?.branch_name, row.device_serial]
            .filter(Boolean)
            .join(" · ") || row.device_serial,
        inTime: row.first_punch_at,
        outTime: dayOutPunchAt(statusInput),
        statusLabel: status.label,
        sortAt: row.last_punch_at,
      }
    })
    .sort((a, b) => b.sortAt.localeCompare(a.sortAt))
    .slice(0, 30)
}

/**
 * Multi-day (typically month-to-date) trend.
 * Leave/LOP stay zero until those registers exist.
 * “No punch” is zero on Sundays and company holidays so weekly offs are not
 * treated as absences — holiday calendar is wired through `holidays`.
 */
export function buildTrendSeries(
  dateKeys: string[],
  rangeRows: DeviceUserDaily[],
  activeStaffCount: number,
  holidays: readonly Holiday[] = [],
): AlmTrendPoint[] {
  return dateKeys.map((date) => {
    const day = rangeRows.filter((row) => row.work_date === date)
    // Match overview KPIs: Present is mapped staff, not unmapped device IDs.
    const mappedPresent = new Set(
      day.map((row) => row.employee_id).filter((id): id is string => Boolean(id)),
    )
    const present = mappedPresent.size > 0 ? mappedPresent.size : day.length
    const incomplete = day.filter((row) => row.punch_count === 1).length
    const attendanceExpected = isAttendanceExpectedDay(date, holidays)
    // On non-work days keep present/incomplete if anyone punched, but never
    // count the rest of the roster as “No punch”.
    const absent = attendanceExpected
      ? Math.max(activeStaffCount - present, 0)
      : 0
    return {
      date,
      label: formatTrendTick(date),
      present,
      incomplete,
      absent,
      leave: 0,
      lop: 0,
      attendanceExpected,
    }
  })
}

/** Keep day rows for one device, or all devices when filter is `all`. */
export function filterDayRowsByDevice(
  dayRows: DeviceUserDaily[],
  deviceSerial: string | "all",
): DeviceUserDaily[] {
  if (deviceSerial === "all") return dayRows
  return dayRows.filter((row) => row.device_serial === deviceSerial)
}

/**
 * Collapse per-device daily rows into one row per person (mapped employee, else
 * device user ID) for each work_date. Staff who punch Office then Godown get a
 * single In = earliest and Out = latest across both devices; mid-day device
 * hops no longer replace the real first punch.
 * @param dayRows - Rows from attendance_device_user_daily (any device mix)
 * @returns One merged row per person per IST day
 */
export function mergeDeviceUserDailyByPerson(
  dayRows: DeviceUserDaily[],
): DeviceUserDaily[] {
  const byPersonDay = new Map<string, DeviceUserDaily>()

  for (const row of dayRows) {
    // Prefer employee_id so Office + Godown for the same CRM profile merge;
    // unmapped IDs still merge when the same device_user_id appears on both devices.
    const personKey = row.employee_id
      ? `e:${row.employee_id}`
      : `u:${row.device_user_id}`
    const key = `${personKey}|${row.work_date}`
    const existing = byPersonDay.get(key)
    if (!existing) {
      byPersonDay.set(key, { ...row })
      continue
    }

    const serials = new Set(
      existing.device_serial.split(" · ").concat(row.device_serial.split(" · ")),
    )
    byPersonDay.set(key, {
      ...existing,
      // Keep every device that contributed punches for the detail line
      device_serial: [...serials].sort().join(" · "),
      punch_count: existing.punch_count + row.punch_count,
      first_punch_at:
        row.first_punch_at < existing.first_punch_at
          ? row.first_punch_at
          : existing.first_punch_at,
      last_punch_at:
        row.last_punch_at > existing.last_punch_at
          ? row.last_punch_at
          : existing.last_punch_at,
      employee_id: existing.employee_id ?? row.employee_id,
    })
  }

  return [...byPersonDay.values()]
}

/** Display date used in holiday banners, e.g. "11/12/2026". */
export function formatHolidayBannerDate(workDate: string): string {
  const [y, m, d] = workDate.split("-")
  if (!y || !m || !d) return workDate
  return `${d}/${m}/${y}`
}

/**
 * First company holiday that covers the IST work date, or null when none.
 * The godown is treated as closed on every company holiday; office_working only
 * means the office still runs that day.
 */
export function findHolidayCoveringDate(
  holidays: readonly Holiday[],
  workDate: string,
): Holiday | null {
  return (
    holidays.find(
      (row) => row.starts_on <= workDate && workDate <= row.ends_on,
    ) ?? null
  )
}

/** True when the selected day is a company holiday (godown attendance not required). */
export function isGodownHolidayOnDate(
  holidays: readonly Holiday[],
  workDate: string,
): boolean {
  return findHolidayCoveringDate(holidays, workDate) !== null
}

/**
 * Banner copy for the overview when the godown is closed for a holiday.
 * Example: "Today 11/12/2026 is a holiday for the godown."
 */
export function godownHolidayBannerText(
  workDate: string,
  holiday: Holiday | null,
): string | null {
  if (!holiday) return null
  const day = formatHolidayBannerDate(workDate)
  const name = holiday.name.trim()
  return name
    ? `Today ${day} is a holiday for the godown (${name}). Attendance is not tracked for the godown today.`
    : `Today ${day} is a holiday for the godown. Attendance is not tracked for the godown today.`
}

/** Whether a device breakdown row is the Godown punch-in device. */
export function isGodownPunchDevice(label: string): boolean {
  return label.toLowerCase().includes("godown")
}

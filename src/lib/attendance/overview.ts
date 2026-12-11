/**
 * Pure ALM overview aggregations. Leave / LOP modules are not live yet, so those
 * KPIs stay at zero while punch-based figures come from device-user daily rows.
 */

import type { DeviceUserDaily } from "@/lib/attendance/api"
import { dayStatus, istDateKey } from "@/lib/attendance/rules"
import type { EmployeeDirectoryRow } from "@/lib/employees/api"
import { isAttendanceExemptDesignation } from "@/lib/employees/rules"
import type { Holiday } from "@/lib/leave/api"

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
  /** Leave approvals are not implemented; always zero for now. */
  leaveAwaitingApproval: number
}

export type AlmAttentionRow = {
  key: string
  name: string
  detail: string
  tag: "½ day" | "Missing out" | "Unmapped" | "No punch"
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
  absent: number
  leave: number
  lop: number
}

export type AlmDeviceBreakdownRow = {
  /** Device serial number used as the filter key. */
  deviceSerial: string
  label: string
  active: number
  present: number
  halfLop: number
  lop: number
  onLeave: number
  offHoliday: number
  attendanceRate: number | null
}

/** Display labels for the two known eTimeTrack devices. */
export function punchDeviceLabel(deviceName: string, location: string | null): string {
  const key = deviceName.trim().toUpperCase()
  if (key === "OFFICE") return "Office Punch-in device"
  if (key === "GODOWN") return "Godown Punch-in device"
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
  // Hard stop guards a bad range from hanging the UI.
  for (let i = 0; i < 62; i += 1) {
    keys.push(cursor)
    if (cursor === to) break
    cursor = shiftIstDateKey(cursor, 1)
    if (cursor > to) break
  }
  return keys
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
 * Build KPIs for one day. Present counts distinct device users who punched.
 * Pending punch = active HR staff still without a mapped punch that day.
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
 * People who need a look today: missing out punch, unmapped IDs, or active staff with no punch.
 */
export function buildAttentionRows(
  employees: EmployeeDirectoryRow[],
  dayRows: DeviceUserDaily[],
  branchId: string | "all",
): AlmAttentionRow[] {
  const byId = new Map(employees.map((row) => [row.id, row]))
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

    if (punch.punch_count === 1) {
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
          .join(" · ") || "No punch",
      tag: "No punch",
      tone: "danger",
    })
  }

  return rows.slice(0, 40)
}

/**
 * Recent check-in / check-out list for the selected day (latest activity first).
 */
export function buildRecentPunchRows(
  employees: EmployeeDirectoryRow[],
  dayRows: DeviceUserDaily[],
  branchId: string | "all",
): AlmRecentPunchRow[] {
  const byId = new Map(employees.map((row) => [row.id, row]))

  return dayRows
    .filter((row) => {
      if (branchId === "all") return true
      const employee = row.employee_id ? byId.get(row.employee_id) : undefined
      return employee?.branch_id === branchId
    })
    .map((row) => {
      const employee = row.employee_id ? byId.get(row.employee_id) : undefined
      const status = dayStatus(row.punch_count)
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
        outTime: row.punch_count > 1 ? row.last_punch_at : null,
        statusLabel: status.label,
        sortAt: row.last_punch_at,
      }
    })
    .sort((a, b) => b.sortAt.localeCompare(a.sortAt))
    .slice(0, 30)
}

/**
 * Multi-day trend. Leave/LOP stay zero until those registers exist.
 */
export function buildTrendSeries(
  dateKeys: string[],
  rangeRows: DeviceUserDaily[],
  activeStaffCount: number,
): AlmTrendPoint[] {
  return dateKeys.map((date) => {
    const day = rangeRows.filter((row) => row.work_date === date)
    const present = day.length
    const incomplete = day.filter((row) => row.punch_count === 1).length
    const absent = Math.max(activeStaffCount - present, 0)
    return {
      date,
      label: formatTrendTick(date),
      present,
      incomplete,
      absent,
      leave: 0,
      lop: 0,
    }
  })
}

/** Stable person key for device breakdown (mapped employee, else device user). */
function deviceBreakdownPersonKey(row: DeviceUserDaily): string {
  return row.employee_id ? `e:${row.employee_id}` : `u:${row.device_user_id}`
}

/**
 * Punch-in device breakdown — one row per attendance device (Office / Godown).
 * Active = distinct people seen on that device across the lookback roster (or
 * today when no roster is passed). Present = distinct people who punched there
 * on the selected day. Rate = present / active (not hard-coded 100%).
 */
export function buildDeviceBreakdown(
  dayRows: DeviceUserDaily[],
  devices: {
    serial_number: string
    device_name: string
    location: string | null
    is_active: boolean
  }[],
  /** Multi-day punches used to size each device's Active roster. */
  rosterRows: DeviceUserDaily[] = dayRows,
): AlmDeviceBreakdownRow[] {
  const activeDevices = devices.filter((device) => device.is_active)
  const ordered = [...activeDevices].sort((left, right) => {
    // Office first, then Godown, then any other device by name.
    const rank = (name: string) => {
      const key = name.trim().toUpperCase()
      if (key === "OFFICE") return 0
      if (key === "GODOWN") return 1
      return 2
    }
    const byKind = rank(left.device_name) - rank(right.device_name)
    if (byKind !== 0) return byKind
    return left.device_name.localeCompare(right.device_name)
  })

  return ordered.map((device) => {
    const serial = device.serial_number
    const today = dayRows.filter((row) => row.device_serial === serial)
    const roster = rosterRows.filter((row) => row.device_serial === serial)

    const presentKeys = new Set(today.map(deviceBreakdownPersonKey))
    const activeKeys = new Set(roster.map(deviceBreakdownPersonKey))
    // Anyone present today is part of the device roster even if they are new.
    for (const key of presentKeys) activeKeys.add(key)

    const present = presentKeys.size
    const active = activeKeys.size

    return {
      deviceSerial: serial,
      label: punchDeviceLabel(device.device_name, device.location),
      active,
      present,
      // Leave / LOP registers are not live yet — keep these at zero.
      halfLop: 0,
      lop: 0,
      onLeave: 0,
      offHoliday: 0,
      attendanceRate:
        active > 0 ? Math.round((present / active) * 100) : null,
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

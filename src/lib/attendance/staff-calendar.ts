/**
 * Staff calendar day classification — punches, leave rows, Sundays, and holidays.
 * Pure helpers so the screen and unit tests share the same rules.
 */

import {
  findHolidayCoveringDate,
  isAttendanceExpectedDay,
  isIstSunday,
} from "@/lib/attendance/overview"
import {
  classifyPunchDay,
  DEFAULT_ATTENDANCE_MERCY_RULES,
  type AttendanceMercyRules,
} from "@/lib/attendance/mercy-rules"
import { dayOutPunchAt, formatIstTime } from "@/lib/attendance/rules"
import type { Holiday, LeaveApplication } from "@/lib/leave/api"

export type StaffDayKind =
  | "present"
  | "half_lop"
  | "lop"
  | "leave"
  | "leave_pending"
  | "holiday"
  | "off"
  | "future"
  | "empty"

export type StaffDayPunch = {
  first_punch_at: string
  last_punch_at: string
  punch_count: number
}

export type StaffDayView = {
  dateKey: string
  kind: StaffDayKind
  /** Short chip / cell label (Present, LOP*, Leave, Holiday, Off, …). */
  label: string
  /** Punch-in clock text when present. */
  inTime: string | null
  /** Punch-out clock text when present with a valid second punch. */
  outTime: string | null
  holidayName: string | null
}

/** Leave that covers the date (pending or approved — rejected/cancelled ignored). */
export function findLeaveCoveringDate(
  applications: readonly LeaveApplication[],
  dateKey: string,
): LeaveApplication | null {
  return (
    applications.find(
      (row) =>
        (row.status === "pending" || row.status === "approved") &&
        row.from_date <= dateKey &&
        dateKey <= row.to_date,
    ) ?? null
  )
}

/**
 * Classify one IST day for the selected employee.
 * Priority: weekly off → company holiday (closed) → leave → punch → LOP / empty / future.
 */
export function classifyStaffDay(args: {
  dateKey: string
  todayKey: string
  punch: StaffDayPunch | null
  holidays: readonly Holiday[]
  leaveApplications: readonly LeaveApplication[]
  shiftStart?: string | null
  shiftEnd?: string | null
  allowEarlyOut?: boolean
}): StaffDayView {
  const { dateKey, todayKey, punch, holidays, leaveApplications } = args
  const holiday = findHolidayCoveringDate(holidays, dateKey)
  const leave = findLeaveCoveringDate(leaveApplications, dateKey)

  if (isIstSunday(dateKey)) {
    return {
      dateKey,
      kind: "off",
      label: "Off",
      inTime: null,
      outTime: null,
      holidayName: null,
    }
  }

  // Closed company holiday (not office-working) always wins over punches.
  if (holiday && !holiday.office_working) {
    return {
      dateKey,
      kind: "holiday",
      label: "Holiday",
      inTime: null,
      outTime: null,
      holidayName: holiday.name,
    }
  }

  if (leave) {
    const pending = leave.status === "pending"
    return {
      dateKey,
      kind: pending ? "leave_pending" : "leave",
      label: pending ? "Leave?" : "Leave",
      inTime: null,
      outTime: null,
      holidayName: holiday?.office_working ? holiday.name : null,
    }
  }

  if (punch && punch.punch_count > 0) {
    // A later punch on the same IST day is Out only inside the shift-end window.
    // Repeated morning punch-ins stay In; the next day's punch-in stays on that next day.
    const outAt = dayOutPunchAt({
      punchCount: punch.punch_count,
      lastPunchAt: punch.last_punch_at,
      firstPunchAt: punch.first_punch_at,
      allowEarlyOut: args.allowEarlyOut,
      workDate: dateKey,
      shiftStart: args.shiftStart,
      shiftEnd: args.shiftEnd,
    })
    return {
      dateKey,
      kind: "present",
      label: "Present",
      inTime: formatIstTime(punch.first_punch_at),
      outTime: outAt ? formatIstTime(outAt) : null,
      holidayName: holiday?.office_working ? holiday.name : null,
    }
  }

  if (dateKey > todayKey) {
    return {
      dateKey,
      kind: "future",
      label: "",
      inTime: null,
      outTime: null,
      holidayName: holiday?.office_working ? holiday.name : null,
    }
  }

  if (isAttendanceExpectedDay(dateKey, holidays) && dateKey < todayKey) {
    return {
      dateKey,
      kind: "lop",
      label: "LOP*",
      inTime: null,
      outTime: null,
      holidayName: holiday?.office_working ? holiday.name : null,
    }
  }

  return {
    dateKey,
    kind: "empty",
    label: dateKey === todayKey ? "No punch" : "",
    inTime: null,
    outTime: null,
    holidayName: holiday?.office_working ? holiday.name : null,
  }
}

/** Count payable-style present days in a month (present cells only). */
export function countPresentDays(days: readonly StaffDayView[]): number {
  return days.filter((day) => day.kind === "present").length
}

function punchView(
  base: StaffDayView,
  kind: StaffDayKind,
  label: string,
): StaffDayView {
  return { ...base, kind, label }
}

/**
 * Classify a month in date order so the shared mercy allowance is consumed
 * from the first late/early punch onward.
 */
export function classifyStaffMonth(args: {
  dateKeys: readonly string[]
  todayKey: string
  punches: ReadonlyMap<string, StaffDayPunch>
  holidays: readonly Holiday[]
  leaveApplications: readonly LeaveApplication[]
  shiftStart?: string | null
  shiftEnd?: string | null
  allowEarlyOut?: boolean
  rules?: AttendanceMercyRules
  now?: Date
}): Map<string, StaffDayView> {
  const rules = args.rules ?? DEFAULT_ATTENDANCE_MERCY_RULES
  const views = new Map<string, StaffDayView>()
  let merciesLeft = rules.monthly_mercy_count
  const ordered = [...args.dateKeys].sort()

  for (const dateKey of ordered) {
    const punch = args.punches.get(dateKey) ?? null
    const base = classifyStaffDay({
      dateKey,
      todayKey: args.todayKey,
      punch,
      holidays: args.holidays,
      leaveApplications: args.leaveApplications,
      shiftStart: args.shiftStart,
      shiftEnd: args.shiftEnd,
      allowEarlyOut: args.allowEarlyOut,
    })

    // Leave, holiday, and weekly off stay ahead of punch LOP.
    if (base.kind !== "present" || !punch) {
      views.set(dateKey, base)
      continue
    }

    const outcome = classifyPunchDay({
      workDate: dateKey,
      todayKey: args.todayKey,
      punch,
      shiftStart: args.shiftStart,
      shiftEnd: args.shiftEnd,
      allowEarlyOut: args.allowEarlyOut,
      rules,
      merciesLeft,
      now: args.now,
    })
    merciesLeft = outcome.merciesLeft

    if (outcome.band === "lop") {
      views.set(dateKey, punchView(base, "lop", "LOP"))
    } else if (outcome.band === "half_lop") {
      views.set(dateKey, punchView(base, "half_lop", "½ LOP"))
    } else {
      views.set(dateKey, base)
    }
  }

  return views
}

/** Format HH:MM[:SS] shift clocks as "8:30 AM – 5:30 PM". */
export function formatShiftWindow(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
): string {
  const start = formatClockAmPm(startTime ?? "08:30")
  const end = formatClockAmPm(endTime ?? "17:30")
  return `${start} – ${end}`
}

function formatClockAmPm(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim())
  if (!match) return value
  let hours = Number(match[1])
  const minutes = match[2]
  const suffix = hours >= 12 ? "PM" : "AM"
  hours = hours % 12
  if (hours === 0) hours = 12
  return `${hours}:${minutes} ${suffix}`
}

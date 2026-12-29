/**
 * M8.3 HR employee rules — directory DTOs never carry statutory secrets.
 * Overnight shifts: end_time < start_time is valid.
 */

export const EMPLOYEE_READ = "employees.read"
export const EMPLOYEE_MANAGE = "employees.manage"

/**
 * Immigrant worker labels are for admin / accounts HR viewers.
 * The employee never sees this category on their own login.
 */
export function canSeeImmigrantWorkerLabel(
  viewerUserId: string | null | undefined,
  employeeAuthUserId: string | null | undefined,
): boolean {
  if (!viewerUserId) return false
  if (employeeAuthUserId && viewerUserId === employeeAuthUserId) return false
  return true
}
export const EMPLOYEE_STATUTORY_READ = "employees.statutory.read"
export const EMPLOYEE_STATUTORY_MANAGE = "employees.statutory.manage"

export const employmentTypes = [
  "permanent",
  "contract",
  "temporary",
  "trainee",
  "other",
] as const

/** HR departments used on the employee directory. */
export const EMPLOYEE_DEPARTMENTS = [
  "Office",
  "Sales",
  "Godown",
  "Un-registered (Native)",
  "Un-registered (Immigrant)",
] as const

export type EmployeeDepartment = (typeof EMPLOYEE_DEPARTMENTS)[number]

const SALES_DESIGNATIONS = new Set(["sales executive", "salesperson", "sales person"])
const GODOWN_DESIGNATIONS = new Set([
  "helper",
  "store keeper",
  "storekeeper",
  "driver",
  "godown manager",
  "packing",
  "packer",
])

/**
 * Department from immigrant flag, temporary type, then designation.
 * Immigrant staff are Un-registered (Immigrant). Other temporary staff are
 * Un-registered (Native). Remaining sales titles are Sales; helpers, store
 * keepers, and drivers are Godown; office titles are Office.
 */
export function departmentForEmployee(input: {
  designation?: string | null
  employmentType?: string | null
  isImmigrantWorker?: boolean | null
}): EmployeeDepartment {
  if (input.isImmigrantWorker) return "Un-registered (Immigrant)"
  if ((input.employmentType ?? "").trim().toLowerCase() === "temporary") {
    return "Un-registered (Native)"
  }
  const designation = (input.designation ?? "").trim().toLowerCase().replace(/\s+/g, " ")
  if (SALES_DESIGNATIONS.has(designation)) return "Sales"
  if (GODOWN_DESIGNATIONS.has(designation)) return "Godown"
  return "Office"
}

/** Own login must not see the Immigrant department label. */
export function visibleEmployeeDepartment(
  department: string | null | undefined,
  viewerUserId: string | null | undefined,
  employeeAuthUserId: string | null | undefined,
): string | null {
  if (!department) return null
  if (
    department === "Un-registered (Immigrant)" &&
    !canSeeImmigrantWorkerLabel(viewerUserId, employeeAuthUserId)
  ) {
    return "Un-registered"
  }
  return department
}

export type EmploymentType = (typeof employmentTypes)[number]

export const employeeStatuses = ["active", "inactive"] as const
export type EmployeeStatus = (typeof employeeStatuses)[number]

/** ISO weekday: 0 = Sunday … 6 = Saturday (matches Postgres extract(dow)). */
export const WEEKDAY_LABELS = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const

/**
 * Approved designation aliases only. Unmapped workbook labels are preserved
 * exactly (M8.3C) — do not invent title-case or new canonical names.
 */
const DESIGNATION_ALIASES: Record<string, string> = {
  helper: "Helper",
  "store keeper": "Store Keeper",
  storekeeper: "Store Keeper",
  // Old workbook title stays readable; login maps it to Store Keeper.
  "godown manager": "Godown Manager",
  driver: "Driver",
  salesperson: "Salesperson",
  "sales person": "Salesperson",
  packing: "Packing",
  packer: "Packing",
  admin: "Admin",
  accounts: "Accounts",
  // Non-punching principal; linked for leave apply only, excluded from ALM punch KPIs
  owner: "Owner",
}

/** Designations that do not punch and are excluded from attendance headcount. */
export const ATTENDANCE_EXEMPT_DESIGNATIONS = new Set(["Owner"])

/** Driver and Helper record delivery attendance with a geo-tagged selfie. */
export function isDeliveryAttendanceDesignation(
  designation: string | null | undefined,
): boolean {
  const key = (designation ?? "").trim().toLowerCase()
  return key === "driver" || key === "helper"
}

/** True when this designation is Owner (or another non-punching principal). */
export function isAttendanceExemptDesignation(
  designation: string | null | undefined,
): boolean {
  if (!designation) return false
  return ATTENDANCE_EXEMPT_DESIGNATIONS.has(designation.trim())
}

/** Suggested designations for the employee form (includes Owner). */
export const SUGGESTED_DESIGNATIONS = [
  "Owner",
  "Assist. Manager",
  "Senior Accountant",
  "Accountant",
  "Accounts Assistant",
  "Sales Executive",
  "Store Keeper",
  "Driver",
  "Helper",
  "Office staff",
] as const

export function normalizeDesignation(raw: string | null | undefined): {
  designation: string
  designationSource: string | null
} {
  const source = (raw ?? "").trim()
  if (!source) {
    return { designation: "", designationSource: null }
  }
  const key = source.toLowerCase().replace(/\s+/g, " ")
  const mapped = DESIGNATION_ALIASES[key]
  if (mapped) {
    // Keep source only when the workbook label differed from the canonical name.
    return {
      designation: mapped,
      designationSource: source === mapped ? null : source,
    }
  }
  // No approved mapping — keep original spelling/casing from the workbook.
  return { designation: source, designationSource: null }
}

/** Initials for avatar chips (max two characters). */
export function employeeInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase()
}

/**
 * Shift duration in minutes. Overnight when end < start (spans midnight).
 * Break minutes are subtracted but never below zero.
 */
export function shiftDurationMinutes(
  startTime: string,
  endTime: string,
  breakMinutes = 0,
): { minutes: number; overnight: boolean } {
  const start = parseTimeToMinutes(startTime)
  const end = parseTimeToMinutes(endTime)
  if (start == null || end == null) {
    return { minutes: 0, overnight: false }
  }
  const overnight = end < start
  const span = overnight ? end + 24 * 60 - start : end - start
  return {
    minutes: Math.max(0, span - Math.max(0, breakMinutes)),
    overnight,
  }
}

export function parseTimeToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

/**
 * Display a DB/time-input value as 12-hour clock text (e.g. "9 AM", "5:30 PM").
 * Minutes are omitted when they are zero so Standard shifts read as "9 AM – 5 PM".
 * @param value - HH:MM or HH:MM:SS
 * @returns Formatted label, or the original string when parsing fails
 */
export function formatShiftClockTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim())
  if (!match) return value
  const hours24 = Number(match[1])
  const minutes = Number(match[2])
  if (hours24 > 23 || minutes > 59) return value
  const suffix = hours24 >= 12 ? "PM" : "AM"
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12
  if (minutes === 0) return `${hours12} ${suffix}`
  return `${hours12}:${String(minutes).padStart(2, "0")} ${suffix}`
}

/** True when another employee already owns this code (case-insensitive). */
export function isEmployeeCodeTaken(
  code: string,
  existingCodes: Iterable<string>,
  exceptCode?: string | null,
): boolean {
  const needle = code.trim().toLowerCase()
  if (!needle) return false
  const except = (exceptCode ?? "").trim().toLowerCase()
  for (const raw of existingCodes) {
    const c = raw.trim().toLowerCase()
    if (!c) continue
    if (except && c === except) continue
    if (c === needle) return true
  }
  return false
}

/** True when auth_user_id is already linked to a different employee. */
export function isAuthUserLinkedElsewhere(
  authUserId: string | null | undefined,
  links: Iterable<{ employeeId: string; authUserId: string | null }>,
  exceptEmployeeId?: string | null,
): boolean {
  if (!authUserId) return false
  for (const row of links) {
    if (!row.authUserId) continue
    if (row.authUserId !== authUserId) continue
    if (exceptEmployeeId && row.employeeId === exceptEmployeeId) continue
    return true
  }
  return false
}

/**
 * Strip any accidental statutory keys from a directory/list DTO.
 * Defense in depth for client mapping — RPC/views should already omit them.
 */
export function stripStatutoryFromDirectoryRow<T extends Record<string, unknown>>(
  row: T,
): Omit<T, "pan" | "uan" | "epf_member_id" | "esic_number" | "bank_account_number" | "bank_ifsc" | "bank_name"> {
  const {
    pan: _pan,
    uan: _uan,
    epf_member_id: _epf,
    esic_number: _esic,
    bank_account_number: _bank,
    bank_ifsc: _ifsc,
    bank_name: _bankName,
    ...safe
  } = row
  return safe
}

export function formatWorkingDays(days: number[] | null | undefined): string {
  if (!days || days.length === 0) return "—"
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => WEEKDAY_LABELS[d] ?? String(d))
    .join(", ")
}

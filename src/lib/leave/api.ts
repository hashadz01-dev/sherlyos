/**
 * ALM leave + holiday API — balances, apply leave, and holiday CRUD through RPCs.
 */

import { callRpc } from "@/lib/masters/api"
import { CASUAL_LEAVE_TYPE, leaveIstYear } from "@/lib/leave/rules"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

export const leaveKeys = {
  all: ["leave"] as const,
  myEmployeeId: ["leave", "my-employee-id"] as const,
  balance: (employeeId: string | null, year: number) =>
    ["leave", "balance", employeeId, year] as const,
  myApplications: ["leave", "my-applications"] as const,
  /** Leave rows overlapping a month for one employee (staff calendar). */
  employeeMonth: (employeeId: string, from: string, to: string) =>
    ["leave", "employee-month", employeeId, from, to] as const,
  holidays: (year: number) => ["leave", "holidays", year] as const,
}

export type LeaveBalance = {
  id: string
  employee_id: string
  year: number
  leave_type: string
  entitled: number
  used: number
  created_at: string
  updated_at: string
}

export type LeaveApplication = {
  id: string
  employee_id: string
  leave_type: string
  from_date: string
  to_date: string
  days: number
  reason: string
  status: string
  created_by: string | null
  created_at: string
  updated_at: string
}

export type Holiday = {
  id: string
  year: number
  starts_on: string
  ends_on: string
  name: string
  office_working: boolean
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/** Linked HR employee id for the signed-in user, or null when not linked. */
export async function getMyLeaveEmployeeId(): Promise<string | null> {
  return callRpc<string | null>("leave_get_my_employee_id", {})
}

/**
 * Casual leave balance for an employee/year. Creates the 12-day row when missing.
 * Pass employeeId null to read the caller's linked employee.
 */
export async function getLeaveBalance(options?: {
  employeeId?: string | null
  year?: number
}): Promise<LeaveBalance | null> {
  const year = options?.year ?? leaveIstYear()
  return callRpc<LeaveBalance | null>("leave_get_balance", {
    p_employee_id: options?.employeeId ?? null,
    p_year: year,
    p_leave_type: CASUAL_LEAVE_TYPE,
  })
}

/** Submit a pending casual leave application for the linked employee. */
export async function applyLeave(input: {
  fromDate: string
  toDate: string
  reason: string
}): Promise<LeaveApplication> {
  return callRpc<LeaveApplication>("leave_apply", {
    p_from_date: input.fromDate,
    p_to_date: input.toDate,
    p_reason: input.reason,
    p_leave_type: CASUAL_LEAVE_TYPE,
  })
}

/** Own leave applications, newest first. */
export async function listMyLeaveApplications(): Promise<LeaveApplication[]> {
  const rows = await callRpc<LeaveApplication[] | null>("leave_list_my_applications", {})
  return rows ?? []
}

/** Holidays for a calendar year. */
export async function listHolidays(year: number): Promise<Holiday[]> {
  const rows = await callRpc<Holiday[] | null>("holiday_list", { p_year: year })
  return rows ?? []
}

/**
 * Leave applications that overlap [fromDate, toDate] for one employee.
 * RLS limits rows to own applications unless the caller can approve/manage.
 */
export async function listEmployeeLeaveInRange(
  employeeId: string,
  fromDate: string,
  toDate: string,
): Promise<LeaveApplication[]> {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  const { data, error } = await supabase
    .from("leave_applications")
    .select(
      "id, employee_id, leave_type, from_date, to_date, days, reason, status, created_by, created_at, updated_at",
    )
    .eq("employee_id", employeeId)
    .lte("from_date", toDate)
    .gte("to_date", fromDate)
    .order("from_date")
  if (error) throw new Error(error.message)
  return (data ?? []) as LeaveApplication[]
}

/** Create or update a holiday (leave.manage). */
export async function upsertHoliday(input: {
  id?: string | null
  startsOn: string
  endsOn: string
  name: string
  officeWorking?: boolean
  notes?: string | null
}): Promise<Holiday> {
  return callRpc<Holiday>("holiday_upsert", {
    p_id: input.id ?? null,
    p_starts_on: input.startsOn,
    p_ends_on: input.endsOn,
    p_name: input.name,
    p_office_working: input.officeWorking ?? false,
    p_notes: input.notes ?? null,
  })
}

/** Delete a holiday (leave.manage). */
export async function deleteHoliday(id: string): Promise<void> {
  await callRpc<void>("holiday_delete", { p_id: id })
}

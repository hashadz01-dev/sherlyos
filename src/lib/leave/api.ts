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
  approver: (employeeId: string | null) => ["leave", "approver", employeeId] as const,
  canReview: ["leave", "can-review"] as const,
  reviewQueue: ["leave", "review-queue"] as const,
  audit: (from: string, to: string) => ["leave", "audit", from, to] as const,
}

export type LeaveApprover = {
  route: "field" | "admin"
  name: string
  employee_id: string | null
  employee_code: string | null
}

export type LeaveReviewRow = {
  id: string
  employee_id: string
  employee_name: string
  employee_code: string
  designation: string
  from_date: string
  to_date: string
  days: number
  reason: string
  status: string
  created_at: string
  approver_name: string
}

/** One leave application on the ALM leave-audit trail. */
export type LeaveAuditRow = {
  id: string
  employee_id: string
  employee_name: string
  employee_code: string
  designation: string
  department: string | null
  from_date: string
  to_date: string
  days: number
  reason: string
  status: string
  created_at: string
  approver_name: string
  approver_route: "field" | "admin" | string
  reviewed_by: string | null
  reviewed_by_name: string | null
  reviewed_at: string | null
  review_note: string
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

/** Leave approver name for one employee, or the signed-in employee when omitted. */
export async function getLeaveApprover(employeeId?: string | null): Promise<LeaveApprover | null> {
  return callRpc<LeaveApprover | null>("leave_get_employee_approver", {
    p_employee_id: employeeId ?? null,
  })
}

/** True when the signed-in user reviews field or office leave. */
export async function canReviewLeave(): Promise<boolean> {
  return Boolean(await callRpc<boolean>("leave_can_review", {}))
}

/** Pending leave the signed-in reviewer is allowed to decide. */
export async function listLeaveReviewQueue(): Promise<LeaveReviewRow[]> {
  const rows = await callRpc<LeaveReviewRow[] | null>("leave_list_review_queue", {})
  return rows ?? []
}

/**
 * Leave sent for approval in an inclusive date window, with routed approver
 * and the person who decided it. Scope is enforced by leave_list_audit.
 */
export async function listLeaveAudit(fromDate: string, toDate: string): Promise<LeaveAuditRow[]> {
  const rows = await callRpc<LeaveAuditRow[] | null>("leave_list_audit", {
    p_from: fromDate,
    p_to: toDate,
  })
  return rows ?? []
}

/** Approve or reject one pending leave application. */
export async function decideLeave(input: {
  applicationId: string
  decision: "approved" | "rejected"
  note?: string
}): Promise<LeaveApplication> {
  return callRpc<LeaveApplication>("leave_decide", {
    p_application_id: input.applicationId,
    p_decision: input.decision,
    p_note: input.note ?? "",
  })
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

/**
 * Leave rows overlapping an inclusive IST window. Admin leave readers see every employee.
 */
export async function listLeaveApplicationsInRange(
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

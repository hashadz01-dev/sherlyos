/**
 * Leave audit helpers — status labels, routing copy, and client-side filters.
 * The RPC already scopes rows; this module only shapes what the audit page shows.
 */

import { daysInMonth, parseDateKey, toDateKey } from "@/lib/leave/calendar-grid"
import type { LeaveAuditRow } from "@/lib/leave/api"

export const LEAVE_AUDIT_STATUSES = [
  "all",
  "pending",
  "approved",
  "rejected",
  "cancelled",
] as const

export type LeaveAuditStatusFilter = (typeof LEAVE_AUDIT_STATUSES)[number]

/** Status chip label, matching the Leave audit filter row. */
export function leaveAuditStatusLabel(status: string): string {
  switch (status) {
    case "all":
      return "All"
    case "pending":
      return "Pending"
    case "approved":
      return "Approved"
    case "rejected":
      return "Rejected"
    case "cancelled":
      return "Cancelled"
    default:
      return status
  }
}

/** Badge tone for one application status. */
export function leaveAuditStatusTone(
  status: string,
): "warning" | "success" | "danger" | "neutral" {
  if (status === "approved") return "success"
  if (status === "rejected") return "danger"
  if (status === "cancelled") return "neutral"
  return "warning"
}

/**
 * Who the leave was sent to, and who decided it.
 * Pending rows stay on the routed approver; decided rows name the reviewer.
 */
export function leaveAuditRouteLabel(row: LeaveAuditRow): string {
  const sentTo = row.approver_name?.trim() || "Approver"
  if (row.status === "pending") {
    return `Sent to ${sentTo}`
  }
  const decidedBy = row.reviewed_by_name?.trim() || sentTo
  if (row.status === "approved") {
    return `Approved by ${decidedBy}`
  }
  if (row.status === "rejected") {
    return `Rejected by ${decidedBy}`
  }
  if (row.status === "cancelled") {
    return "Cancelled"
  }
  return sentTo
}

/** Inclusive IST month window (1st through last day) for the selected date. */
export function leaveAuditMonthRange(workDate: string): { from: string; to: string } {
  const { year, month } = parseDateKey(workDate)
  return {
    from: toDateKey(year, month, 1),
    to: toDateKey(year, month, daysInMonth(year, month)),
  }
}

/** Compact day label, e.g. "12 Dec 2026". */
export function formatLeaveAuditDay(dateKey: string): string {
  const { year, month, day } = parseDateKey(dateKey)
  const date = new Date(Date.UTC(year, month - 1, day, 6, 30, 0))
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
}

/** Leave span shown on each audit card. */
export function formatLeaveAuditRange(fromDate: string, toDate: string): string {
  if (fromDate === toDate) return formatLeaveAuditDay(fromDate)
  return `${formatLeaveAuditDay(fromDate)} – ${formatLeaveAuditDay(toDate)}`
}

export type LeaveAuditFilters = {
  search: string
  department: string
  employeeId: string
  status: LeaveAuditStatusFilter
}

/**
 * Filter audit rows after the date window has already been loaded.
 * Search covers name, code, designation, department, reason, and approver copy.
 */
export function filterLeaveAuditRows(
  rows: LeaveAuditRow[],
  filters: LeaveAuditFilters,
): LeaveAuditRow[] {
  const query = filters.search.trim().toLowerCase()
  return rows.filter((row) => {
    if (filters.status !== "all" && row.status !== filters.status) return false
    if (filters.department !== "all" && (row.department ?? "") !== filters.department) {
      return false
    }
    if (filters.employeeId !== "all" && row.employee_id !== filters.employeeId) {
      return false
    }
    if (!query) return true
    const haystack = [
      row.employee_name,
      row.employee_code,
      row.designation,
      row.department ?? "",
      row.reason,
      row.approver_name,
      row.reviewed_by_name ?? "",
      row.review_note,
      leaveAuditRouteLabel(row),
    ]
      .join(" ")
      .toLowerCase()
    return haystack.includes(query)
  })
}

/** Unique departments present on the loaded audit rows, A–Z. */
export function leaveAuditDepartments(rows: LeaveAuditRow[]): string[] {
  const names = new Set<string>()
  for (const row of rows) {
    const name = row.department?.trim()
    if (name) names.add(name)
  }
  return [...names].sort((left, right) => left.localeCompare(right))
}

/** Unique people present on the loaded audit rows, A–Z by name. */
export function leaveAuditPeople(
  rows: LeaveAuditRow[],
): { id: string; label: string }[] {
  const people = new Map<string, string>()
  for (const row of rows) {
    if (!people.has(row.employee_id)) {
      people.set(
        row.employee_id,
        `${row.employee_name} (${row.employee_code})`,
      )
    }
  }
  return [...people.entries()]
    .map(([id, label]) => ({ id, label }))
    .sort((left, right) => left.label.localeCompare(right.label))
}

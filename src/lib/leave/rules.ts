/**
 * ALM leave rules — casual leave entitlement display and permission codes.
 *
 * Linking employee logins (no bulk Auth creation here):
 * 1. Create the user under Users & Role
 * 2. Assign the job role from designation (leave.read + leave.apply live on staff roles)
 * 3. Link the Auth user to the HR employee via link_employee_auth_user
 * 4. Admin keeps Leave approvals nav (placeholder) and Holiday manage
 *
 * Balance display is remaining/entitled after approved leave uses days.
 */

/** Field designations whose leave is approved by Rani Maijo. */
export const FIELD_LEAVE_DESIGNATIONS = [
  "driver",
  "helper",
  "sales executive",
  "store keeper",
] as const

/** True when this designation's leave goes to the field approver. */
export function isFieldLeaveDesignation(designation: string | null | undefined): boolean {
  return FIELD_LEAVE_DESIGNATIONS.includes(
    (designation ?? "").trim().toLowerCase() as (typeof FIELD_LEAVE_DESIGNATIONS)[number],
  )
}

export const LEAVE_READ = "leave.read"
export const LEAVE_APPLY = "leave.apply"
export const LEAVE_MANAGE = "leave.manage"
export const LEAVE_APPROVE = "leave.approve"

export const CASUAL_LEAVE_TYPE = "casual"
export const DEFAULT_CASUAL_ENTITLED = 12

/**
 * Format balance as remaining/entitled. Pending applications do not reduce it.
 * @param entitled - Annual entitlement (defaults to 12)
 * @param used - Approved days already taken
 * @returns Display like "11/12"
 */
export function formatLeaveBalance(
  entitled: number | null | undefined,
  used: number | null | undefined = 0,
): string {
  const total = entitled == null || entitled < 0 ? DEFAULT_CASUAL_ENTITLED : entitled
  const taken = used == null || used < 0 ? 0 : used
  const remaining = Math.max(total - taken, 0)
  return `${remaining}/${total}`
}

/**
 * Current calendar year in IST (matches leave_balances.year seed).
 */
export function leaveIstYear(date: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
    }).format(date),
  )
}

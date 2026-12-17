/**
 * ALM leave rules — casual leave entitlement display and permission codes.
 *
 * Linking employee logins (no bulk Auth creation here):
 * 1. Create the user under Users & Role
 * 2. Assign the job role from designation (leave.read + leave.apply live on staff roles)
 * 3. Link the Auth user to the HR employee via link_employee_auth_user
 * 4. Admin keeps Leave approvals nav (placeholder) and Holiday manage
 *
 * Until the approval chain ships, the UI always shows entitled/entitled (e.g. 12/12).
 */

export const LEAVE_READ = "leave.read"
export const LEAVE_APPLY = "leave.apply"
export const LEAVE_MANAGE = "leave.manage"
export const LEAVE_APPROVE = "leave.approve"

export const CASUAL_LEAVE_TYPE = "casual"
export const DEFAULT_CASUAL_ENTITLED = 12

/**
 * Format balance for display. Until approvals mutate `used`, always show
 * entitled/entitled so pending applications do not reduce the chip.
 * @param entitled - Annual entitlement (defaults to 12)
 * @returns Display like "12/12"
 */
export function formatLeaveBalance(entitled: number | null | undefined): string {
  const total = entitled == null || entitled < 0 ? DEFAULT_CASUAL_ENTITLED : entitled
  return `${total}/${total}`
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

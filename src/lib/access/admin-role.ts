/**
 * Developer has every Admin feature. Screens that still gate on the Admin
 * role code treat Developer the same way.
 */
export function hasAdminAccess(roles: readonly string[]) {
  return roles.includes("admin") || roles.includes("developer")
}

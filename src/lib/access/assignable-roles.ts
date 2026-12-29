/**
 * Roles that stay in the catalog for existing checks, but are not offered
 * when an admin creates a user or assigns a role.
 * Damage Verifier and Statutory verifier are not operator roles on this screen.
 * Leave field approver, Godown Manager, and Employee were removed as user roles.
 */
export const HIDDEN_ASSIGNABLE_ROLE_CODES = new Set([
  "damage_verifier",
  "statutory_verifier",
  // Removed from the catalog. Kept hidden if an old database still lists it.
  "leave_field_approver",
  "godown_manager",
  "employee",
])

/** Drop hidden catalog roles before they reach a role picker. */
export function assignableRoleOptions<T extends { code: string }>(
  roles: readonly T[],
): T[] {
  return roles.filter((role) => !HIDDEN_ASSIGNABLE_ROLE_CODES.has(role.code))
}

/**
 * Role names for the Users & role filter.
 * Uses the catalog so a role such as Developer still appears before anyone holds it.
 */
export function roleFilterNames(
  roles: readonly { code: string; name: string }[],
) {
  return assignableRoleOptions(roles)
    .map((role) => role.name)
    .sort((left, right) => left.localeCompare(right))
}

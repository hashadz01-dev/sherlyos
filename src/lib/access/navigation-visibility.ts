import type { AppNavItem } from "@/types/navigation"

/** Paths that stay Admin/staff-admin unless employees.read or audit.read is granted. */
export const ADMIN_ONLY_NAV_PATHS = [
  "/godowns",
  "/users-roles",
  "/audit",
] as const

/**
 * Cloud-observed Accounts role grants. Navigation tests use this list so a
 * hidden item is not confused with an unauthorized RPC.
 */
export const ACCOUNTS_ROLE_PERMISSIONS = [
  "accounts.godowns.all",
  "damage.inbound.verify",
  "collections.read",
  "collections.record",
  "emails.inbox.read",
  "po_intake.review",
  "employees.read",
  "invoices.issue",
  "invoices.review",
  "orders.capture",
  "orders.verify",
  "products.price.manage",
  "products.price.read",
  "products.read",
  "refill.request",
  "reports.read",
  "shipments.approve",
  "shipments.view",
  "shops.read",
  "shops.read_all",
  "shops.statement.read",
  "statutory.config.prepare",
  "statutory.config.read",
  "stock.read",
  "suppliers.manage",
  "suppliers.read",
] as const

/**
 * Office Manager planning grants for order-to-dispatch. Issues delivery notes
 * the day before, then assigns vehicle/crew before Store Keeper confirms stock consume.
 */
export const OFFICE_MANAGER_ROLE_PERMISSIONS = [
  "deliveries.assign",
  "delivery_notes.issue",
  "delivery_notes.schedule",
  "delivery_runs.manage",
  "dispatch.view",
  "office_manager.godowns.all",
  "operations.monitor",
  "products.read",
  "shops.read",
  // Active shops + route memberships (Routes board); assign stays Admin-only.
  "shops.read_all",
  "vehicles.view",
] as const

export function canSeeNavigationItem(
  item: AppNavItem,
  can: (permission: string) => boolean,
) {
  if (item.anyPermissions && item.anyPermissions.length > 0) {
    return item.anyPermissions.some((permission) => can(permission))
  }
  if (!item.permission) return true
  return can(item.permission)
}

export function visibleNavigationItems(
  items: readonly AppNavItem[],
  can: (permission: string) => boolean,
) {
  return items.filter((item) => canSeeNavigationItem(item, can))
}

/**
 * Sidebar active state. `/orders/verification` is a sibling of the Orders
 * list, not a child that should keep Orders highlighted.
 */
export function isNavigationPathActive(itemTo: string, pathname: string, end?: boolean) {
  if (itemTo === "/") return pathname === "/"
  if (itemTo === "/orders") {
    if (pathname === "/orders") return true
    if (pathname.startsWith("/orders/verification")) return false
    return pathname.startsWith("/orders/")
  }
  if (itemTo === "/receiving") {
    if (pathname === "/receiving") return true
    return pathname.startsWith("/receiving/")
  }
  // Purchase-order review stays under /po-intake/* but the sidebar entry is Email inbox.
  if (itemTo === "/emails") {
    if (pathname === "/emails" || pathname.startsWith("/emails/")) return true
    return pathname === "/po-intake" || pathname.startsWith("/po-intake/")
  }
  if (end) return pathname === itemTo
  return pathname === itemTo || pathname.startsWith(`${itemTo}/`)
}

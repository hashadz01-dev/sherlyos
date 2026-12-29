import type { LucideIcon } from "lucide-react"

export type NavGroup =
  | "Operations"
  | "ALM"
  | "Purchasing & Cost"
  | "Payroll"
  | "Commission & Batta"
  | "Stock"
  | "Master data"
  | "Reports"
  | "Administration"
  | "Help"

export type AppNavItem = {
  to: string
  label: string
  title: string
  description: string
  group: NavGroup
  icon: LucideIcon
  end?: boolean
  /** Keeps the route, its title and access rules, but leaves the item out of the sidebar menu. */
  hideInSidebar?: boolean
  /** Database permission required to show this item. Omitted items stay visible to every signed-in user. */
  permission?: string
  /** Show the item when the user has any one of these permissions. */
  anyPermissions?: string[]
}

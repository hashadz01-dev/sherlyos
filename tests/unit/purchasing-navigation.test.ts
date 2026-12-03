import { describe, expect, it } from "vitest"
import migration from "../../supabase/migrations/20261203120000_m9_1_purchasing_foundation.sql?raw"
import {
  isKnownAppPath,
  navigationGroups,
  navigationItems,
} from "@/app/navigation"
import { canSeeNavigationItem } from "@/lib/access/navigation-visibility"
import { purchasingPermissions, PURCHASING_GROUP } from "@/lib/purchasing/rules"

/** Role grants exactly as the migration seeds them, so the test cannot drift from the database. */
function grantsFor(role: string) {
  const pairs = [...migration.matchAll(/\('([a-z_]+)', '(purchasing\.[a-z_.]+)'\)/g)]
  return new Set(pairs.filter((pair) => pair[1] === role).map((pair) => pair[2]))
}

const purchasingItems = navigationItems.filter((item) => item.group === PURCHASING_GROUP)

function visibleLabels(role: string) {
  const granted = grantsFor(role)
  return purchasingItems
    .filter((item) => canSeeNavigationItem(item, (permission) => granted.has(permission)))
    .map((item) => item.label)
}

describe("Purchasing & Cost navigation", () => {
  it("has exactly five entries in the agreed order", () => {
    expect(purchasingItems.map((item) => item.label)).toEqual([
      "Overview",
      "Tickets",
      "Approvals",
      "Petty Cash",
      "Recurring Costs",
    ])
    expect(purchasingItems.map((item) => item.to)).toEqual([
      "/purchasing",
      "/purchasing/tickets",
      "/purchasing/approvals",
      "/purchasing/petty-cash",
      "/purchasing/recurring",
    ])
  })

  it("registers the group once, right after Operations", () => {
    expect(navigationGroups.filter((group) => group === PURCHASING_GROUP)).toHaveLength(1)
    expect(navigationGroups.indexOf(PURCHASING_GROUP)).toBe(
      navigationGroups.indexOf("Operations") + 1,
    )
  })

  it("does not add screens the plan excludes", () => {
    const banned =
      /daily expenses|vendors?|budgets?|purchases|procurement|goods receiving|settings|reports/i
    for (const item of purchasingItems) {
      expect(item.label).not.toMatch(banned)
      expect(item.to).not.toMatch(banned)
    }
    // No other purchasing route hides under another group.
    const strays = navigationItems.filter(
      (item) => item.to.startsWith("/purchasing") && item.group !== PURCHASING_GROUP,
    )
    expect(strays).toEqual([])
  })

  it("treats every purchasing path, including ticket detail URLs, as a known screen", () => {
    for (const path of ["/purchasing", "/purchasing/tickets", "/purchasing/tickets/abc"]) {
      expect(isKnownAppPath(path)).toBe(true)
    }
  })

  it("uses permission codes that the migration creates", () => {
    for (const code of Object.values(purchasingPermissions)) {
      expect(migration).toContain(`'${code}'`)
    }
  })

  it("shows Admin the review screens but not the ticket-raising grant", () => {
    expect(visibleLabels("admin")).toEqual([
      "Overview",
      "Tickets",
      "Approvals",
      "Petty Cash",
      "Recurring Costs",
    ])
    expect(grantsFor("admin").has(purchasingPermissions.ticketCreate)).toBe(false)
  })

  it("shows Accounts everything except Approvals, and denies it approval", () => {
    expect(visibleLabels("accounts")).toEqual([
      "Overview",
      "Tickets",
      "Petty Cash",
      "Recurring Costs",
    ])
    expect(grantsFor("accounts").has(purchasingPermissions.approve)).toBe(false)
    expect(grantsFor("accounts").has(purchasingPermissions.expenseRecord)).toBe(true)
  })

  it("shows godown and office managers Overview, Tickets and Petty Cash only", () => {
    for (const role of ["godown_manager", "office_manager"]) {
      expect(visibleLabels(role)).toEqual(["Overview", "Tickets", "Petty Cash"])
      expect(grantsFor(role).has(purchasingPermissions.ticketCreate)).toBe(true)
      expect(grantsFor(role).has(purchasingPermissions.approve)).toBe(false)
    }
  })

  it("shows nothing to roles that have no purchasing grants", () => {
    for (const role of ["salesperson", "store_keeper", "driver"]) {
      expect(visibleLabels(role)).toEqual([])
    }
  })

  it("keeps ticket creation to the three requester roles", () => {
    const creators = ["admin", "accounts", "godown_manager", "office_manager", "salesperson"].filter(
      (role) => grantsFor(role).has(purchasingPermissions.ticketCreate),
    )
    expect(creators).toEqual(["accounts", "godown_manager", "office_manager"])
  })
})

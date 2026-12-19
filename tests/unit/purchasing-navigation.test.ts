import { describe, expect, it } from "vitest"
import migration from "../../supabase/migrations/20261203120000_m9_1_purchasing_foundation.sql?raw"
import revokeOfficeManagerPurchasingPayroll from "../../supabase/migrations/20261215120000_office_manager_hide_purchasing_payroll.sql?raw"
import storeKeeperSwap from "../../supabase/migrations/20261219210000_store_keeper_replaces_godown_manager.sql?raw"
import {
  isKnownAppPath,
  navigationGroups,
  navigationItems,
} from "@/app/navigation"
import { canSeeNavigationItem } from "@/lib/access/navigation-visibility"
import { purchasingPermissions, PURCHASING_GROUP } from "@/lib/purchasing/rules"

/** Effective grants: foundation seed, minus later Office Manager purchasing revoke. */
function grantsFor(role: string) {
  const pairs = [...migration.matchAll(/\('([a-z_]+)', '(purchasing\.[a-z_.]+)'\)/g)]
  const granted = new Set(pairs.filter((pair) => pair[1] === role).map((pair) => pair[2]))
  // Store Keeper received the Godown Manager purchasing grants when that role was removed.
  if (role === "store_keeper" && storeKeeperSwap.includes("store_keeper")) {
    for (const pair of pairs) {
      if (pair[1] === "godown_manager") granted.add(pair[2])
    }
  }
  // Later migration strips every purchasing.* / payroll.* grant from office_manager.
  if (
    role === "office_manager" &&
    /code like 'purchasing\.%'/.test(revokeOfficeManagerPurchasingPayroll)
  ) {
    for (const code of [...granted]) {
      if (code.startsWith("purchasing.")) granted.delete(code)
    }
  }
  return granted
}

const purchasingItems = navigationItems.filter((item) => item.group === PURCHASING_GROUP)

function visibleLabels(role: string) {
  const granted = grantsFor(role)
  return purchasingItems
    .filter((item) => canSeeNavigationItem(item, (permission) => granted.has(permission)))
    .map((item) => item.label)
}

describe("Purchasing & Cost navigation", () => {
  it("lists the visible Purchasing & Cost entries in order", () => {
    expect(purchasingItems.map((item) => item.label)).toEqual([
      "Overview",
      "Procurement",
      "Approvals",
      "Petty Cash",
    ])
    expect(purchasingItems.map((item) => item.to)).toEqual([
      "/purchasing",
      "/purchasing/tickets",
      "/purchasing/approvals",
      "/purchasing/petty-cash",
    ])
    expect(navigationItems.some((item) => item.to === "/purchasing/recurring")).toBe(false)
  })

  it("registers the Purchasing & Cost group once, after Operations (ALM may sit between)", () => {
    expect(navigationGroups.filter((group) => group === PURCHASING_GROUP)).toHaveLength(1)
    expect(navigationGroups.indexOf(PURCHASING_GROUP)).toBeGreaterThan(
      navigationGroups.indexOf("Operations"),
    )
  })

  it("does not add screens the plan excludes", () => {
    // "Procurement" is the agreed tickets label; still ban separate Vendors/Budgets/Reports screens.
    const banned =
      /daily expenses|vendors?|budgets?|purchases|goods receiving|settings|reports/i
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
    for (const path of [
      "/purchasing",
      "/purchasing/tickets",
      "/purchasing/tickets/abc",
      "/purchasing/recurring",
    ]) {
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
      "Procurement",
      "Approvals",
      "Petty Cash",
    ])
    expect(grantsFor("admin").has(purchasingPermissions.ticketCreate)).toBe(false)
  })

  it("shows Accounts everything except Approvals, and denies it approval", () => {
    expect(visibleLabels("accounts")).toEqual([
      "Overview",
      "Procurement",
      "Petty Cash",
    ])
    expect(grantsFor("accounts").has(purchasingPermissions.approve)).toBe(false)
    expect(grantsFor("accounts").has(purchasingPermissions.expenseRecord)).toBe(true)
  })

  it("shows store keepers Overview, Procurement and Petty Cash only", () => {
    expect(visibleLabels("store_keeper")).toEqual([
      "Overview",
      "Procurement",
      "Petty Cash",
    ])
    expect(grantsFor("store_keeper").has(purchasingPermissions.ticketCreate)).toBe(true)
    expect(grantsFor("store_keeper").has(purchasingPermissions.approve)).toBe(false)
  })

  it("hides Purchasing & Cost from office managers after the revoke migration", () => {
    expect(visibleLabels("office_manager")).toEqual([])
    expect(grantsFor("office_manager").has(purchasingPermissions.access)).toBe(false)
    expect(grantsFor("office_manager").has(purchasingPermissions.ticketCreate)).toBe(false)
  })

  it("shows nothing to roles that have no purchasing grants", () => {
    for (const role of ["salesperson", "driver"]) {
      expect(visibleLabels(role)).toEqual([])
    }
  })

  it("keeps ticket creation to Accounts and store keepers", () => {
    const creators = ["admin", "accounts", "store_keeper", "office_manager", "salesperson"].filter(
      (role) => grantsFor(role).has(purchasingPermissions.ticketCreate),
    )
    expect(creators).toEqual(["accounts", "store_keeper"])
  })
})

import { describe, expect, it } from "vitest"
import { findNavigationItem, navigationItems } from "@/app/navigation"

const requiredPaths = [
  "/",
  "/orders",
  "/picking",
  "/dispatch",
  "/delivery-runs",
  "/deliveries",
  "/damage",
  "/receiving",
  "/stock-verification",
  "/stock-lot-reconciliation",
  "/refill",
  "/inventory",
  "/masters",
  "/reports",
  "/settings",
]

describe("navigation", () => {
  it("registers every Phase 1 route", () => {
    const paths = navigationItems.map((item) => item.to)
    for (const path of requiredPaths) {
      expect(paths).toContain(path)
    }
  })

  it("gates administration screens on database permissions", () => {
    expect(
      navigationItems.find((item) => item.to === "/employees")?.permission,
    ).toBe("employees.read")
    expect(
      navigationItems.find((item) => item.to === "/godowns")?.label,
    ).toBe("Godowns")
    expect(
      navigationItems.find((item) => item.to === "/audit")?.permission,
    ).toBe("audit.read")
    expect(navigationItems.at(-1)?.to).toBe("/users-roles")
    expect(navigationItems.at(-1)?.label).toBe("Users & role")
  })

  it("matches the overview route only at the root", () => {
    expect(findNavigationItem("/")?.label).toBe("Overview")
    expect(findNavigationItem("/orders")?.title).toBe("Orders")
    expect(findNavigationItem("/orders/verification")?.label).toBe("Order verification")
    expect(findNavigationItem("/orders/verification/abc")?.label).toBe("Order verification")
    expect(findNavigationItem("/receiving")?.label).toBe("Receiving")
    expect(findNavigationItem("/receiving/abc")?.label).toBe("Receiving")
  })

  it("keeps the Master data overview route but hides it from the sidebar", () => {
    expect(findNavigationItem("/masters")?.title).toBe("Master data")
    expect(navigationItems.find((item) => item.to === "/masters")?.hideInSidebar).toBe(true)
    // The individual masters stay in the menu.
    expect(
      navigationItems.find((item) => item.to === "/masters/products")?.hideInSidebar,
    ).toBeFalsy()
  })

  it("keeps Packing registered but hides it from the sidebar", () => {
    const packing = navigationItems.find((item) => item.to === "/picking")
    expect(packing?.label).toBe("Packing")
    expect(packing?.hideInSidebar).toBe(true)
    expect(packing?.anyPermissions).not.toContain("operations.monitor")
  })

  it("gates the Accounts verification queue on orders.verify", () => {
    expect(
      navigationItems.find((item) => item.to === "/orders/verification")?.permission,
    ).toBe("orders.verify")
    expect(
      navigationItems.find((item) => item.to === "/orders/verification")?.label,
    ).toBe("Order verification")
  })
})

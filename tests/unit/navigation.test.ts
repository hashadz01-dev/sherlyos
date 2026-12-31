import { describe, expect, it } from "vitest"
import { findNavigationItem, navigationItems } from "@/app/navigation"

const requiredPaths = [
  "/",
  "/orders",
  "/dispatch",
  "/delivery-runs",
  "/deliveries",
  "/delivery-plan",
  "/damage",
  "/receiving",
  "/stock-verification",
  "/refill",
  "/inventory",
  "/masters",
  "/reports",
  "/settings",
  "/guide",
  "/help",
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
      navigationItems.find((item) => item.to === "/godowns")?.permission,
    ).toBeUndefined()
    expect(
      navigationItems.find((item) => item.to === "/audit")?.permission,
    ).toBe("audit.read")
    expect(navigationItems.at(-1)?.to).toBe("/settings")
    expect(navigationItems.at(-1)?.label).toBe("Settings")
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

  it("removes Packing from the sidebar navigation", () => {
    expect(navigationItems.find((item) => item.to === "/picking")).toBeUndefined()
    expect(navigationItems.find((item) => item.to === "/delivery-plan")?.label).toBe(
      "Delivery plan",
    )
  })

  it("nests Purchase orders under Email inbox in the sidebar", () => {
    expect(navigationItems.find((item) => item.to === "/po-intake")?.hideInSidebar).toBe(true)
    expect(navigationItems.find((item) => item.to === "/emails")?.label).toBe("Email inbox")
  })

  it("hides Stock adjustments from the sidebar", () => {
    expect(navigationItems.find((item) => item.to === "/stock-adjustments")?.hideInSidebar).toBe(
      true,
    )
  })

  it("hides Stock Refill from the sidebar", () => {
    expect(navigationItems.find((item) => item.to === "/refill")?.hideInSidebar).toBe(true)
  })

  it("keeps Payroll Overview, Payroll approval, and Pay packages", () => {
    expect(navigationItems.find((item) => item.to === "/payroll")?.hideInSidebar).toBeFalsy()
    expect(navigationItems.find((item) => item.to === "/payroll/approval")?.hideInSidebar).toBeFalsy()
    expect(navigationItems.find((item) => item.to === "/payroll/employees")?.hideInSidebar).toBeFalsy()
    expect(navigationItems.find((item) => item.to === "/payroll/runs")).toBeUndefined()
    expect(navigationItems.find((item) => item.to === "/payroll/queries")).toBeUndefined()
    expect(navigationItems.find((item) => item.to === "/payroll/audit")).toBeUndefined()
  })

  it("hides Sales Commission from the sidebar", () => {
    expect(navigationItems.find((item) => item.to === "/sales-commission")?.hideInSidebar).toBe(
      true,
    )
  })

  it("keeps Help manual routable and off the sidebar", () => {
    expect(findNavigationItem("/guide")?.title).toBe("Help manual")
    expect(findNavigationItem("/guide/receiving-record")?.to).toBe("/guide")
    expect(navigationItems.find((item) => item.to === "/guide")?.hideInSidebar).toBe(true)
  })

  it("shows Help to every signed-in role", () => {
    const help = navigationItems.find((item) => item.to === "/help")
    expect(help?.label).toBe("Help")
    expect(help?.group).toBe("Help")
    expect(help?.permission).toBeUndefined()
    expect(help?.hideInSidebar).toBeFalsy()
  })

  it("shows Reports only to Accounts and Admin", () => {
    expect(navigationItems.find((item) => item.to === "/reports")?.permission).toBe(
      "reports.read",
    )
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

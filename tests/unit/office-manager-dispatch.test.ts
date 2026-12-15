import { describe, expect, it } from "vitest"
import { navigationItems } from "@/app/navigation"
import {
  OFFICE_MANAGER_ROLE_PERMISSIONS,
  visibleNavigationItems,
} from "@/lib/access/navigation-visibility"
import { dispatchQueueActionLabel } from "@/lib/dispatch/rules"

function officeManagerCan(permission: string) {
  return (OFFICE_MANAGER_ROLE_PERMISSIONS as readonly string[]).includes(permission)
}

describe("Office Manager dispatch ownership", () => {
  it("grants assign, DN issue, and view without confirm or warehouse stock mutations", () => {
    expect(officeManagerCan("deliveries.assign")).toBe(true)
    expect(officeManagerCan("delivery_notes.issue")).toBe(true)
    expect(officeManagerCan("delivery_notes.schedule")).toBe(true)
    expect(officeManagerCan("dispatch.view")).toBe(true)
    expect(officeManagerCan("vehicles.view")).toBe(true)
    expect(officeManagerCan("office_manager.godowns.all")).toBe(true)
    expect(officeManagerCan("products.read")).toBe(true)
    expect(officeManagerCan("dispatch.confirm")).toBe(false)
    expect(officeManagerCan("picking.allocate")).toBe(false)
  })

  it("shows Dispatch, Delivery plan, and Delivery runs in the sidebar, not Packing", () => {
    const visible = visibleNavigationItems(navigationItems, officeManagerCan).filter(
      (item) => !item.hideInSidebar,
    )
    const paths = visible.map((item) => item.to)
    expect(paths).toEqual(
      expect.arrayContaining(["/dispatch", "/delivery-plan", "/delivery-runs", "/deliveries"]),
    )
    expect(paths).not.toContain("/picking")
  })

  it("hides Purchasing & Cost and Payroll sidebar modules", () => {
    const visible = visibleNavigationItems(navigationItems, officeManagerCan).filter(
      (item) => !item.hideInSidebar,
    )
    const paths = visible.map((item) => item.to)
    expect(paths.some((path) => path.startsWith("/purchasing"))).toBe(false)
    expect(paths.some((path) => path.startsWith("/payroll"))).toBe(false)
    expect(officeManagerCan("purchasing.access")).toBe(false)
    expect(officeManagerCan("payroll.access")).toBe(false)
  })

  it("labels preparing unassigned rows as Assign for Office Manager", () => {
    expect(
      dispatchQueueActionLabel({
        kind: "dispatch",
        status: "preparing",
        assignedTo: null,
        canConfirm: false,
        canAssign: true,
      }),
    ).toBe("Assign")
  })

  it("labels preparing assigned rows as Confirm for Godown Manager", () => {
    expect(
      dispatchQueueActionLabel({
        kind: "dispatch",
        status: "preparing",
        assignedTo: "user-1",
        canConfirm: true,
        canAssign: false,
      }),
    ).toBe("Confirm")
  })

  it("keeps handoff prepare CTA on Godown Manager only", () => {
    expect(
      dispatchQueueActionLabel({
        kind: "handoff",
        status: "ready_for_dispatch",
        assignedTo: null,
        canConfirm: true,
        canAssign: false,
      }),
    ).toBe("Prepare")
    expect(
      dispatchQueueActionLabel({
        kind: "handoff",
        status: "ready_for_dispatch",
        assignedTo: null,
        canConfirm: false,
        canAssign: true,
      }),
    ).toBe("View")
  })
})

import { describe, expect, it } from "vitest"
import { navigationGroups, navigationItems } from "@/app/navigation"
import { PAYROLL_GROUP, payrollPermissions } from "@/lib/payroll/rules"

describe("Payroll navigation", () => {
  it("registers the Payroll group after Purchasing & Cost", () => {
    expect(navigationGroups).toContain(PAYROLL_GROUP)
    expect(navigationGroups.indexOf(PAYROLL_GROUP)).toBe(
      navigationGroups.indexOf("Purchasing & Cost") + 1,
    )
  })

  it("exposes core payroll routes under the Payroll group", () => {
    const payrollItems = navigationItems.filter((item) => item.group === PAYROLL_GROUP)
    expect(payrollItems.map((item) => item.to).sort()).toEqual(
      [
        "/payroll",
        "/payroll/audit",
        "/payroll/employees",
        "/payroll/queries",
        "/payroll/runs",
      ].sort(),
    )
    expect(payrollItems.every((item) => item.anyPermissions || item.permission)).toBe(
      true,
    )
    expect(
      payrollItems.some((item) => item.permission === payrollPermissions.audit),
    ).toBe(true)
  })
})

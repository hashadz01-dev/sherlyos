import { describe, expect, it } from "vitest"
import migration from "../../supabase/migrations/20261219180000_leave_approval_chain.sql?raw"
import leavePage from "../../src/features/alm/LeaveApplicationsPage.tsx?raw"
import employeeProfile from "../../src/features/administration/employees/EmployeeProfilePage.tsx?raw"
import myProfile from "../../src/features/alm/MyProfilePage.tsx?raw"
import { formatLeaveBalance, isFieldLeaveDesignation } from "@/lib/leave/rules"

describe("Leave approval routing", () => {
  it("sends field designations to Rani and office designations to Admin", () => {
    expect(isFieldLeaveDesignation("Driver")).toBe(true)
    expect(isFieldLeaveDesignation("Helper")).toBe(true)
    expect(isFieldLeaveDesignation("Sales Executive")).toBe(true)
    expect(isFieldLeaveDesignation("Store Keeper")).toBe(true)
    expect(isFieldLeaveDesignation("Accountant")).toBe(false)
    expect(isFieldLeaveDesignation("Accounts Assistant")).toBe(false)
    expect(isFieldLeaveDesignation("Owner")).toBe(false)
  })

  it("shows remaining casual leave after approved days", () => {
    expect(formatLeaveBalance(12, 0)).toBe("12/12")
    expect(formatLeaveBalance(12, 1)).toBe("11/12")
  })

  it("maps the live chain and shows the approver on both profiles", () => {
    expect(migration).toContain("EMP-0010")
    expect(migration).toContain("store keeper")
    expect(migration).toContain("leave_decide")
    expect(leavePage).toContain("Approve")
    expect(leavePage).not.toContain("Approval chain not configured yet")
    expect(employeeProfile).toContain("Leave approver")
    expect(myProfile).toContain("Leave approver")
    expect(myProfile).toContain("Punch-in device filter")
    expect(myProfile).toContain('access.roles.includes("admin")')
  })
})

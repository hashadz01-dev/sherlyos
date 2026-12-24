import { describe, expect, it } from "vitest"
import migration from "../../supabase/migrations/20261224120000_leave_audit.sql?raw"
import auditPage from "../../src/features/alm/LeaveAuditPage.tsx?raw"
import almHub from "../../src/features/alm/AlmHubPage.tsx?raw"
import leavePage from "../../src/features/alm/LeaveApplicationsPage.tsx?raw"
import type { LeaveAuditRow } from "@/lib/leave/api"
import {
  filterLeaveAuditRows,
  formatLeaveAuditRange,
  leaveAuditMonthRange,
  leaveAuditRouteLabel,
  leaveAuditStatusLabel,
} from "@/lib/leave/audit"

function row(partial: Partial<LeaveAuditRow> & Pick<LeaveAuditRow, "id" | "employee_name">): LeaveAuditRow {
  return {
    employee_id: "emp-1",
    employee_code: "EMP-0001",
    designation: "Helper",
    department: "Warehouse",
    from_date: "2026-12-12",
    to_date: "2026-12-12",
    days: 1,
    reason: "Personal reasons",
    status: "pending",
    created_at: "2026-12-11T04:00:00Z",
    approver_name: "Rani Maijo",
    approver_route: "field",
    reviewed_by: null,
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: "",
    ...partial,
  }
}

describe("Leave audit", () => {
  it("defaults the window to the IST month and labels the routed approver", () => {
    expect(leaveAuditMonthRange("2026-12-24")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    })
    expect(formatLeaveAuditRange("2026-12-12", "2026-12-18")).toContain("Dec")
    expect(leaveAuditRouteLabel(row({ id: "1", employee_name: "A" }))).toBe(
      "Sent to Rani Maijo",
    )
    expect(
      leaveAuditRouteLabel(
        row({
          id: "2",
          employee_name: "A",
          status: "approved",
          reviewed_by_name: "Rani Maijo",
        }),
      ),
    ).toBe("Approved by Rani Maijo")
    expect(leaveAuditStatusLabel("rejected")).toBe("Rejected")
  })

  it("filters by status, department, person, and search text", () => {
    const rows = [
      row({ id: "1", employee_name: "Malvin", status: "pending" }),
      row({
        id: "2",
        employee_id: "emp-2",
        employee_name: "Tinson",
        employee_code: "EMP-0002",
        department: "Office",
        designation: "Accountant",
        status: "approved",
        approver_name: "Admin",
        reviewed_by_name: "Jeffin Pappachan",
        reason: "Family function",
      }),
    ]

    expect(
      filterLeaveAuditRows(rows, {
        search: "",
        department: "all",
        employeeId: "all",
        status: "approved",
      }).map((item) => item.id),
    ).toEqual(["2"])
    expect(
      filterLeaveAuditRows(rows, {
        search: "rani",
        department: "Warehouse",
        employeeId: "emp-1",
        status: "all",
      }).map((item) => item.id),
    ).toEqual(["1"])
  })

  it("ships the audit RPC, overview entry, and read-only page copy", () => {
    expect(migration).toContain("leave_list_audit")
    expect(migration).toContain("Rani Maijo")
    expect(migration).toContain("reviewed_by_name")
    expect(almHub).toContain("/alm/leave-audit")
    expect(almHub).toContain("Leave audit")
    expect(leavePage).toContain("/alm/leave-audit")
    expect(almHub).not.toContain("Leave workflows are not live yet")
    expect(auditPage).toContain("Read-only history of leave sent for approval")
    expect(auditPage).toContain("All departments")
  })
})

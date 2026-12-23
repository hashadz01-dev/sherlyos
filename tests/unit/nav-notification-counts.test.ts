import { describe, expect, it } from "vitest"
import {
  damagePathCount,
  formatNavCount,
  dashboardPathCounts,
  deliveryPlanSidebarCount,
  deliveryPlanTabCounts,
  groupNotificationCount,
  leaveSidebarCount,
  ownPendingLeaveCount,
  payrollApprovalCount,
  pendingAriaLabel,
  purchasingApprovalCount,
} from "@/lib/notifications/nav-counts"
import type { OperationsDashboard } from "@/lib/reports/api"

const dashboard = {
  orders: { visible: true, submitted: 2, held: 1 },
  dispatch: {
    visible: true,
    preparing: 3,
    exception: 1,
    in_transit: 4,
    pending_proof_of_delivery: 2,
  },
  deliveries: { visible: false },
  operations: { visible: true, pending_receiving: 5, pending_verification: 6 },
} as OperationsDashboard

describe("nav notification counts", () => {
  it("shows one leave application as 1 and caps long queues", () => {
    expect(formatNavCount(1)).toBe("1")
    expect(formatNavCount(12)).toBe("12")
    expect(formatNavCount(100)).toBe("99+")
  })

  it("adds routed leave approvals to the person's own pending request", () => {
    const counts = leaveSidebarCount({
      canReview: true,
      canApply: true,
      reviewQueue: [{ id: "leave-1" }] as never,
      myApplications: [
        { status: "pending" },
        { status: "approved" },
      ],
    })
    expect(counts).toEqual({ approvals: 1, apply: 1, sidebar: 2 })
    expect(ownPendingLeaveCount([{ status: "pending" }])).toBe(1)
  })

  it("maps dashboard queues onto the matching sidebar modules", () => {
    expect(dashboardPathCounts(dashboard)).toMatchObject({
      "/orders/verification": 2,
      "/orders": 1,
      "/dispatch": 4,
      "/delivery-runs": 7,
      "/receiving": 5,
      "/stock-verification": 6,
    })
  })

  it("counts payroll, purchasing, damage, and delivery-plan work", () => {
    expect(
      payrollApprovalCount(
        [
          { status: "reviewed", cash_accountant_user_id: null },
          { status: "approved", cash_accountant_user_id: "cash-1" },
        ],
        { isAdmin: false, userId: "cash-1" },
      ),
    ).toBe(1)
    expect(purchasingApprovalCount(2, 1)).toBe(3)
    expect(
      damagePathCount({
        totals: { pending_verification: 3, pending_exceptional: 1 },
      } as never),
    ).toBe(4)
    const tabs = deliveryPlanTabCounts({
      waiting: 2,
      generatedNotes: 1,
      pool: 4,
      godown: 3,
    })
    expect(tabs).toEqual({ plan: 3, pool: 4, godown: 3 })
    expect(deliveryPlanSidebarCount(tabs)).toBe(10)
    expect(
      groupNotificationCount(["/alm/leave", "/alm"], { "/alm/leave": 1 }),
    ).toBe(1)
    expect(pendingAriaLabel("Leave & Applications", 1)).toBe(
      "Leave & Applications, 1 pending item",
    )
  })
})

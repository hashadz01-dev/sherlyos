/**
 * Pending-work counts for sidebar modules and in-page tabs.
 * Each number is a queue the signed-in person can act on, not a live inventory total.
 */
import type { LeaveApplication, LeaveReviewRow } from "@/lib/leave/api"
import type { PayrollRun } from "@/lib/payroll/api"
import type { DamageDashboard } from "@/lib/damage/api"
import type { OperationsDashboard } from "@/lib/reports/api"

/** Cap the pill at 99+ so a long queue cannot stretch the menu. */
export function formatNavCount(count: number) {
  if (count > 99) return "99+"
  return String(count)
}

export type LeaveTabCounts = {
  approvals: number
  apply: number
}

export type DeliveryPlanTabCounts = {
  plan: number
  pool: number
  godown: number
}

export type NavNotificationCounts = {
  byPath: Record<string, number>
  leave: LeaveTabCounts
  deliveryPlan: DeliveryPlanTabCounts
  emailPo: number
}

export const EMPTY_NAV_NOTIFICATION_COUNTS: NavNotificationCounts = {
  byPath: {},
  leave: { approvals: 0, apply: 0 },
  deliveryPlan: { plan: 0, pool: 0, godown: 0 },
  emailPo: 0,
}

/** Own applications still waiting on the leave approver. */
export function ownPendingLeaveCount(
  applications: readonly Pick<LeaveApplication, "status">[] | undefined,
) {
  return (applications ?? []).filter((row) => row.status === "pending").length
}

/**
 * Sidebar Leave & Applications: routed approvals plus the person's own pending
 * request. Reviewers cannot decide their own leave, so the two queues never overlap.
 */
export function leaveSidebarCount(input: {
  canReview: boolean
  canApply: boolean
  reviewQueue: readonly LeaveReviewRow[] | undefined
  myApplications: readonly Pick<LeaveApplication, "status">[] | undefined
}) {
  const approvals = input.canReview ? (input.reviewQueue?.length ?? 0) : 0
  const apply = input.canApply ? ownPendingLeaveCount(input.myApplications) : 0
  return { approvals, apply, sidebar: approvals + apply }
}

/** Payroll approval inbox: Admin sees sent payrolls; the cash accountant sees approved ones assigned to them. */
export function payrollApprovalCount(
  runs: readonly Pick<PayrollRun, "status" | "cash_accountant_user_id">[] | undefined,
  input: { isAdmin: boolean; userId: string | null },
) {
  return (runs ?? []).filter((run) => {
    if (run.status === "reviewed" || run.status === "hr_ok") return input.isAdmin
    if (run.status === "approved") {
      return input.isAdmin || run.cash_accountant_user_id === input.userId
    }
    return false
  }).length
}

export function purchasingApprovalCount(pendingTotal: number | undefined, heldTotal: number | undefined) {
  return (pendingTotal ?? 0) + (heldTotal ?? 0)
}

export function dashboardPathCounts(data: OperationsDashboard | undefined): Record<string, number> {
  if (!data) return {}
  const counts: Record<string, number> = {}
  if (data.orders.visible) {
    counts["/orders/verification"] = data.orders.submitted ?? 0
    counts["/orders"] = data.orders.held ?? 0
  }
  if (data.dispatch.visible) {
    counts["/dispatch"] = (data.dispatch.preparing ?? 0) + (data.dispatch.exception ?? 0)
  }
  if (data.deliveries.visible || data.dispatch.visible) {
    const assigned = data.deliveries.visible
      ? (data.deliveries.assigned_open ?? 0) + (data.deliveries.exception ?? 0)
      : 0
    const dispatched = data.dispatch.visible
      ? (data.dispatch.in_transit ?? 0) +
        (data.dispatch.pending_proof_of_delivery ?? 0) +
        (data.dispatch.exception ?? 0)
      : 0
    // Drivers see their assigned runs. Office staff see in-transit work and missing POD.
    counts["/delivery-runs"] = data.deliveries.visible && !data.dispatch.visible ? assigned : dispatched || assigned
  }
  if (data.operations.visible) {
    counts["/receiving"] = data.operations.pending_receiving ?? 0
    counts["/stock-verification"] = data.operations.pending_verification ?? 0
  }
  return counts
}

export function damagePathCount(damage: DamageDashboard | undefined) {
  if (!damage) return 0
  return (damage.totals.pending_verification ?? 0) + (damage.totals.pending_exceptional ?? 0)
}

export function deliveryPlanTabCounts(input: {
  waiting: number
  generatedNotes: number
  pool: number
  godown: number
}): DeliveryPlanTabCounts {
  return {
    // Plan still has notes that need a day, plus created notes that have not gone to godown.
    plan: input.waiting + input.generatedNotes,
    pool: input.pool,
    godown: input.godown,
  }
}

export function deliveryPlanSidebarCount(tabs: DeliveryPlanTabCounts) {
  return tabs.plan + tabs.pool + tabs.godown
}

/** Sum visible item counts so a closed section still shows that work is waiting. */
export function groupNotificationCount(
  paths: readonly string[],
  byPath: Record<string, number>,
) {
  return paths.reduce((sum, path) => sum + (byPath[path] ?? 0), 0)
}

export function pendingAriaLabel(label: string, count: number) {
  if (count <= 0) return undefined
  const noun = count === 1 ? "pending item" : "pending items"
  return `${label}, ${count} ${noun}`
}

/**
 * Live pending-work counts for the sidebar and matching page tabs.
 * Query keys match the module screens so approve/reject/apply updates the badges.
 */
import { useQuery } from "@tanstack/react-query"
import { useAuth } from "@/hooks/use-auth"
import { useAccess } from "@/lib/access/use-access"
import { getDamageDashboard } from "@/lib/damage/api"
import { listDeliveryNotes, listVerifiedOrdersWithoutDn } from "@/lib/delivery-notes/api"
import {
  deliveryScheduleKeys,
  listDeliveryRuns,
  listDeliverySchedule,
} from "@/lib/delivery-schedule/api"
import { addDays, businessToday, unscheduledRows } from "@/lib/delivery-schedule/rules"
import {
  canReviewLeave,
  leaveKeys,
  listLeaveReviewQueue,
  listMyLeaveApplications,
} from "@/lib/leave/api"
import { hasAdminAccess } from "@/lib/access/admin-role"
import {
  countPendingDeliveryAttendance,
  deliveryAttendanceKeys,
} from "@/lib/attendance/delivery-attendance"
import { ATTENDANCE_VERIFY } from "@/lib/attendance/rules"
import { countOpenHelpdeskRequests, helpdeskKeys } from "@/lib/helpdesk/api"
import { HELPDESK_MANAGE } from "@/lib/helpdesk/rules"
import { LEAVE_APPLY, LEAVE_APPROVE } from "@/lib/leave/rules"
import {
  dashboardPathCounts,
  damagePathCount,
  deliveryPlanSidebarCount,
  deliveryPlanTabCounts,
  EMPTY_NAV_NOTIFICATION_COUNTS,
  leaveSidebarCount,
  payrollApprovalCount,
  purchasingApprovalCount,
  type NavNotificationCounts,
} from "@/lib/notifications/nav-counts"
import { listPayrollRuns, payrollKeys } from "@/lib/payroll/api"
import { payrollNavPermissions } from "@/lib/payroll/rules"
import { listPoQueue } from "@/lib/po-intake/api"
import { PO_INTAKE_REVIEW_PERMISSION } from "@/lib/po-intake/rules"
import { listTickets } from "@/lib/purchasing/api"
import { purchasingPermissions } from "@/lib/purchasing/rules"
import { canAny, operationsReportPermissions } from "@/lib/reports/access"
import { getOperationsDashboard, reportKeys } from "@/lib/reports/api"

/** Poll so a newly submitted leave or order appears without a full reload. */
const notifyQuery = {
  staleTime: 15_000,
  refetchInterval: 30_000,
  refetchOnWindowFocus: true,
} as const

const GODOWN_HISTORY_DAYS = 14

const purchasingPendingFilters = {
  view: "all" as const,
  status: "submitted",
  priority: "",
  categoryId: "",
  branchId: "",
  search: "",
  createdFrom: "",
  createdTo: "",
  page: 1,
  pageSize: 50,
}

export function useNavNotificationCounts(): NavNotificationCounts {
  const access = useAccess()
  const { session } = useAuth()
  const userId = session?.user.id
  const ready = Boolean(userId) && !access.loading

  const canLeaveNav = access.can(LEAVE_APPLY) || access.can(LEAVE_APPROVE)
  const canApplyLeave = access.can(LEAVE_APPLY)
  const canOps = canAny(access, operationsReportPermissions)
  const canDamage = access.can("damage.read") || access.can("damage.inbound.verify")
  const canPurchasingApprove = access.can(purchasingPermissions.approve)
  const canPayroll = canAny(access, payrollNavPermissions)
  const canPoQueue = access.can(PO_INTAKE_REVIEW_PERMISSION) || access.can("emails.inbox.read")
  const canIssueNotes = access.can("delivery_notes.issue")
  const canPlan =
    canIssueNotes ||
    access.can("delivery_notes.schedule") ||
    access.can("delivery_runs.manage") ||
    access.can("delivery_runs.receive") ||
    access.can("operations.monitor")
  const canReceiveRuns = access.can("delivery_runs.receive")
  const planningView =
    access.can("delivery_notes.schedule") ||
    access.can("delivery_runs.manage") ||
    canIssueNotes ||
    (access.can("operations.monitor") &&
      !access.can("delivery_notes.schedule") &&
      !access.can("delivery_runs.manage") &&
      !canIssueNotes)

  const reviewAccess = useQuery({
    queryKey: leaveKeys.canReview,
    queryFn: canReviewLeave,
    enabled: ready && canLeaveNav,
    ...notifyQuery,
  })
  const canReview = reviewAccess.data === true || (access.can(LEAVE_APPROVE) && hasAdminAccess(access.roles))

  const reviewQueue = useQuery({
    queryKey: leaveKeys.reviewQueue,
    queryFn: listLeaveReviewQueue,
    enabled: ready && canReview,
    ...notifyQuery,
  })
  const myApplications = useQuery({
    queryKey: leaveKeys.myApplications,
    queryFn: listMyLeaveApplications,
    enabled: ready && canApplyLeave,
    ...notifyQuery,
  })

  const dashboard = useQuery({
    queryKey: reportKeys.dashboard(userId, ""),
    queryFn: () => getOperationsDashboard(null),
    enabled: ready && canOps,
    ...notifyQuery,
  })
  const damage = useQuery({
    queryKey: reportKeys.damageDashboard(userId, ""),
    queryFn: () => getDamageDashboard(null),
    enabled: ready && canDamage,
    ...notifyQuery,
  })

  const purchasingPending = useQuery({
    queryKey: ["purchasing-approvals", "pending"],
    queryFn: () => listTickets(purchasingPendingFilters),
    enabled: ready && canPurchasingApprove,
    ...notifyQuery,
  })
  const purchasingHeld = useQuery({
    queryKey: ["purchasing-approvals", "on_hold"],
    queryFn: () => listTickets({ ...purchasingPendingFilters, status: "on_hold" }),
    enabled: ready && canPurchasingApprove,
    ...notifyQuery,
  })

  const payrollRuns = useQuery({
    queryKey: payrollKeys.runs,
    queryFn: listPayrollRuns,
    enabled: ready && canPayroll,
    ...notifyQuery,
  })

  const poQueue = useQuery({
    queryKey: ["po-queue", "open"],
    queryFn: () => listPoQueue("open"),
    enabled: ready && canPoQueue,
    ...notifyQuery,
  })

  const schedule = useQuery({
    queryKey: deliveryScheduleKeys.schedule,
    queryFn: listDeliverySchedule,
    enabled: ready && canPlan && planningView,
    ...notifyQuery,
  })
  const pendingOrders = useQuery({
    queryKey: ["verified-orders-without-dn"],
    queryFn: listVerifiedOrdersWithoutDn,
    // Same readers as list_verified_orders_without_dn: issuers, planners, monitors.
    // Salesperson and Store Keeper stay off this queue, so the shell does not 403.
    enabled: ready && (canIssueNotes || (canPlan && planningView)),
    ...notifyQuery,
  })
  const generatedNotes = useQuery({
    queryKey: ["delivery-notes", "generated"],
    queryFn: () => listDeliveryNotes({ status: "generated" }),
    enabled: ready && canIssueNotes,
    ...notifyQuery,
  })
  const godownFrom = addDays(businessToday(), -GODOWN_HISTORY_DAYS)
  // Store Keeper inbox waits on sent sheets. Office planning still has drafts to send.
  const godownStatus = canReceiveRuns && !planningView ? "sent" : "draft"
  const godownRuns = useQuery({
    queryKey: deliveryScheduleKeys.runs(godownFrom, "", godownStatus),
    queryFn: () => listDeliveryRuns({ from: godownFrom, status: godownStatus }),
    enabled: ready && canPlan,
    ...notifyQuery,
  })
  const canVerifyDelivery = access.can(ATTENDANCE_VERIFY)
  const deliveryPending = useQuery({
    queryKey: deliveryAttendanceKeys.pendingCount,
    queryFn: countPendingDeliveryAttendance,
    enabled: ready && canVerifyDelivery,
    ...notifyQuery,
  })
  const canManageHelpdesk = access.can(HELPDESK_MANAGE)
  const helpdeskOpen = useQuery({
    queryKey: helpdeskKeys.openCount,
    queryFn: countOpenHelpdeskRequests,
    enabled: ready && canManageHelpdesk,
    ...notifyQuery,
  })

  if (!ready) return EMPTY_NAV_NOTIFICATION_COUNTS

  const leave = leaveSidebarCount({
    canReview,
    canApply: canApplyLeave,
    reviewQueue: reviewQueue.data,
    myApplications: myApplications.data,
  })
  const deliveryPlan = deliveryPlanTabCounts({
    waiting: unscheduledRows(schedule.data ?? []).length,
    generatedNotes: generatedNotes.data?.length ?? 0,
    pool: Array.isArray(pendingOrders.data) ? pendingOrders.data.length : 0,
    godown: godownRuns.data?.length ?? 0,
  })
  const emailPo = poQueue.data?.length ?? 0

  const byPath: Record<string, number> = {
    ...dashboardPathCounts(dashboard.data),
  }
  if (canLeaveNav) byPath["/alm/leave"] = leave.sidebar
  if (canDamage) byPath["/damage"] = damagePathCount(damage.data)
  if (canPurchasingApprove) {
    byPath["/purchasing/approvals"] = purchasingApprovalCount(
      purchasingPending.data?.total,
      purchasingHeld.data?.total,
    )
  }
  if (canPayroll) {
    byPath["/payroll/approval"] = payrollApprovalCount(payrollRuns.data, {
      isAdmin: hasAdminAccess(access.roles),
      userId: userId ?? null,
    })
  }
  if (canPoQueue) byPath["/emails"] = emailPo
  if (canIssueNotes) byPath["/deliveries"] = generatedNotes.data?.length ?? 0
  if (canPlan) byPath["/delivery-plan"] = deliveryPlanSidebarCount(deliveryPlan)
  if (canManageHelpdesk) byPath["/help"] = helpdeskOpen.data ?? 0
  if (canVerifyDelivery) {
    byPath["/alm/attendance-verification"] = deliveryPending.data ?? 0
  }

  return {
    byPath,
    leave: { approvals: leave.approvals, apply: leave.apply },
    deliveryPlan,
    emailPo,
  }
}

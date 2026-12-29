/** Dispatch sidecar statuses. Order.status stays verified until cancel. */
export const dispatchRequestStatuses = [
  "ready_for_dispatch",
  "preparing",
  "dispatched",
  "in_transit",
  "delivered",
  "exception",
  "cancelled",
] as const

export type DispatchRequestStatus = (typeof dispatchRequestStatuses)[number]

export const dispatchStatusLabel: Record<DispatchRequestStatus, string> = {
  ready_for_dispatch: "Ready for dispatch",
  preparing: "Preparing",
  dispatched: "Dispatched",
  in_transit: "Out for delivery",
  delivered: "Delivered",
  exception: "Delivery exception",
  cancelled: "Cancelled",
}

export const dispatchStatusTone: Record<
  DispatchRequestStatus,
  "neutral" | "info" | "success" | "warning" | "danger"
> = {
  ready_for_dispatch: "success",
  preparing: "warning",
  dispatched: "info",
  in_transit: "info",
  delivered: "success",
  exception: "danger",
  cancelled: "danger",
}

export const dispatchEventLabel: Record<string, string> = {
  prepared: "Dispatch prepared",
  cancelled: "Dispatch cancelled",
  dispatched: "Stock consumed",
  assigned: "Delivery assigned",
  driver_copy_sent: "Invoice copy sent to driver",
  driver_copy_acknowledged: "Driver acknowledged invoice copy",
  stock_onboarded: "Stock onboarded into the vehicle",
  in_transit: "Out for delivery",
  delivered: "Delivery acknowledged",
  exception_recorded: "Delivery exception",
  partial_recorded: "Partial delivery recorded",
  return_posted: "Delivery return posted",
  return_closed_missing: "Missing return closed",
}

export const deliveryReturnStatusLabel: Record<string, string> = {
  awaiting_handback: "Awaiting driver handback",
  handed_back: "Handed back — awaiting count",
  counted: "Counted — awaiting approval",
  approved: "Approved — awaiting stock posting",
  posted: "Returned to stock",
  closed_missing: "Closed — missing, no stock credit",
  cancelled: "Return cancelled",
}

export const deliveryReturnStatusTone: Record<
  string,
  "neutral" | "info" | "success" | "warning" | "danger"
> = {
  awaiting_handback: "warning",
  handed_back: "info",
  counted: "info",
  approved: "warning",
  posted: "success",
  closed_missing: "danger",
  cancelled: "danger",
}

export const deliveryReturnEventLabel: Record<string, string> = {
  opened: "Return opened",
  handed_back: "Driver handback",
  counted: "Store Keeper count",
  approved: "Store Keeper approved",
  returned_to_count: "Sent back to count",
  posted: "Stock credited",
  closed_missing: "Closed as missing",
  cancelled: "Return cancelled",
}

export const vehicleTypeLabel: Record<string, string> = {
  pickup: "Pickup",
  light_commercial: "Light Commercial Vehicle",
  medium_commercial: "Medium Commercial Vehicle",
  heavy_commercial: "Heavy Commercial Vehicle",
  truck: "Truck",
  van: "Van",
  two_wheeler: "Two-wheeler",
  other: "Other Goods Carrier",
}

export const DISPATCH_ASSIGNEE_EMPTY_MESSAGE =
  "No drivers are available for this godown. Add a Driver in Users & role and assign them to the godown."

/**
 * Drivers open this screen from Delivery runs. Store Keepers
 * and Office Managers open it from the Dispatch queue. Do not send a
 * driver to /dispatch.
 */
export function dispatchDetailBackLink(input: {
  canConfirmDispatch: boolean
  canExecuteDelivery: boolean
}) {
  if (input.canExecuteDelivery && !input.canConfirmDispatch) {
    return { to: "/delivery-runs", label: "Back to delivery runs" }
  }
  return { to: "/dispatch", label: "Back to dispatch" }
}

/** Queue CTA: GM prepares/confirms after the delivery-plan crew is on the dispatch. */
export function dispatchQueueActionLabel(input: {
  kind: "handoff" | "dispatch"
  status: DispatchRequestStatus
  assignedTo: string | null | undefined
  canConfirm: boolean
  canAssign: boolean
}) {
  if (input.kind === "handoff") {
    return input.canConfirm ? "Prepare" : "View"
  }
  if (
    input.status === "preparing" &&
    input.canAssign &&
    !input.assignedTo
  ) {
    return "Assign"
  }
  if (input.status === "preparing" && input.canConfirm && input.assignedTo) {
    return "Confirm"
  }
  return "Open"
}

/**
 * Delivery person + vehicle are assigned on the preparing document,
 * before Confirm dispatch consumes stock.
 */
export function canAssignDeliveryBeforeConfirm(
  status: DispatchRequestStatus,
  stockConsumed: boolean,
) {
  return status === "preparing" && !stockConsumed
}

/** @deprecated Use canAssignDeliveryBeforeConfirm — assignment is pre-confirm. */
export function canReassignDelivery(
  status: DispatchRequestStatus,
  stockConsumed: boolean,
) {
  return canAssignDeliveryBeforeConfirm(status, stockConsumed)
}

/** Start requires a posted dispatch, assigned crew, acknowledged invoice copy, and onboarded stock. */
export function canStartDelivery(input: {
  status: DispatchRequestStatus
  assignedTo: string | null
  vehicleId: string | null
  driverCopyAcknowledgedAt?: string | null
  stockOnboardedAt?: string | null
}) {
  return (
    input.status === "dispatched" &&
    Boolean(input.assignedTo) &&
    Boolean(input.vehicleId) &&
    Boolean(input.driverCopyAcknowledgedAt) &&
    Boolean(input.stockOnboardedAt)
  )
}

export type DriverHandoverStep =
  | "waiting_send"
  | "acknowledge"
  | "onboard"
  | "start"
  | "continue"

/** Next driver action before the existing start / POD path. */
export function driverHandoverStep(input: {
  status: DispatchRequestStatus
  driverCopySentAt?: string | null
  driverCopyAcknowledgedAt?: string | null
  stockOnboardedAt?: string | null
}): DriverHandoverStep | null {
  if (input.status === "in_transit") return "continue"
  if (input.status !== "dispatched") return null
  if (!input.driverCopySentAt) return "waiting_send"
  if (!input.driverCopyAcknowledgedAt) return "acknowledge"
  if (!input.stockOnboardedAt) return "onboard"
  return "start"
}

export function driverHandoverStepLabel(step: DriverHandoverStep | null) {
  switch (step) {
    case "waiting_send":
      return "Waiting for invoice copy"
    case "acknowledge":
      return "Acknowledge invoice copy"
    case "onboard":
      return "Stock onboarded into the vehicle"
    case "start":
      return "Start delivery"
    case "continue":
      return "Continue delivery"
    default:
      return null
  }
}

export function isStaleDispatchVersion(error: { message: string; code?: string }) {
  return error.code === "PT409" || /changed by someone else/i.test(error.message)
}

/** Dual-write off is a hard dispatch blocker; there is no aggregate-only fallback. */
export function cutoverBlocksDispatch(input: {
  dual_write_enabled: boolean
  aggregate_only_blocked: boolean
}) {
  if (!input.dual_write_enabled) {
    return "Lot-aware dispatch requires dual-write to be enabled. Aggregate-only stock has no valid lot identities."
  }
  return null
}

/** Dual-write off is a hard return-posting blocker; there is no aggregate credit path. */
export function cutoverBlocksDeliveryReturn(dualWriteEnabled: boolean) {
  if (!dualWriteEnabled) {
    return "Lot-aware delivery returns require dual-write. Aggregate-only credit is not allowed."
  }
  return null
}

/**
 * Mirrors the server's partial-delivery quantity rules so the form can flag
 * mistakes before proof assets are uploaded.
 * @returns A message to show, or null when the quantities are valid.
 */
export function partialDeliveryQuantityError(
  lines: { order_line_id: string; sku: string; dispatched_cases: number }[],
  quantities: Record<string, string>,
): string | null {
  let dispatched = 0
  let delivered = 0
  for (const line of lines) {
    const raw = (quantities[line.order_line_id] ?? "0").trim()
    const qty = raw === "" ? 0 : Number(raw)
    if (!Number.isInteger(qty) || qty < 0) {
      return `Enter a whole number of cases for ${line.sku}.`
    }
    if (qty > line.dispatched_cases) {
      return `${line.sku} cannot exceed ${line.dispatched_cases} dispatched.`
    }
    dispatched += line.dispatched_cases
    delivered += qty
  }
  if (delivered < 1 || delivered >= dispatched) {
    return "Partial delivery needs some, but not all, cases delivered."
  }
  return null
}

export function lotClassificationTotal(input: {
  delivered_cases: number
  saleable_cases: number
  damaged_cases: number
  uncertain_cases: number
  missing_cases: number
}) {
  return (
    input.delivered_cases +
    input.saleable_cases +
    input.damaged_cases +
    input.uncertain_cases +
    input.missing_cases
  )
}

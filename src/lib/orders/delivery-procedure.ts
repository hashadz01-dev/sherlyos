/** Shop-facing delivery steps shown on the order record. */

export type DeliveryProcedureState = "done" | "current" | "upcoming" | "blocked"

export type DeliveryProcedureStep = {
  id: string
  label: string
  detail: string
  state: DeliveryProcedureState
}

export type OrderDeliveryProgress = {
  id: string
  request_number: string
  status: string
  dispatched_at: string | null
  in_transit_at: string | null
  delivered_at: string | null
  recipient_name: string | null
  delivery_outcome: string | null
  exception_reason: string | null
}

export type DeliveryProcedureInput = {
  orderStatus: string
  dnStatus: string | null
  dnNumber: string | null
  pickingStatus: string | null
  dispatchStatus: string | null
  dispatchNumber: string | null
  deliveredAt: string | null
  recipientName: string | null
  exceptionReason: string | null
}

function step(
  id: string,
  label: string,
  detail: string,
  state: DeliveryProcedureState,
): DeliveryProcedureStep {
  return { id, label, detail, state }
}

/**
 * Build the delivery procedure a salesperson reads on the order.
 * Later warehouse states mark earlier steps done, even when packing
 * status was left on ready for dispatch after the shop received the goods.
 */
export function orderDeliveryProcedure(
  input: DeliveryProcedureInput,
): DeliveryProcedureStep[] {
  const submitted =
    input.orderStatus === "submitted" ||
    input.orderStatus === "held" ||
    input.orderStatus === "verified" ||
    input.orderStatus === "cancelled"
  const verified = input.orderStatus === "verified"
  const noteIssued = Boolean(input.dnStatus)
  const noteAccepted = input.dnStatus === "acknowledged"
  const packed =
    input.pickingStatus === "ready_for_dispatch" ||
    input.dispatchStatus === "preparing" ||
    input.dispatchStatus === "dispatched" ||
    input.dispatchStatus === "in_transit" ||
    input.dispatchStatus === "delivered" ||
    input.dispatchStatus === "exception"
  const dispatched =
    input.dispatchStatus === "dispatched" ||
    input.dispatchStatus === "in_transit" ||
    input.dispatchStatus === "delivered" ||
    input.dispatchStatus === "exception"
  const delivered = input.dispatchStatus === "delivered"
  const failed = input.dispatchStatus === "exception"
  const cancelled = input.orderStatus === "cancelled"

  const current = cancelled
    ? "cancelled"
    : input.orderStatus === "draft"
      ? "submit"
      : input.orderStatus === "held"
        ? "correct"
        : input.orderStatus === "submitted"
          ? "verify"
          : failed
            ? "failed"
            : delivered
              ? "delivered"
              : dispatched
                ? "transit"
                : packed
                  ? "dispatch"
                  : noteAccepted
                    ? "pack"
                    : noteIssued
                      ? "accept"
                      : verified
                        ? "note"
                        : "verify"

  const stateFor = (id: string, done: boolean): DeliveryProcedureState => {
    if (cancelled && id !== "submit") return done ? "done" : "blocked"
    if (failed && (id === "transit" || id === "delivered")) return "blocked"
    // A finished delivery stays Done rather than remaining the current step.
    if (delivered && id === "delivered") return "done"
    if (current === id) return failed && id === "failed" ? "blocked" : "current"
    if (done) return "done"
    return "upcoming"
  }

  const steps: DeliveryProcedureStep[] = [
    step(
      "submit",
      "Submitted",
      submitted ? "The shop order was submitted." : "Submit the shop order.",
      stateFor("submit", submitted),
    ),
    step(
      "verify",
      "Accounts verification",
      verified
        ? "Accounts verified the order."
        : input.orderStatus === "held"
          ? "Accounts held the order for correction."
          : "Accounts reviews the order before delivery starts.",
      stateFor("verify", verified),
    ),
    step(
      "note",
      "Delivery note",
      noteIssued
        ? `Delivery note ${input.dnNumber ?? ""}`.trim() + " was issued."
        : "Office Manager sends the delivery note.",
      stateFor("note", noteIssued),
    ),
    step(
      "accept",
      "Run sheet accepted",
      noteAccepted
        ? "The store accepted the run sheet that carries this delivery note."
        : "The store accepts the run sheet before packing.",
      stateFor("accept", noteAccepted),
    ),
    step(
      "pack",
      "Packed",
      packed
        ? "The order is packed and ready to leave the godown."
        : "The godown packs the verified order.",
      stateFor("pack", packed),
    ),
    step(
      "dispatch",
      "Dispatched",
      dispatched
        ? `Dispatch ${input.dispatchNumber ?? ""}`.trim() + " left the godown."
        : "The packed order is dispatched to the shop.",
      stateFor("dispatch", dispatched),
    ),
    step(
      "transit",
      "Out for delivery",
      failed
        ? input.exceptionReason?.trim() || "Delivery did not complete."
        : delivered
          ? "The vehicle reached the shop."
          : dispatched
            ? "The order is on the way to the shop."
            : "The vehicle takes the order to the shop.",
      stateFor("transit", delivered || failed),
    ),
    step(
      "delivered",
      "Delivered",
      delivered
        ? input.recipientName
          ? `Received by ${input.recipientName}.`
          : "The shop received the order."
        : "The shop confirms receipt.",
      stateFor("delivered", delivered),
    ),
  ]

  if (input.orderStatus === "held") {
    steps.splice(
      2,
      0,
      step("correct", "Correction", "Correct the held order and submit it again.", "current"),
    )
  }

  if (cancelled) {
    steps.push(step("cancelled", "Cancelled", "This order was cancelled.", "blocked"))
  }

  if (failed) {
    steps.push(
      step(
        "failed",
        "Delivery failed",
        input.exceptionReason?.trim() || "The delivery did not complete.",
        "blocked",
      ),
    )
  }

  return steps
}

/** Current procedure sentence for the order header. */
export function orderDeliveryProcedureSummary(steps: DeliveryProcedureStep[]) {
  const active =
    steps.find((item) => item.state === "current" || item.state === "blocked") ??
    steps[steps.length - 1]
  return active?.detail ?? "Delivery procedure is not available."
}

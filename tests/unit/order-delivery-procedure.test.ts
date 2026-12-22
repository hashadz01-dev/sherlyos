import { describe, expect, it } from "vitest"
import {
  orderDeliveryProcedure,
  orderDeliveryProcedureSummary,
} from "@/lib/orders/delivery-procedure"
import { nextOrderPickingAction } from "@/lib/picking/rules"

describe("order delivery procedure", () => {
  it("marks a delivered shop order complete even when packing stayed ready for dispatch", () => {
    const steps = orderDeliveryProcedure({
      orderStatus: "verified",
      dnStatus: "acknowledged",
      dnNumber: "DN-20261110-000018",
      pickingStatus: "ready_for_dispatch",
      dispatchStatus: "delivered",
      dispatchNumber: "DS-20261110-000005",
      deliveredAt: "2026-11-10T05:06:37.628186+00",
      recipientName: "AJ Stores",
      exceptionReason: null,
    })

    expect(steps.every((step) => step.state === "done")).toBe(true)
    expect(orderDeliveryProcedureSummary(steps)).toBe("Received by AJ Stores.")
  })

  it("keeps verification as the current step for a submitted order", () => {
    const steps = orderDeliveryProcedure({
      orderStatus: "submitted",
      dnStatus: null,
      dnNumber: null,
      pickingStatus: null,
      dispatchStatus: null,
      dispatchNumber: null,
      deliveredAt: null,
      recipientName: null,
      exceptionReason: null,
    })

    expect(steps.find((step) => step.id === "submit")?.state).toBe("done")
    expect(steps.find((step) => step.id === "verify")?.state).toBe("current")
    expect(steps.find((step) => step.id === "delivered")?.state).toBe("upcoming")
  })

  it("does not tell the order page to prepare dispatch after delivery", () => {
    expect(
      nextOrderPickingAction({
        orderStatus: "verified",
        dnStatus: "acknowledged",
        pickingStatus: "ready_for_dispatch",
        hasShortage: false,
        cutoverBlocked: false,
        fulfilmentStatus: "fulfilled",
        dispatchStatus: "delivered",
      }),
    ).toBe("Delivered to the shop.")
  })
})

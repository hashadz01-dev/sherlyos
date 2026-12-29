import { describe, expect, it } from "vitest"
import {
  DISPATCH_ASSIGNEE_EMPTY_MESSAGE,
  canReassignDelivery,
  dispatchDetailBackLink,
  canStartDelivery,
  driverHandoverStep,
  cutoverBlocksDeliveryReturn,
  cutoverBlocksDispatch,
  isStaleDispatchVersion,
  lotClassificationTotal,
  partialDeliveryQuantityError,
} from "@/lib/dispatch/rules"

describe("dispatch rules", () => {
  it("accepts only some, but not all, cases for a partial delivery", () => {
    const lines = [
      { order_line_id: "a", sku: "A", dispatched_cases: 2 },
      { order_line_id: "b", sku: "B", dispatched_cases: 1 },
    ]
    expect(partialDeliveryQuantityError(lines, { a: "1", b: "0" })).toBeNull()
    expect(partialDeliveryQuantityError(lines, { a: "2", b: "" })).toBeNull()
    expect(partialDeliveryQuantityError(lines, {})).toMatch(/some, but not all/)
    expect(partialDeliveryQuantityError(lines, { a: "2", b: "1" })).toMatch(/some, but not all/)
    expect(partialDeliveryQuantityError(lines, { a: "3" })).toMatch(/cannot exceed 2/)
    expect(partialDeliveryQuantityError(lines, { a: "1.5" })).toMatch(/whole number/)
    expect(partialDeliveryQuantityError(lines, { a: "-1" })).toMatch(/whole number/)
  })

  it("blocks dispatch while dual-write is off", () => {
    expect(
      cutoverBlocksDispatch({ dual_write_enabled: false, aggregate_only_blocked: false }),
    ).toMatch(/dual-write/)
    expect(
      cutoverBlocksDispatch({ dual_write_enabled: true, aggregate_only_blocked: true }),
    ).toBeNull()
  })

  it("treats PT409 as a stale dispatch version", () => {
    expect(isStaleDispatchVersion({ message: "nope", code: "PT409" })).toBe(true)
    expect(isStaleDispatchVersion({ message: "dispatch was changed by someone else" })).toBe(true)
    expect(isStaleDispatchVersion({ message: "insufficient unreserved stock" })).toBe(false)
  })

  it("blocks delivery-return posting while dual-write is off", () => {
    expect(cutoverBlocksDeliveryReturn(false)).toMatch(/dual-write/)
    expect(cutoverBlocksDeliveryReturn(true)).toBeNull()
  })

  it("requires lot classification to consume the dispatched grain", () => {
    expect(
      lotClassificationTotal({
        delivered_cases: 1,
        saleable_cases: 2,
        damaged_cases: 1,
        uncertain_cases: 0,
        missing_cases: 1,
      }),
    ).toBe(5)
  })

  it("sends delivery personnel back to delivery runs and managers to dispatch", () => {
    expect(
      dispatchDetailBackLink({ canConfirmDispatch: false, canExecuteDelivery: true }),
    ).toEqual({ to: "/delivery-runs", label: "Back to delivery runs" })
    expect(
      dispatchDetailBackLink({ canConfirmDispatch: true, canExecuteDelivery: false }),
    ).toEqual({ to: "/dispatch", label: "Back to dispatch" })
  })

  it("explains an empty delivery-personnel list instead of a blank dropdown", () => {
    expect(DISPATCH_ASSIGNEE_EMPTY_MESSAGE).toMatch(/Driver/i)
    expect(DISPATCH_ASSIGNEE_EMPTY_MESSAGE).toMatch(/godown/i)
  })

  it("allows assignment only before transit and requires vehicle to start", () => {
    expect(canReassignDelivery("dispatched", true)).toBe(true)
    expect(canReassignDelivery("in_transit", true)).toBe(false)
    expect(
      canStartDelivery({
        status: "dispatched",
        assignedTo: "driver",
        vehicleId: "vehicle",
        driverCopyAcknowledgedAt: "2026-12-19T00:00:00Z",
        stockOnboardedAt: "2026-12-19T00:05:00Z",
      }),
    ).toBe(true)
    expect(
      canStartDelivery({
        status: "dispatched",
        assignedTo: "driver",
        vehicleId: "vehicle",
      }),
    ).toBe(false)
    expect(
      canStartDelivery({
        status: "dispatched",
        assignedTo: "driver",
        vehicleId: null,
        driverCopyAcknowledgedAt: "2026-12-19T00:00:00Z",
        stockOnboardedAt: "2026-12-19T00:05:00Z",
      }),
    ).toBe(false)
  })

  it("orders driver handover before the existing start and proof path", () => {
    expect(driverHandoverStep({ status: "dispatched" })).toBe("waiting_send")
    expect(
      driverHandoverStep({
        status: "dispatched",
        driverCopySentAt: "2026-12-19T00:00:00Z",
      }),
    ).toBe("acknowledge")
    expect(
      driverHandoverStep({
        status: "dispatched",
        driverCopySentAt: "2026-12-19T00:00:00Z",
        driverCopyAcknowledgedAt: "2026-12-19T00:01:00Z",
      }),
    ).toBe("onboard")
    expect(
      driverHandoverStep({
        status: "dispatched",
        driverCopySentAt: "2026-12-19T00:00:00Z",
        driverCopyAcknowledgedAt: "2026-12-19T00:01:00Z",
        stockOnboardedAt: "2026-12-19T00:02:00Z",
      }),
    ).toBe("start")
    expect(driverHandoverStep({ status: "in_transit" })).toBe("continue")
  })
})

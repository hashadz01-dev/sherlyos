import { describe, expect, it } from "vitest"
import { driverAcknowledgementView } from "@/lib/invoices/driver-acknowledgement"

describe("driver acknowledgement on the invoice", () => {
  it("names the driver who still has to acknowledge", () => {
    expect(
      driverAcknowledgementView({
        driverName: "Ambady P Ajith",
        acknowledgedAt: null,
      }),
    ).toEqual({
      pendingLabel: "Driver to be acknowledged",
      driverName: "Ambady P Ajith",
      acknowledgedLabel: "Driver acknowledged",
      acknowledgedAt: null,
    })
  })

  it("keeps the driver name and marks the acknowledgement under it", () => {
    expect(
      driverAcknowledgementView({
        driverName: "Ambady P Ajith",
        acknowledgedAt: "2026-12-27T16:00:00.000Z",
      }),
    ).toEqual({
      pendingLabel: null,
      driverName: "Ambady P Ajith",
      acknowledgedLabel: "Driver acknowledged",
      acknowledgedAt: "2026-12-27T16:00:00.000Z",
    })
  })
})

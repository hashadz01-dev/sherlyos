/**
 * Invoice timestamp copy for the driver who must acknowledge the invoice copy.
 * Before acknowledgement the driver is named as the person still to acknowledge.
 * After acknowledgement the same name stays, and "Driver acknowledged" sits under it.
 */

export type DriverAcknowledgementView = {
  /** Label above the driver name while acknowledgement is still open. */
  pendingLabel: string | null
  driverName: string
  /** Shown under the driver name once the driver has acknowledged. */
  acknowledgedLabel: string | null
  acknowledgedAt: string | null
}

export function driverAcknowledgementView(input: {
  driverName?: string | null
  acknowledgedAt?: string | null
}): DriverAcknowledgementView {
  const driverName = input.driverName?.trim() || "—"
  if (input.acknowledgedAt) {
    return {
      pendingLabel: null,
      driverName,
      acknowledgedLabel: "Driver acknowledged",
      acknowledgedAt: input.acknowledgedAt,
    }
  }
  return {
    pendingLabel: "Driver to be acknowledged",
    driverName,
    acknowledgedLabel: "Driver acknowledged",
    acknowledgedAt: null,
  }
}

import { describe, expect, it } from "vitest"
import {
  dashDeliveryAttendanceMarks,
  deliveryAttendanceStatusLabel,
  sortDeliveryAttendanceReviews,
  type DeliveryAttendanceReviewRow,
} from "@/lib/attendance/delivery-review"
import { findNavigationItem, navigationItems } from "@/app/navigation"

function row(
  id: string,
  status: DeliveryAttendanceReviewRow["status"],
  capturedAt: string,
): DeliveryAttendanceReviewRow {
  return {
    id,
    kind: "in",
    status,
    captured_at: capturedAt,
    latitude: 10,
    longitude: 76,
    accuracy_m: null,
    place_label: null,
    photo_path: `${id}.jpg`,
    review_note: null,
    employee_id: id,
    employee_code: "EMP-0019",
    full_name: "Driver",
    designation: "Driver",
    work_date: "2026-12-30",
    verified_at: null,
  }
}

describe("delivery attendance review queue", () => {
  it("keeps pending selfies above decided rows for the selected date", () => {
    const sorted = sortDeliveryAttendanceReviews([
      row("verified", "verified", "2026-12-30T03:00:00.000Z"),
      row("later-pending", "pending", "2026-12-30T05:00:00.000Z"),
      row("early-pending", "pending", "2026-12-30T04:00:00.000Z"),
    ])
    expect(sorted.map((item) => item.id)).toEqual([
      "early-pending",
      "later-pending",
      "verified",
    ])
  })

  it("labels a selfie that is still waiting for Accounts", () => {
    expect(deliveryAttendanceStatusLabel("pending")).toBe("Pending verification")
  })

  it("drops verified selfies from ALM Dash and keeps pending or rejected photos", () => {
    const visible = dashDeliveryAttendanceMarks([
      row("pending", "pending", "2026-12-30T03:00:00.000Z"),
      row("verified", "verified", "2026-12-30T03:05:00.000Z"),
      row("rejected", "rejected", "2026-12-30T03:10:00.000Z"),
    ])
    expect(visible.map((item) => item.id)).toEqual(["pending", "rejected"])
  })

  it("lists Attendance verification in the ALM sidebar below ALM Dash", () => {
    const dashIndex = navigationItems.findIndex((entry) => entry.to === "/alm/dash")
    const verifyIndex = navigationItems.findIndex(
      (entry) => entry.to === "/alm/attendance-verification",
    )
    const item = navigationItems[verifyIndex]
    expect(item?.label).toBe("Attendance verification")
    expect(item?.permission).toBe("attendance.verify")
    expect(findNavigationItem("/alm/attendance-verification")?.group).toBe("ALM")
    expect(verifyIndex).toBe(dashIndex + 1)
  })
})

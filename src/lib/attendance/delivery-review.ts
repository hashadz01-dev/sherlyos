/** Accounts review queue for Driver and Helper delivery selfies. */

export type DeliveryAttendanceReviewStatus = "pending" | "verified" | "rejected"

export type DeliveryAttendanceReviewRow = {
  id: string
  kind: "in" | "out"
  status: DeliveryAttendanceReviewStatus
  captured_at: string
  latitude: number
  longitude: number
  accuracy_m: number | null
  place_label: string | null
  photo_path: string
  review_note: string | null
  employee_id: string
  employee_code: string
  full_name: string
  designation: string
  work_date: string
  verified_at: string | null
}

/** Pending selfies stay above verified and rejected rows for the selected date. */
export function sortDeliveryAttendanceReviews(
  rows: readonly DeliveryAttendanceReviewRow[],
): DeliveryAttendanceReviewRow[] {
  return [...rows].sort((left, right) => {
    const leftPending = left.status === "pending" ? 0 : 1
    const rightPending = right.status === "pending" ? 0 : 1
    if (leftPending !== rightPending) return leftPending - rightPending
    return left.captured_at.localeCompare(right.captured_at)
  })
}

export function deliveryAttendanceStatusLabel(status: DeliveryAttendanceReviewStatus) {
  if (status === "verified") return "Verified"
  if (status === "rejected") return "Rejected"
  return "Pending verification"
}

/**
 * ALM Dash keeps a selfie only while it still needs attention.
 * Verified photos drop off; pending and rejected stay so the Driver or Helper can follow up.
 */
export function dashDeliveryAttendanceMarks<T extends { status: DeliveryAttendanceReviewStatus }>(
  marks: readonly T[],
): T[] {
  return marks.filter((mark) => mark.status !== "verified")
}

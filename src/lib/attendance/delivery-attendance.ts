import { callRpc } from "@/lib/masters/api"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { DELIVERY_ATTENDANCE_SERIAL } from "@/lib/attendance/rules"
import {
  sortDeliveryAttendanceReviews,
  type DeliveryAttendanceReviewRow,
  type DeliveryAttendanceReviewStatus,
} from "@/lib/attendance/delivery-review"

export const DELIVERY_ATTENDANCE_BUCKET = "delivery-attendance"

export type DeliveryAttendanceKind = "in" | "out"

export type DeliveryAttendanceMark = {
  id: string
  kind: DeliveryAttendanceKind
  status: DeliveryAttendanceReviewStatus
  captured_at: string
  latitude: number
  longitude: number
  accuracy_m: number | null
  place_label: string | null
  photo_path: string
  review_note: string | null
}

export type DeliveryAttendanceContext = {
  can_record: boolean
  employee_id: string | null
  work_date: string
  marks: DeliveryAttendanceMark[]
}

export const deliveryAttendanceKeys = {
  context: ["attendance", "delivery-context"] as const,
  day: (employeeId: string, workDate: string) =>
    ["attendance", "delivery-day", employeeId, workDate] as const,
  reviews: (workDate: string) => ["attendance", "delivery-reviews", workDate] as const,
  pendingCount: ["attendance", "delivery-pending-count"] as const,
}

function asStatus(value: unknown): DeliveryAttendanceReviewStatus {
  if (value === "verified" || value === "rejected") return value
  return "pending"
}

function asMarks(value: unknown): DeliveryAttendanceMark[] {
  if (!Array.isArray(value)) return []
  return value.map((row) => {
    const mark = row as DeliveryAttendanceMark
    return {
      ...mark,
      status: asStatus(mark.status),
      review_note: mark.review_note ?? null,
    }
  })
}

export async function getDeliveryAttendanceContext() {
  const data = await callRpc<DeliveryAttendanceContext>("delivery_attendance_context", {})
  return {
    can_record: data?.can_record === true,
    employee_id: data?.employee_id ?? null,
    work_date: data?.work_date ?? "",
    marks: asMarks(data?.marks),
  }
}

export async function listDeliveryAttendance(employeeId: string, workDate: string) {
  return asMarks(
    await callRpc<unknown>("list_delivery_attendance", {
      p_employee_id: employeeId,
      p_work_date: workDate,
    }),
  )
}

export async function signedDeliveryAttendanceUrl(photoPath: string) {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) return null
  const signed = await supabase.storage
    .from(DELIVERY_ATTENDANCE_BUCKET)
    .createSignedUrl(photoPath, 60 * 30)
  if (signed.error || !signed.data?.signedUrl) return null
  return signed.data.signedUrl
}

/** Upload the stamped selfie and send it to Accounts. The punch waits for verification. */
export async function recordDeliveryAttendance(input: {
  employeeId: string
  kind: DeliveryAttendanceKind
  file: File
  latitude: number
  longitude: number
  accuracyM: number | null
  placeLabel: string | null
}) {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")

  const photoPath = `${input.employeeId}/${crypto.randomUUID()}.jpg`
  const uploaded = await supabase.storage
    .from(DELIVERY_ATTENDANCE_BUCKET)
    .upload(photoPath, input.file, { contentType: "image/jpeg", upsert: false })
  if (uploaded.error) {
    throw new Error(toUserRpcMessage(uploaded.error))
  }

  try {
    return await callRpc<DeliveryAttendanceMark>("record_delivery_attendance", {
      p_kind: input.kind,
      p_photo_path: photoPath,
      p_latitude: input.latitude,
      p_longitude: input.longitude,
      p_accuracy_m: input.accuracyM,
      p_place_label: input.placeLabel,
    })
  } catch (error) {
    await supabase.storage.from(DELIVERY_ATTENDANCE_BUCKET).remove([photoPath])
    throw error
  }
}

export async function countPendingDeliveryAttendance() {
  const count = await callRpc<number>("count_pending_delivery_attendance", {})
  return typeof count === "number" ? count : 0
}

export async function listDeliveryAttendanceReviews(workDate: string) {
  const rows = await callRpc<DeliveryAttendanceReviewRow[]>(
    "list_delivery_attendance_reviews",
    { p_work_date: workDate },
  )
  return sortDeliveryAttendanceReviews(Array.isArray(rows) ? rows : [])
}

export async function verifyDeliveryAttendance(markId: string) {
  return callRpc<DeliveryAttendanceMark>("verify_delivery_attendance", {
    p_mark_id: markId,
  })
}

export async function rejectDeliveryAttendance(markId: string, note: string) {
  return callRpc<DeliveryAttendanceMark>("reject_delivery_attendance", {
    p_mark_id: markId,
    p_note: note,
  })
}

export { DELIVERY_ATTENDANCE_SERIAL }
export type { DeliveryAttendanceReviewRow, DeliveryAttendanceReviewStatus }

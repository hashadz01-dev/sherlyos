/**
 * Two-step plan handoff: create the delivery note, view it, then send the run
 * sheet. Viewed note ids stay in sessionStorage so a refresh does not skip review.
 */
import type { DeliveryNoteRow } from "@/lib/delivery-notes/api"
import type { ScheduleRow } from "@/lib/delivery-schedule/api"
import type { RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"

const VIEWED_KEY = "sherlyos.plan.viewed-delivery-notes"

export type PlanReviewNote = {
  id: string
  delivery_note_number: string
  order_number: string
  shop_name: string
  total_cases: number
}

/** Generated notes are not on list_delivery_schedule until they are sent. */
export function generatedNotesForRoute(
  notes: readonly DeliveryNoteRow[],
  row: RouteDayPlanRow,
): DeliveryNoteRow[] {
  const shopIds = new Set(row.shops.map((shop) => shop.id))
  return notes.filter((note) => shopIds.has(note.shop_id) && note.status === "generated")
}

/** Sent notes that auto-bucket left without a date still belong to this route's shops. */
export function unscheduledSentNotesForRoute(
  schedule: readonly ScheduleRow[],
  row: RouteDayPlanRow,
): ScheduleRow[] {
  const shopIds = new Set(row.shops.map((shop) => shop.id))
  return schedule.filter(
    (note) =>
      shopIds.has(note.shop_id) &&
      !note.delivery_date &&
      (!note.run_status || note.run_status === "draft"),
  )
}

export function reviewNotesForRoute(
  row: RouteDayPlanRow,
  generated: readonly DeliveryNoteRow[],
  schedule: readonly ScheduleRow[] = [],
): PlanReviewNote[] {
  const fromSchedule = row.rows.map((note) => ({
    id: note.delivery_note_id,
    delivery_note_number: note.delivery_note_number,
    order_number: note.order_number,
    shop_name: note.shop_name,
    total_cases: note.total_cases,
  }))
  const fromGenerated = generatedNotesForRoute(generated, row).map((note) => ({
    id: note.id,
    delivery_note_number: note.delivery_note_number,
    order_number: note.order_number ?? "",
    shop_name: note.shop_name ?? "Shop",
    total_cases: note.total_cases ?? 0,
  }))
  const fromUnscheduled = unscheduledSentNotesForRoute(schedule, row).map((note) => ({
    id: note.delivery_note_id,
    delivery_note_number: note.delivery_note_number,
    order_number: note.order_number,
    shop_name: note.shop_name,
    total_cases: note.total_cases,
  }))
  const seen = new Set(fromSchedule.map((note) => note.id))
  const generatedOnly = fromGenerated.filter((note) => !seen.has(note.id))
  for (const note of generatedOnly) seen.add(note.id)
  return [
    ...fromSchedule,
    ...generatedOnly,
    ...fromUnscheduled.filter((note) => !seen.has(note.id)),
  ]
}

export function readViewedDeliveryNotes(): Set<string> {
  try {
    const raw = sessionStorage.getItem(VIEWED_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [])
  } catch {
    return new Set()
  }
}

export function markDeliveryNoteViewed(noteId: string): Set<string> {
  const next = readViewedDeliveryNotes()
  next.add(noteId)
  sessionStorage.setItem(VIEWED_KEY, JSON.stringify([...next]))
  return next
}

export function allReviewNotesViewed(
  notes: readonly PlanReviewNote[],
  viewed: ReadonlySet<string>,
): boolean {
  return notes.length > 0 && notes.every((note) => viewed.has(note.id))
}

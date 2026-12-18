/**
 * Client for the Office Manager delivery plan: scheduling delivery notes, pooling them into run
 * sheets (one per delivery person per day) and handing those sheets to the Godown Manager.
 *
 * Every change goes through a PostgreSQL function; this file only wraps the calls. Each mutating
 * call needs an idempotency key so a double click or retry never repeats the change.
 */
import { deliveryNoteIdempotencyKey, type DeliveryNoteDetail } from "@/lib/delivery-notes/api"
import { callRpc } from "@/lib/masters/api"
import type { AllocationStatus, DeliveryRunStatus } from "@/lib/delivery-schedule/rules"

export const deliveryScheduleKeys = {
  schedule: ["delivery-schedule"] as const,
  runs: (from: string, to: string, status: string) =>
    ["delivery-runs", from, to, status] as const,
  runsAll: ["delivery-runs"] as const,
  run: (id: string) => ["delivery-run", id] as const,
  suggestion: (noteId: string) => ["delivery-schedule-suggestion", noteId] as const,
  routePeople: ["route-delivery-persons"] as const,
  persons: ["delivery-persons"] as const,
  helpers: ["plan-helpers"] as const,
  vehicles: ["plan-vehicles"] as const,
  crew: (date: string) => ["route-day-crew", date] as const,
}

/** A sent delivery note waiting with the Office Manager, scheduled or not. */
export type ScheduleRow = {
  delivery_note_id: string
  delivery_note_number: string
  version: number
  branch_id: string
  order_id: string
  order_number: string
  shop_id: string
  shop_name: string
  sent_at: string | null
  total_cases: number
  delivery_date: string | null
  delivery_route_id: string | null
  delivery_route_name: string | null
  delivery_person_id: string | null
  delivery_person_name: string | null
  run_id: string | null
  run_number: string | null
  run_status: DeliveryRunStatus | null
}

/** One route the shop is on, with its next delivery day and the person of its route list. */
export type SuggestionRoute = {
  route_id: string
  route_name: string
  route_list: string | null
  weekday: string | null
  next_date: string | null
  delivery_person_id: string | null
  delivery_person_name: string | null
}

export type ScheduleSuggestion = {
  earliest_date: string
  routes: SuggestionRoute[]
  /** Earliest routed day, or null when the shop has no usable route. */
  suggested: SuggestionRoute | null
  /** Plain-language reason there is no suggestion. */
  reason: string | null
}

/** Route list (Tom, Liji, Mahin Manoj, Arun…) and the delivery person who covers it. */
export type RoutePerson = {
  route_list: string
  route_count: number
  delivery_person_id: string | null
  delivery_person_name: string | null
}

export type DeliveryRunRow = {
  id: string
  run_number: string
  branch_id: string
  delivery_date: string
  delivery_person_id: string
  status: DeliveryRunStatus
  version: number
  created_at: string
  sent_at: string | null
  acknowledged_at: string | null
  cancelled_at: string | null
  delivery_person_name?: string | null
  godown_name?: string | null
  note_count?: number
  total_cases?: number
  blocked_count?: number
}

export type RunNoteLine = {
  product_id: string
  sku: string
  product_name: string
  requested_cases: number
}

export type RunNote = {
  run_note_id: string
  stop_sequence: number
  allocation_status: AllocationStatus
  allocation_message: string | null
  delivery_note_id: string
  delivery_note_number: string
  order_id: string
  order_number: string
  shop_id: string
  shop_name: string
  shop_address: string | null
  shop_phone: string | null
  route_name: string | null
  total_cases: number
  /** Packing request created once the sheet is accepted; null before that or when blocked. */
  picking: { id: string; request_number: string; status: string } | null
  lines: RunNoteLine[]
}

export type RunProduct = {
  product_id: string
  sku: string
  product_name: string
  total_cases: number
}

export type RunEvent = {
  id: string
  event_type: string
  from_status: string | null
  to_status: string
  actor_id: string
  version: number
  payload: Record<string, unknown>
  created_at: string
}

export type DeliveryRunDetail = {
  run: DeliveryRunRow
  notes: RunNote[]
  products: RunProduct[]
  events: RunEvent[]
}

/** Result of building run sheets for one day. */
export type BuildRunsResult = { run_ids: string[]; added: number }

/** Keys follow the server alphabet (A-Z a-z 0-9 _ -, 8–80 characters). */
export function scheduleIdempotencyKey(prefix: string) {
  return deliveryNoteIdempotencyKey(prefix)
}

/** RPCs return jsonb; keep screens on a real array even when the payload is odd. */
function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function listDeliverySchedule() {
  return callRpc<ScheduleRow[] | null>("list_delivery_schedule", {}).then((rows) =>
    asList<ScheduleRow>(rows),
  )
}

export function getDeliveryScheduleSuggestion(noteId: string) {
  return callRpc<ScheduleSuggestion>("get_delivery_schedule_suggestion", {
    target_note: noteId,
  }).then((raw) => ({ ...raw, routes: asList<SuggestionRoute>(raw?.routes) }))
}

export function scheduleDeliveryNote(input: {
  noteId: string
  expectedVersion: number
  deliveryOn: string
  deliveryPerson: string
  deliveryRoute: string | null
  idempotencyKey: string
}) {
  return callRpc<DeliveryNoteDetail>("schedule_delivery_note", {
    target_note: input.noteId,
    expected_version: input.expectedVersion,
    delivery_on: input.deliveryOn,
    delivery_person: input.deliveryPerson,
    delivery_route: input.deliveryRoute,
    idempotency_key: input.idempotencyKey,
  })
}

/** An active delivery person who can be chosen for a delivery. */
export type DeliveryPersonOption = { id: string; full_name: string }

export function listDeliveryPersons() {
  return callRpc<DeliveryPersonOption[] | null>("list_delivery_persons", {}).then((rows) =>
    asList<DeliveryPersonOption>(rows),
  )
}

export type PlanHelperOption = { id: string; full_name: string }

export type RouteDayCrewHelper = { id: string; full_name: string }

/** Saved vehicle, driver, and helpers for one route on one delivery date. */
export type RouteDayCrewRow = {
  route_id: string
  vehicle_id: string | null
  vehicle_label: string | null
  capacity_kg: number | string | null
  capacity_status?: string | null
  driver_id: string | null
  driver_name: string | null
  helpers: RouteDayCrewHelper[]
}

export function listPlanHelpers() {
  return callRpc<PlanHelperOption[] | null>("list_plan_helpers", {}).then((rows) =>
    asList<PlanHelperOption>(rows),
  )
}

export function listRouteDayCrew(targetDate: string) {
  return callRpc<RouteDayCrewRow[] | null>("list_route_day_crew", {
    target_date: targetDate,
  }).then((rows) =>
    asList<RouteDayCrewRow>(rows).map((row) => ({
      ...row,
      helpers: asList<RouteDayCrewHelper>(row.helpers),
    })),
  )
}

export function setRouteDayCrew(input: {
  deliveryDate: string
  routeId: string
  vehicleId: string | null
  driverId: string | null
  helperIds: string[]
}) {
  return callRpc<RouteDayCrewRow[] | null>("set_route_day_crew", {
    target_date: input.deliveryDate,
    target_route: input.routeId,
    target_vehicle: input.vehicleId,
    target_driver: input.driverId,
    helper_ids: input.helperIds,
  }).then((rows) =>
    asList<RouteDayCrewRow>(rows).map((row) => ({
      ...row,
      helpers: asList<RouteDayCrewHelper>(row.helpers),
    })),
  )
}

export function listRouteDeliveryPersons() {
  return callRpc<RoutePerson[] | null>("list_route_delivery_persons", {}).then((rows) =>
    asList<RoutePerson>(rows),
  )
}

/** A null person clears the mapping for that route list. */
export function setRouteListDeliveryPerson(routeList: string, deliveryPerson: string | null) {
  return callRpc<RoutePerson[] | null>("set_route_list_delivery_person", {
    target_route_list: routeList,
    delivery_person: deliveryPerson,
  }).then((rows) => asList<RoutePerson>(rows))
}

export function buildDeliveryRuns(targetDate: string) {
  return callRpc<BuildRunsResult>("build_delivery_runs", { target_date: targetDate })
}

export function listDeliveryRuns(input?: {
  from?: string | null
  to?: string | null
  status?: string | null
}) {
  return callRpc<DeliveryRunRow[] | null>("list_delivery_runs", {
    date_from: input?.from || null,
    date_to: input?.to || null,
    status_filter: input?.status && input.status !== "all" ? input.status : null,
  }).then((rows) => asList<DeliveryRunRow>(rows))
}

export function getDeliveryRun(runId: string) {
  return callRpc<DeliveryRunDetail>("get_delivery_run", { target_run: runId }).then((raw) => ({
    ...raw,
    notes: asList<RunNote>(raw?.notes).map((note) => ({
      ...note,
      lines: asList<RunNoteLine>(note.lines),
    })),
    products: asList<RunProduct>(raw?.products),
    events: asList<RunEvent>(raw?.events),
  }))
}

function runAction(
  fn: "send_delivery_run" | "cancel_delivery_run" | "acknowledge_delivery_run",
  input: { runId: string; expectedVersion: number; idempotencyKey: string },
) {
  return callRpc<DeliveryRunDetail>(fn, {
    target_run: input.runId,
    expected_version: input.expectedVersion,
    idempotency_key: input.idempotencyKey,
  })
}

export const sendDeliveryRun = (input: Parameters<typeof runAction>[1]) =>
  runAction("send_delivery_run", input)
export const cancelDeliveryRun = (input: Parameters<typeof runAction>[1]) =>
  runAction("cancel_delivery_run", input)
export const acknowledgeDeliveryRun = (input: Parameters<typeof runAction>[1]) =>
  runAction("acknowledge_delivery_run", input)

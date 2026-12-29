/**
 * Hand one route-day to the Store Keeper.
 * Route lists may have no mapped person, so send uses the driver assigned on
 * that day. Auto-bucket cannot create a run sheet until that person and date
 * are written onto each note.
 */
import {
  getDeliveryNote,
  listDeliveryNotes,
  sendDeliveryNote,
  type DeliveryNoteRow,
} from "@/lib/delivery-notes/api"
import {
  buildDeliveryRuns,
  getDeliveryScheduleSuggestion,
  listDeliveryRuns,
  listDeliverySchedule,
  listRouteDayCrew,
  scheduleDeliveryNote,
  scheduleIdempotencyKey,
  sendDeliveryRun,
} from "@/lib/delivery-schedule/api"
import type { RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"
import { generatedNotesForRoute } from "@/lib/delivery-schedule/note-review"
import { assertRouteDayCrewReady } from "@/lib/delivery-schedule/route-day-crew"

function needsRouteDaySchedule(
  note: { delivery_date?: string | null; delivery_person_id?: string | null; delivery_route_id?: string | null },
  row: Pick<RouteDayPlanRow, "deliveryDate" | "deliveryPersonId" | "routeId">,
) {
  return (
    note.delivery_date !== row.deliveryDate ||
    note.delivery_person_id !== row.deliveryPersonId ||
    note.delivery_route_id !== row.routeId
  )
}

/** Put a sent note onto this route day so build_delivery_runs can open a draft sheet. */
async function scheduleOntoRouteDay(
  note: { id: string; version: number },
  row: Pick<RouteDayPlanRow, "deliveryDate" | "deliveryPersonId" | "routeId">,
) {
  if (!row.deliveryPersonId) {
    throw new Error("Assign a driver for this route before sending to the Store Keeper.")
  }
  await scheduleDeliveryNote({
    noteId: note.id,
    expectedVersion: note.version,
    deliveryOn: row.deliveryDate,
    deliveryPerson: row.deliveryPersonId,
    deliveryRoute: row.routeId,
    idempotencyKey: scheduleIdempotencyKey("dn-sched"),
  })
}

/**
 * Issue generated notes, schedule every note for this route day, then send the
 * matching draft run sheet. Retry works after a send that issued the note but
 * could not build a sheet.
 */
export async function sendRouteDayToGodownManager(
  row: RouteDayPlanRow,
  keyFor: (orderId: string) => string,
) {
  // The sheet carries the planned vehicle and crew, so send waits until all three are set.
  assertRouteDayCrewReady(row)
  if (!row.deliveryPersonId) {
    throw new Error("Assign a driver for this route before sending to the Store Keeper.")
  }

  const generated = await listDeliveryNotes({ status: "generated" })
  for (const note of generatedNotesForRoute(generated, row)) {
    const sent = await sendDeliveryNote(
      note.id,
      note.version,
      `${keyFor(note.order_id)}-send`.slice(0, 80),
    )
    const issued = sent.delivery_note
    if (needsRouteDaySchedule(issued, row)) {
      await scheduleOntoRouteDay(issued, row)
    }
  }

  // A previous send may have issued the note without a date, so pick those up too.
  const schedule = await listDeliverySchedule()
  const shopIds = new Set(row.shops.map((shop) => shop.id))
  const leftovers = schedule.filter(
    (item) =>
      shopIds.has(item.shop_id) &&
      (!item.run_status || item.run_status === "draft") &&
      (!item.delivery_date ||
        (item.delivery_date === row.deliveryDate &&
          (!item.delivery_route_id || item.delivery_route_id === row.routeId))),
  )
  for (const item of leftovers) {
    if (needsRouteDaySchedule(item, row)) {
      await scheduleOntoRouteDay(
        { id: item.delivery_note_id, version: item.version },
        row,
      )
    }
  }

  await buildDeliveryRuns(row.deliveryDate)
  const runs = await listDeliveryRuns({
    from: row.deliveryDate,
    to: row.deliveryDate,
    status: "draft",
  })
  const detail =
    (row.runId ? runs.find((item) => item.id === row.runId) : null) ??
    runs.find((item) => item.delivery_person_id === row.deliveryPersonId)
  if (!detail) {
    throw new Error("Could not find a draft run sheet for this route.")
  }
  return sendDeliveryRun({
    runId: detail.id,
    expectedVersion: detail.version,
    idempotencyKey: scheduleIdempotencyKey("dr-send"),
  })
}

/**
 * When auto-bucket cannot choose a person, use the shop's next route day and
 * the driver saved for that route.
 */
export async function scheduleNoteFromRouteDayCrew(note: DeliveryNoteRow) {
  if (note.delivery_date && note.delivery_person_id) return note

  const suggestion = await getDeliveryScheduleSuggestion(note.id)
  const route = suggestion.suggested
  if (!route?.next_date || !route.route_id) {
    throw new Error(
      "Set the delivery date and person on the delivery plan, then send this note to the Store Keeper.",
    )
  }

  const crew = await listRouteDayCrew(route.next_date)
  const driverId = crew.find((item) => item.route_id === route.route_id)?.driver_id ?? null
  // The route day driver is the person for this delivery. Route lists have no permanent driver.
  const personId = driverId
  if (!personId) {
    throw new Error("Assign a driver for this route before sending to the Store Keeper.")
  }

  const latest = await getDeliveryNote(note.id)
  const scheduled = await scheduleDeliveryNote({
    noteId: latest.delivery_note.id,
    expectedVersion: latest.delivery_note.version,
    deliveryOn: route.next_date,
    deliveryPerson: personId,
    deliveryRoute: route.route_id,
    idempotencyKey: scheduleIdempotencyKey("dn-sched"),
  })
  return scheduled.delivery_note
}

/**
 * Office Manager handover from a generated delivery note.
 * Sending first issues the note (and auto-buckets a clear shop route), then
 * hands that day's draft run sheet to the Store Keeper. The Store Keeper
 * only sees notes after the run sheet is sent, so the note screen cannot stop
 * at the delivery-plan bucket.
 */
import {
  getDeliveryNote,
  sendDeliveryNote,
  type DeliveryNoteDetail,
} from "@/lib/delivery-notes/api"
import {
  buildDeliveryRuns,
  listDeliveryRuns,
  listRouteDayCrew,
  sendDeliveryRun,
} from "@/lib/delivery-schedule/api"
import {
  assertRouteDayCrewReady,
  ROUTE_DAY_CREW_REQUIRED,
} from "@/lib/delivery-schedule/route-day-crew"
import { scheduleNoteFromRouteDayCrew } from "@/lib/delivery-schedule/send-route-day"

/** A draft sheet is still with the Office Manager; sent/acknowledged is already with godown. */
function runIsWithGodown(status: string | null | undefined) {
  return status === "sent" || status === "acknowledged"
}

/**
 * Issue the note if it is still generated, then send the matching draft run sheet.
 * Retry is safe: a note already sent skips issue and only finishes the run handoff.
 */
export async function sendDeliveryNoteToGodownManager(input: {
  noteId: string
  status: string
  version: number
  sendKey: string
  runKey: string
}): Promise<DeliveryNoteDetail> {
  let detail: DeliveryNoteDetail
  if (input.status === "generated") {
    detail = await sendDeliveryNote(input.noteId, input.version, input.sendKey)
  } else {
    detail = await getDeliveryNote(input.noteId)
  }

  let note = detail.delivery_note
  if (note.status === "acknowledged") return detail
  if (note.status !== "sent") {
    throw new Error("This delivery note is not ready to send to the Store Keeper.")
  }
  // Auto-bucket skips shops whose route list has no mapped person. Use the
  // driver saved on that route day so the Store Keeper still gets a sheet.
  if (!note.delivery_date || !note.delivery_person_id) {
    note = await scheduleNoteFromRouteDayCrew(note)
    detail = { ...detail, delivery_note: note }
  }
  if (!note.delivery_date || !note.delivery_person_id) {
    throw new Error(
      "Set the delivery date and person on the delivery plan, then send this note to the Store Keeper.",
    )
  }
  if (!note.delivery_route_id) {
    throw new Error(ROUTE_DAY_CREW_REQUIRED)
  }

  // Note-page send uses the crew already saved on the delivery plan.
  const crew = (await listRouteDayCrew(note.delivery_date)).find(
    (item) => item.route_id === note.delivery_route_id,
  )
  assertRouteDayCrewReady({
    vehicleId: crew?.vehicle_id ?? null,
    deliveryPersonId: crew?.driver_id ?? null,
    helpers: crew?.helpers ?? [],
  })

  // Rebuild so a note that just auto-bucketed is on today's draft sheet.
  await buildDeliveryRuns(note.delivery_date)

  const draftRuns = await listDeliveryRuns({
    from: note.delivery_date,
    to: note.delivery_date,
    status: "draft",
  })
  const draft = draftRuns.find(
    (run) =>
      run.delivery_person_id === note.delivery_person_id &&
      run.branch_id === note.branch_id,
  )
  if (draft) {
    await sendDeliveryRun({
      runId: draft.id,
      expectedVersion: draft.version,
      idempotencyKey: input.runKey,
    })
    return detail
  }

  const existing = (
    await listDeliveryRuns({
      from: note.delivery_date,
      to: note.delivery_date,
    })
  ).find(
    (run) =>
      run.delivery_person_id === note.delivery_person_id &&
      run.branch_id === note.branch_id,
  )
  if (existing && runIsWithGodown(existing.status)) return detail

  throw new Error("Could not find a draft run sheet for this delivery note.")
}

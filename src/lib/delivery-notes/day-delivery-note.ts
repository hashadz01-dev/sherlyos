/**
 * Contents of the consolidated delivery note: one row per shop on a driver's run.
 * The run sheet is the source once it exists, because it holds the visit order.
 * Before that, the plan's notes for the same day and driver are used.
 */
import {
  getDeliveryNotes,
  type DeliveryNoteDetail,
  type DeliveryNotePrintPayload,
} from "@/lib/delivery-notes/api"
import {
  getDeliveryRun,
  listDeliveryRuns,
  listDeliverySchedule,
  type RouteDayCrewRow,
  type RunNote,
} from "@/lib/delivery-schedule/api"

export type DayStop = {
  noteId: string
  noteNumber: string
  orderNumber: string
  customerName: string
  customerPhone: string | null
  place: string | null
  pinCode: string | null
  cases: number
  lines: { id: string; name: string; sku: string; cases: number }[]
}

export type DayDeliveryNoteData = {
  /** True when only the opened note could be listed, not the whole run. */
  single: boolean
  runNumber: string | null
  routes: string[]
  stops: DayStop[]
}

type NoteDetail = DeliveryNoteDetail | DeliveryNotePrintPayload

/** Indian PIN code written in a shop address. Phone numbers are longer, so they never match. */
export function pinCodeFrom(address: string | null | undefined) {
  const match = address?.match(/(?<!\d)([1-9]\d{2})[ -]?(\d{3})(?![ -]?\d)/)
  return match ? `${match[1]}${match[2]}` : null
}

export function stopFromNote(detail: NoteDetail): DayStop {
  return {
    noteId: detail.delivery_note.id,
    noteNumber: detail.delivery_note.delivery_note_number,
    orderNumber: detail.order.order_number,
    customerName: detail.shop.name,
    customerPhone: detail.shop.phone,
    place: detail.shop.address,
    pinCode: pinCodeFrom(detail.shop.address),
    cases: detail.lines.reduce((sum, line) => sum + line.requested_cases, 0),
    lines: detail.lines.map((line) => ({
      id: line.id,
      name: line.product_name,
      sku: line.sku,
      cases: line.requested_cases,
    })),
  }
}

export function stopFromRunNote(note: RunNote): DayStop {
  return {
    noteId: note.delivery_note_id,
    noteNumber: note.delivery_note_number,
    orderNumber: note.order_number,
    customerName: note.shop_name,
    customerPhone: note.shop_phone,
    place: note.shop_address,
    pinCode: pinCodeFrom(note.shop_address),
    cases: note.total_cases,
    lines: note.lines.map((line) => ({
      id: line.product_id,
      name: line.product_name,
      sku: line.sku,
      cases: line.requested_cases,
    })),
  }
}

const distinct = (values: (string | null | undefined)[]) => [
  ...new Set(values.filter((value): value is string => Boolean(value))),
]

/** Every shop travelling with this note: same delivery day, same driver. */
export async function loadDayDeliveryNote(
  detail: NoteDetail,
  access: { runs: boolean; schedule: boolean },
): Promise<DayDeliveryNoteData> {
  const note = detail.delivery_note
  const date = note.delivery_date
  const driver = note.delivery_person_id

  if (date && driver && note.status !== "voided") {
    if (access.runs) {
      const runs = (await listDeliveryRuns({ from: date, to: date })).filter(
        (run) =>
          run.delivery_person_id === driver && run.status !== "cancelled",
      )
      const sheets = await Promise.all(
        runs.map((run) => getDeliveryRun(run.id)),
      )
      const sheet = sheets.find((entry) =>
        entry.notes.some((row) => row.delivery_note_id === note.id),
      )
      if (sheet) {
        return {
          single: false,
          runNumber: sheet.run.run_number,
          routes: distinct(sheet.notes.map((row) => row.route_name)),
          stops: [...sheet.notes]
            .sort((a, b) => a.stop_sequence - b.stop_sequence)
            .map(stopFromRunNote),
        }
      }
    }
    if (access.schedule) {
      const rows = (await listDeliverySchedule()).filter(
        (row) =>
          row.delivery_date === date &&
          row.delivery_person_id === driver &&
          !row.run_id,
      )
      if (rows.some((row) => row.delivery_note_id === note.id)) {
        const notes = await getDeliveryNotes(
          rows.map((row) => row.delivery_note_id),
        )
        return {
          single: false,
          runNumber: null,
          routes: distinct(rows.map((row) => row.delivery_route_name)),
          stops: notes.map(stopFromNote),
        }
      }
    }
  }
  return {
    single: true,
    runNumber: null,
    routes: distinct([note.delivery_route_name]),
    stops: [stopFromNote(detail)],
  }
}

/** Vehicles and helpers saved in the delivery plan for this driver's day. */
export function crewForDriver(
  crew: RouteDayCrewRow[],
  driverId: string | null | undefined,
) {
  const rows = driverId ? crew.filter((row) => row.driver_id === driverId) : []
  return {
    vehicles: distinct(rows.map((row) => row.vehicle_label)),
    helpers: distinct(
      rows.flatMap((row) => row.helpers.map((helper) => helper.full_name)),
    ),
  }
}

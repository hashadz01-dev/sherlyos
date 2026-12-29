/**
 * Contents of the consolidated invoice note: one block per shop on a driver's day.
 * Delivery notes say who travels together; each shop's figures come from its own
 * invoice note, with GST worked out by the server.
 */
import {
  listDeliveryNotes,
  type DeliveryNoteRow,
} from "@/lib/delivery-notes/api"
import { pinCodeFrom } from "@/lib/delivery-notes/day-delivery-note"
import { getDeliveryRun, listDeliveryRuns } from "@/lib/delivery-schedule/api"
import {
  getInvoiceNote,
  listInvoiceNotes,
  type InvoiceNoteDetail,
  type InvoiceNoteListRow,
} from "@/lib/invoices/api"
import {
  getTallyInvoiceReference,
  type TallyInvoiceReference,
} from "@/lib/invoices/tally-invoice"
import { formatBillAmount, toNumber } from "@/lib/invoices/bill-sheet"
import { buildTaxInvoiceView } from "@/lib/invoices/tax-invoice-view"
import {
  getInvoiceTaxPreview,
  previewInvoiceTax,
  type InvoiceTaxPreview,
} from "@/lib/invoices/tax-preview"

/** The server returns at most this many invoice notes per list call. */
const LIST_LIMIT = 100

export type DayInvoice = {
  noteId: string
  number: string
  orderNumber: string
  customerName: string
  place: string | null
  pinCode: string | null
  cases: number
  lines: {
    id: string
    name: string
    sku: string
    hsn: string | null
    gstRate: string | null
    shipped: string
    billed: string
    rate: string
    amount: string
  }[]
  /** GST and round-off, as on the shop's own invoice. */
  adjustments: { label: string; amount: string }[]
  /** Printed total. Null when a price is missing. */
  total: string | null
  /** False until GST has been worked out. */
  hasGst: boolean
  /** Why GST is not on this invoice, in the server's words. */
  gstMissing: string[]
}

export type DayInvoiceNoteData = {
  /** True when only the opened invoice could be listed, not the whole day. */
  single: boolean
  date: string
  driverId: string | null
  driverName: string | null
  routes: string[]
  invoices: DayInvoice[]
  /** Shops on the same run that have no invoice note yet. */
  missing: string[]
}

export type DayInvoiceAccess = {
  deliveries: boolean
  runs: boolean
  tax: boolean
}

export function dayInvoiceFrom(
  note: InvoiceNoteDetail,
  taxPreview: InvoiceTaxPreview | null,
  tally: TallyInvoiceReference | null,
  gstMissing: string[] = [],
): DayInvoice {
  const bill = buildTaxInvoiceView({ note, taxPreview, tally })
  const place = note.shop.address
  const tax =
    tally?.tax_snapshot ??
    (taxPreview?.calculated && !taxPreview.stale ? taxPreview : null)
  /** Prices that include GST are shown without it, so rate x billed = amount. */
  const rateBeforeGst = (index: number) => {
    if (tax?.pricing_treatment !== "inclusive") return null
    const line = note.lines[index]
    const taxed = tax.lines?.find((row) => row.invoice_note_line_id === line.id)
    const billed = toNumber(line.billed_quantity)
    return taxed && billed
      ? formatBillAmount(toNumber(taxed.taxable_value) / billed)
      : null
  }
  return {
    noteId: note.id,
    // Tally's number once recorded; until then our own note number.
    number: bill.number ?? note.note_number,
    orderNumber: note.order_number,
    customerName: bill.party.name,
    place,
    pinCode: pinCodeFrom(place),
    cases: note.billed_cases,
    lines: bill.rows.map((row, index) => ({
      id: row.id,
      name: row.name,
      sku: note.lines[index].product_sku,
      hsn: row.hsn,
      gstRate: row.gstRate,
      shipped: row.shipped,
      billed: row.billed,
      rate: rateBeforeGst(index) ?? row.rate,
      amount: row.amount,
    })),
    adjustments: bill.adjustments,
    total: bill.totals.amount,
    hasGst: bill.taxSummary !== null,
    gstMissing: bill.taxSummary ? [] : gstMissing,
  }
}

/** Adds the printed invoice totals. Null if any of them is missing. */
export function dayTotal(invoices: Pick<DayInvoice, "total">[]) {
  let paise = 0
  for (const { total } of invoices) {
    const amount = Number(total?.replaceAll(",", "") ?? Number.NaN)
    if (!Number.isFinite(amount)) return null
    paise += Math.round(amount * 100)
  }
  return paise / 100
}

async function loadInvoice(note: InvoiceNoteDetail, tax: boolean) {
  if (!tax) {
    return dayInvoiceFrom(note, null, null, ["Your role cannot see GST."])
  }
  if (note.status !== "reviewed") {
    return dayInvoiceFrom(note, null, null, [
      `${note.note_number} has to be reviewed by Accounts first.`,
    ])
  }
  const tally = await getTallyInvoiceReference(note.id).catch(
    (error: unknown) => {
      // The Tally number needs a migration that may not be live yet.
      if (
        error instanceof Error &&
        /not available on the connected database/i.test(error.message)
      ) {
        return null
      }
      throw error
    },
  )
  // A recorded Tally number carries its own frozen GST.
  if (tally) return dayInvoiceFrom(note, null, tally)
  try {
    const stored = await getInvoiceTaxPreview(note.id)
    // Work GST out now, so nobody has to open every invoice and refresh it.
    // The server returns the same result when nothing changed.
    const preview =
      stored.calculated && !stored.stale
        ? stored
        : await previewInvoiceTax(note.id, note.version)
    return dayInvoiceFrom(
      note,
      preview,
      null,
      preview.blockers?.map((blocker) => blocker.message),
    )
  } catch (error) {
    // The run can still go out. The sheet says which invoices have no GST.
    return dayInvoiceFrom(note, null, null, [
      `GST of ${note.note_number}: ${error instanceof Error ? error.message : "could not be loaded"}`,
    ])
  }
}

/** Invoice notes of these deliveries, including days older than the newest 100 notes. */
async function invoicesFor(deliveries: DeliveryNoteRow[]) {
  const orders = new Set(deliveries.map((row) => row.order_id))
  let rows: InvoiceNoteListRow[] = (await listInvoiceNotes({})) ?? []
  if (rows.length >= LIST_LIMIT) {
    const shops = [...new Set(deliveries.map((row) => row.shop_id))]
    const lists = await Promise.all(
      shops.map((shopId) => listInvoiceNotes({ shopId })),
    )
    rows = lists.flatMap((list) => list ?? [])
  }
  return rows.filter(
    (row) => orders.has(row.order_id) && row.status !== "cancelled",
  )
}

/** Stop number of each order, when this person may open the run sheets. */
async function visitOrder(date: string, driverId: string) {
  const runs = (await listDeliveryRuns({ from: date, to: date })).filter(
    (run) => run.delivery_person_id === driverId && run.status !== "cancelled",
  )
  const sheets = await Promise.all(runs.map((run) => getDeliveryRun(run.id)))
  const orders = sheets.flatMap((sheet) =>
    [...sheet.notes]
      .sort((a, b) => a.stop_sequence - b.stop_sequence)
      .map((row) => row.order_id),
  )
  return new Map(orders.map((orderId, index) => [orderId, index]))
}

/** Every shop invoiced on this note's run: same delivery day, same driver. */
export async function loadDayInvoiceNote(
  note: InvoiceNoteDetail,
  access: DayInvoiceAccess,
): Promise<DayInvoiceNoteData> {
  const deliveries = access.deliveries
    ? (await listDeliveryNotes()).filter((row) => row.status !== "voided")
    : []
  const own = deliveries.find((row) => row.order_id === note.order_id)
  const date = own?.delivery_date
  const driverId = own?.delivery_person_id

  if (!own || !date || !driverId || note.status === "cancelled") {
    return {
      single: true,
      date: date ?? note.as_of_date,
      driverId: driverId ?? null,
      driverName: own?.delivery_person_name ?? null,
      routes: own?.delivery_route_name ? [own.delivery_route_name] : [],
      invoices: [await loadInvoice(note, access.tax)],
      missing: [],
    }
  }

  const stops = access.runs ? await visitOrder(date, driverId) : null
  const position = (row: DeliveryNoteRow) =>
    stops?.get(row.order_id) ?? Number.MAX_SAFE_INTEGER
  const run = deliveries
    .filter(
      (row) =>
        row.delivery_date === date && row.delivery_person_id === driverId,
    )
    .sort(
      (a, b) =>
        position(a) - position(b) ||
        a.delivery_note_number.localeCompare(b.delivery_note_number),
    )
  const rows = await invoicesFor(run)
  const ids = run.flatMap((delivery) =>
    rows
      .filter((row) => row.order_id === delivery.order_id)
      .map((row) => row.id),
  )
  const invoices = await Promise.all(
    ids.map(async (id) =>
      loadInvoice(id === note.id ? note : await getInvoiceNote(id), access.tax),
    ),
  )
  return {
    single: false,
    date,
    driverId,
    driverName: own.delivery_person_name ?? null,
    routes: [...new Set(run.flatMap((row) => row.delivery_route_name ?? []))],
    invoices,
    missing: run
      .filter((row) => !rows.some((entry) => entry.order_id === row.order_id))
      .map((row) => row.shop_name ?? row.delivery_note_number),
  }
}

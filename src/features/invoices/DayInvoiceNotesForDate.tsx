/**
 * One consolidated invoice note per driver for a chosen delivery date.
 * DayInvoiceNote loads every invoice on that driver's run from any one note.
 */
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { DayInvoiceNote } from "@/features/invoices/DayInvoiceNote"
import { listDeliveryNotes, type DeliveryNoteRow } from "@/lib/delivery-notes/api"
import {
  getInvoiceNote,
  listInvoiceNotes,
  type InvoiceNoteListRow,
} from "@/lib/invoices/api"
import { formatDay } from "@/lib/delivery-schedule/rules"
import type { StatutorySellerIdentity } from "@/lib/statutory/api"

const LIST_LIMIT = 100

async function loadDeliveryNotesOrEmpty() {
  try {
    return await listDeliveryNotes()
  } catch {
    // Invoice roles may read invoices without the delivery-note list.
    return [] as DeliveryNoteRow[]
  }
}

/** Invoice notes of these deliveries, including days older than the newest 100 notes. */
async function invoicesFor(deliveries: DeliveryNoteRow[]) {
  const orders = new Set(deliveries.map((row) => row.order_id))
  let rows = (await listInvoiceNotes({ status: "all" })) ?? []
  if (!Array.isArray(rows)) rows = []
  if (rows.length >= LIST_LIMIT) {
    const shops = [...new Set(deliveries.map((row) => row.shop_id))]
    const lists = await Promise.all(
      shops.map((shopId) => listInvoiceNotes({ shopId, status: "all" })),
    )
    rows = lists.flatMap((list) => list ?? [])
  }
  return rows.filter(
    (row) => orders.has(row.order_id) && row.status !== "cancelled",
  )
}

/** One invoice per driver. A delivery without a driver keeps its own sheet. */
function runRepresentatives(
  deliveries: DeliveryNoteRow[],
  invoices: InvoiceNoteListRow[],
) {
  const invoiceByOrder = new Map(invoices.map((row) => [row.order_id, row]))
  const seen = new Set<string>()
  const picked: InvoiceNoteListRow[] = []
  for (const delivery of deliveries) {
    const invoice = invoiceByOrder.get(delivery.order_id)
    if (!invoice) continue
    const key = delivery.delivery_person_id ?? invoice.id
    if (seen.has(key)) continue
    seen.add(key)
    picked.push(invoice)
  }
  return picked
}

export function DayInvoiceNotesForDate({
  day,
  seller = null,
}: {
  day: string
  seller?: StatutorySellerIdentity | null
}) {
  const deliveries = useQuery({
    queryKey: ["delivery-notes", "all", "all", "all"],
    queryFn: loadDeliveryNotesOrEmpty,
  })
  const dayDeliveries = (deliveries.data ?? []).filter(
    (row) => row.delivery_date === day && row.status !== "voided",
  )
  const invoices = useQuery({
    queryKey: ["invoice-notes-for-day", day, dayDeliveries.map((row) => row.id).join(",")],
    queryFn: () => invoicesFor(dayDeliveries),
    enabled: deliveries.isSuccess,
  })
  const representatives = runRepresentatives(dayDeliveries, invoices.data ?? [])
  const details = useQuery({
    queryKey: ["invoice-notes-detail", representatives.map((row) => row.id).join(",")],
    queryFn: () => Promise.all(representatives.map((row) => getInvoiceNote(row.id))),
    enabled: representatives.length > 0,
  })

  return (
    <div className="grid gap-8">
      {deliveries.isLoading || invoices.isLoading || details.isLoading ? (
        <LoadingBlock label="Loading day invoices" />
      ) : null}
      {deliveries.error || invoices.error || details.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          {(deliveries.error ?? invoices.error ?? details.error)?.message}
        </p>
      ) : null}
      {!deliveries.isLoading &&
      !invoices.isLoading &&
      representatives.length === 0 &&
      !invoices.error ? (
        <EmptyState
          title="No invoices on this day"
          description={`Invoice notes appear here when the delivery note for that order is dated ${formatDay(day)} and has a driver.`}
        />
      ) : null}
      {(details.data ?? []).map((note) => (
        <DayInvoiceNote key={note.id} note={note} seller={seller} />
      ))}
    </div>
  )
}

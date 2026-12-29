/**
 * One consolidated delivery note per driver for a chosen date.
 * Opening any note on a run loads the rest of that run, so one note per driver is enough.
 */
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { DayDeliveryNote } from "@/features/delivery-notes/DayDeliveryNote"
import {
  getCompanyPrintIdentity,
  getDeliveryNotes,
  listDeliveryNotes,
} from "@/lib/delivery-notes/api"
import { formatDay } from "@/lib/delivery-schedule/rules"
import type { StatutorySellerIdentity } from "@/lib/statutory/api"

/** Keep the first note for each driver. A note without a driver stays on its own sheet. */
function runRepresentatives(
  notes: { id: string; delivery_person_id?: string | null }[],
) {
  const seen = new Set<string>()
  return notes.filter((note) => {
    const key = note.delivery_person_id ?? note.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function DayDeliveryNotesForDate({
  day,
  seller = null,
}: {
  day: string
  seller?: StatutorySellerIdentity | null
}) {
  const notes = useQuery({
    queryKey: ["delivery-notes", "all", "all", "all"],
    queryFn: () => listDeliveryNotes({ status: "all", shopId: "all", branchId: "all" }),
  })
  const dayNotes = (notes.data ?? []).filter(
    (note) =>
      note.delivery_date === day && note.status !== "voided" && note.status !== "draft",
  )
  const representatives = runRepresentatives(dayNotes)
  const details = useQuery({
    queryKey: ["delivery-notes-detail", representatives.map((note) => note.id).join(",")],
    queryFn: () => getDeliveryNotes(representatives.map((note) => note.id)),
    enabled: representatives.length > 0,
  })
  const identity = useQuery({
    queryKey: ["company-print-identity"],
    queryFn: getCompanyPrintIdentity,
  })

  return (
    <div className="grid gap-8">
      {notes.isLoading || details.isLoading ? (
        <LoadingBlock label="Loading day deliveries" />
      ) : null}
      {notes.error || details.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          {(notes.error ?? details.error)?.message}
        </p>
      ) : null}
      {!notes.isLoading && dayNotes.length === 0 && !notes.error ? (
        <EmptyState
          title="No deliveries on this day"
          description={`No shop deliveries are dated ${formatDay(day)}. Notes join this sheet after they get a delivery date on the Delivery plan.`}
        />
      ) : null}
      {(details.data ?? []).map((detail) => (
        <DayDeliveryNote
          key={detail.delivery_note.id}
          detail={detail}
          company={identity.data ?? null}
          seller={seller}
        />
      ))}
    </div>
  )
}

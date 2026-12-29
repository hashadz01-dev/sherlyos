/**
 * The invoice note: loads every shop's invoice on the same run, with GST, and shows
 * them on one sheet.
 */
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { ConsolidatedInvoiceNote } from "@/features/invoices/ConsolidatedInvoiceNote"
import { useAccess } from "@/lib/access/use-access"
import { crewForDriver } from "@/lib/delivery-notes/day-delivery-note"
import {
  deliveryScheduleKeys,
  listRouteDayCrew,
} from "@/lib/delivery-schedule/api"
import { plannedVehicleLabel } from "@/lib/delivery-schedule/vehicle-plan"
import type { InvoiceNoteDetail } from "@/lib/invoices/api"
import { billSeller } from "@/lib/invoices/bill-sheet"
import { loadDayInvoiceNote } from "@/lib/invoices/day-invoice-note"
import type { StatutorySellerIdentity } from "@/lib/statutory/api"

export function DayInvoiceNote({
  note,
  seller = null,
  vehicleLabel = null,
}: {
  note: InvoiceNoteDetail
  seller?: StatutorySellerIdentity | null
  /** For roles that cannot read the delivery plan. */
  vehicleLabel?: string | null
}) {
  const { can } = useAccess()
  const monitor = can("operations.monitor")
  const canPlan =
    can("delivery_runs.manage") || can("delivery_notes.schedule") || monitor
  const access = {
    deliveries:
      canPlan || can("delivery_notes.issue") || can("delivery_runs.receive"),
    runs:
      can("delivery_runs.manage") || can("delivery_runs.receive") || monitor,
    tax: can("invoice_notes.prepare") || can("invoices.review") || monitor,
  }

  const day = useQuery({
    // Under "invoice-note", so changes to a note refresh the sheet.
    queryKey: ["invoice-note", note.id, "day", note.version, access],
    queryFn: () => loadDayInvoiceNote(note, access),
  })
  const date = day.data?.date ?? ""
  const crew = useQuery({
    queryKey: deliveryScheduleKeys.crew(date),
    queryFn: () => listRouteDayCrew(date),
    enabled: Boolean(day.data?.driverId) && canPlan,
  })

  if (day.isLoading || crew.isLoading) {
    return <LoadingBlock label="Loading invoice note" />
  }
  // A sheet with invoices missing must never be printed as if it were complete.
  if (day.error || !day.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {day.error?.message ?? "Could not load the invoices on this run."}
      </p>
    )
  }

  const { single, driverId, ...sheet } = day.data
  const gstMissing = [
    ...new Set(sheet.invoices.flatMap((invoice) => invoice.gstMissing)),
  ]
  const planned = crewForDriver(crew.data ?? [], driverId)
  const fallback = vehicleLabel ?? plannedVehicleLabel(date, driverId)
  const vehicles = planned.vehicles.length
    ? planned.vehicles
    : fallback
      ? [fallback]
      : []

  return (
    <div className="grid min-w-0 gap-2">
      {single ? (
        <p className="text-sm text-muted-foreground print:hidden">
          Only this shop is listed. The other invoices on the run appear once
          the delivery note has a date and driver, if your role can see it.
        </p>
      ) : null}
      {gstMissing.length > 0 ? (
        <div
          role="status"
          className="rounded-2xl bg-amber-50 p-4 text-sm ring-1 ring-amber-200 print:hidden"
        >
          <p className="font-semibold">
            GST is not on every invoice yet. Still needed:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {gstMissing.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {can("statutory.config.prepare") ? (
            <Link
              to="/statutory"
              className="mt-2 inline-block font-medium underline"
            >
              Open GST setup
            </Link>
          ) : (
            <p className="mt-2">Accounts fills these in under Statutory.</p>
          )}
        </div>
      ) : null}
      {crew.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          Vehicle and helper could not be loaded: {crew.error.message}
        </p>
      ) : null}
      <ConsolidatedInvoiceNote
        {...sheet}
        seller={billSeller(seller, {
          name: note.seller_identity?.legal_name || note.company.legal_name,
          address:
            note.seller_identity?.registered_address ||
            note.company.registered_address,
          gstin: note.seller_identity?.gstin || note.company.tax_id,
        })}
        vehicles={vehicles}
        helpers={planned.helpers}
      />
    </div>
  )
}

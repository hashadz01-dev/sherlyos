/**
 * Loads every shop on the same run as one delivery note and shows them on a
 * single consolidated sheet. Used by the delivery-note page and its print page.
 */
import { useQuery } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { ConsolidatedDeliveryNote } from "@/features/delivery-notes/ConsolidatedDeliveryNote"
import { useAccess } from "@/lib/access/use-access"
import type {
  CompanyPrintIdentity,
  DeliveryNoteDetail,
  DeliveryNotePrintPayload,
} from "@/lib/delivery-notes/api"
import {
  crewForDriver,
  loadDayDeliveryNote,
} from "@/lib/delivery-notes/day-delivery-note"
import {
  deliveryScheduleKeys,
  listRouteDayCrew,
} from "@/lib/delivery-schedule/api"
import { plannedVehicleLabel } from "@/lib/delivery-schedule/vehicle-plan"
import { billSeller } from "@/lib/invoices/bill-sheet"
import type { StatutorySellerIdentity } from "@/lib/statutory/api"

export function DayDeliveryNote({
  detail,
  company = null,
  seller = null,
}: {
  detail: DeliveryNoteDetail | DeliveryNotePrintPayload
  company?: CompanyPrintIdentity | null
  seller?: StatutorySellerIdentity | null
}) {
  const { can } = useAccess()
  const note = detail.delivery_note
  const date = note.delivery_date ?? null
  const monitor = can("operations.monitor")
  const canPlan =
    can("delivery_runs.manage") || can("delivery_notes.schedule") || monitor
  const access = {
    runs:
      can("delivery_runs.manage") || can("delivery_runs.receive") || monitor,
    schedule: canPlan,
  }

  const day = useQuery({
    // Under "delivery-note", so sending or replanning a note refreshes the sheet.
    queryKey: ["delivery-note", note.id, "day", note.version, access],
    queryFn: () => loadDayDeliveryNote(detail, access),
  })
  const crew = useQuery({
    queryKey: deliveryScheduleKeys.crew(date ?? "none"),
    queryFn: () => listRouteDayCrew(date ?? ""),
    enabled: date !== null && canPlan,
  })

  if (day.isLoading || crew.isLoading) {
    return <LoadingBlock label="Loading delivery note" />
  }
  // A sheet with shops missing must never be printed as if it were complete.
  if (day.error || !day.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {day.error?.message ?? "Could not load the shops on this run."}
      </p>
    )
  }

  const { vehicles, helpers } = crewForDriver(
    crew.data ?? [],
    note.delivery_person_id,
  )
  const planned = plannedVehicleLabel(date, note.delivery_person_id)
  const driverName =
    note.delivery_person_name ??
    crew.data?.find((row) => row.driver_id === note.delivery_person_id)
      ?.driver_name ??
    null

  return (
    <div className="grid min-w-0 gap-2">
      {day.data.single ? (
        <p className="text-sm text-muted-foreground print:hidden">
          Only this shop is listed. The other shops on the run appear once this
          note has a delivery date and driver, if your role can open the run.
        </p>
      ) : null}
      {crew.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          Vehicle and helper could not be loaded: {crew.error.message}
        </p>
      ) : null}
      <ConsolidatedDeliveryNote
        seller={billSeller(seller, {
          name: company?.legal_name,
          address: company?.registered_address,
          gstin: company?.tax_id,
        })}
        vehicles={vehicles.length ? vehicles : planned ? [planned] : []}
        routes={day.data.routes}
        driverName={driverName}
        helpers={helpers}
        deliveryDate={date}
        runNumber={day.data.runNumber}
        stops={day.data.stops}
      />
    </div>
  )
}

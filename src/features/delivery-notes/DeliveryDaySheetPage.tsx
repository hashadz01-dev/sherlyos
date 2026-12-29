/**
 * Day delivery notes: one consolidated sheet per driver for the chosen date.
 */
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { DayDeliveryNotesForDate } from "@/features/delivery-notes/DayDeliveryNotesForDate"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { businessToday, formatDay, isIsoDay } from "@/lib/delivery-schedule/rules"
import { listStatutorySellerIdentities, statutoryKeys } from "@/lib/statutory/api"

export function DeliveryDaySheetPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get("date")
  const day = isIsoDay(requested) ? requested : businessToday()
  const sellers = useQuery({
    queryKey: statutoryKeys.sellers,
    queryFn: listStatutorySellerIdentities,
  })
  const seller =
    sellers.data?.find((row) => row.status === "verified") ??
    sellers.data?.find((row) => row.status === "submitted") ??
    sellers.data?.[0] ??
    null
  useDocumentTitle(`Day delivery note · ${formatDay(day)}`)

  return (
    <section className="delivery-day-sheet-screen min-w-0">
      <div className="print:hidden">
        <PageHeader
          title="Day delivery note"
          description="Each driver has one consolidated delivery note for the chosen day. Prices stay on the tax invoice."
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link to="/deliveries">Back</Link>
              </Button>
              <Button type="button" onClick={() => window.print()}>
                Print
              </Button>
            </div>
          }
        />
        <label className="mb-6 grid max-w-xs gap-1.5 text-sm font-medium">
          Delivery day
          <input
            type="date"
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            value={day}
            onChange={(event) => {
              if (isIsoDay(event.target.value)) setParams({ date: event.target.value })
            }}
            aria-label="Delivery day"
          />
        </label>
      </div>
      <DayDeliveryNotesForDate day={day} seller={seller} />
    </section>
  )
}

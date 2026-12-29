/**
 * Day invoice notes: one consolidated sheet per driver for the chosen date.
 */
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { DayInvoiceNotesForDate } from "@/features/invoices/DayInvoiceNotesForDate"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { businessToday, formatDay, isIsoDay } from "@/lib/delivery-schedule/rules"
import { listStatutorySellerIdentities, statutoryKeys } from "@/lib/statutory/api"

export function InvoiceDaySheetPage() {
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
  useDocumentTitle(`Day invoice note · ${formatDay(day)}`)

  return (
    <section className="delivery-day-sheet-screen min-w-0">
      <div className="print:hidden">
        <PageHeader
          title="Day invoice note"
          description="Each driver has one sales invoice note for the chosen day. Each shop's tax invoice is still the one issued in Tally."
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link to="/invoices">Back</Link>
              </Button>
              <Button type="button" onClick={() => window.print()}>
                Print
              </Button>
            </div>
          }
        />
        <label className="mb-6 grid max-w-xs gap-1.5 text-sm font-medium">
          Invoice day
          <input
            type="date"
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            value={day}
            onChange={(event) => {
              if (isIsoDay(event.target.value)) setParams({ date: event.target.value })
            }}
            aria-label="Invoice day"
          />
        </label>
      </div>
      <DayInvoiceNotesForDate day={day} seller={seller} />
    </section>
  )
}

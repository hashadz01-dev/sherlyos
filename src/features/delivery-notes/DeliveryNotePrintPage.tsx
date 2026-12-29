/**
 * Print route for a delivery note. The consolidated run sheet is the printed document.
 */
import { Link, useParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { DayDeliveryNote } from "@/features/delivery-notes/DayDeliveryNote"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { getDeliveryNotePrint } from "@/lib/delivery-notes/api"
import { listStatutorySellerIdentities, statutoryKeys } from "@/lib/statutory/api"

export function DeliveryNotePrintPage() {
  const { noteId = "" } = useParams()
  const print = useQuery({
    queryKey: ["delivery-note-print", noteId],
    queryFn: () => getDeliveryNotePrint(noteId),
    enabled: noteId !== "",
  })
  const sellers = useQuery({
    queryKey: statutoryKeys.sellers,
    queryFn: listStatutorySellerIdentities,
  })

  const note = print.data?.delivery_note
  useDocumentTitle(note ? `Print ${note.delivery_note_number}` : "Print delivery note")

  const seller =
    sellers.data?.find((row) => row.status === "verified") ??
    sellers.data?.find((row) => row.status === "submitted") ??
    sellers.data?.[0] ??
    null

  return (
    <section className="delivery-note min-w-0 bg-background px-4 py-6 text-foreground sm:px-8">
      <div className="mb-6 flex flex-wrap gap-3 print:hidden">
        <Button asChild variant="outline">
          <Link to={`/deliveries/${noteId}`}>Back</Link>
        </Button>
        {print.data ? (
          <Button type="button" onClick={() => window.print()}>
            Print
          </Button>
        ) : null}
      </div>

      {print.isLoading ? <LoadingBlock label="Loading print data" /> : null}
      {print.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          {print.error.message}
        </p>
      ) : null}

      {print.data ? (
        <DayDeliveryNote
          detail={print.data}
          company={print.data.company}
          seller={seller}
        />
      ) : null}
    </section>
  )
}

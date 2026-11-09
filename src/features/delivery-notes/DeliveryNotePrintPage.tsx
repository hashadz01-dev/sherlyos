/**
 * Print route for delivery notes — same invoice-style document as the detail page.
 * Company identity comes from configured print identity / statutory seller; print is not blocked.
 */
import { Link, useParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { DeliveryNoteDocument } from "@/features/delivery-notes/DeliveryNoteDocument"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { getDeliveryNotePrint } from "@/lib/delivery-notes/api"
import {
  listShopTaxIdentities,
  listStatutorySellerIdentities,
  statutoryKeys,
} from "@/lib/statutory/api"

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
  const shopTax = useQuery({
    queryKey: print.data?.shop.id
      ? statutoryKeys.shops(print.data.shop.id)
      : ["statutory-shop-tax", "none"],
    queryFn: () => listShopTaxIdentities(print.data?.shop.id),
    enabled: Boolean(print.data?.shop.id),
  })

  const note = print.data?.delivery_note
  useDocumentTitle(note ? `Print ${note.delivery_note_number}` : "Print delivery note")

  const seller =
    sellers.data?.find((row) => row.status === "verified") ??
    sellers.data?.find((row) => row.status === "submitted") ??
    sellers.data?.[0] ??
    null
  const shopTaxRow =
    shopTax.data?.find((row) => row.status === "verified") ??
    shopTax.data?.find((row) => row.status === "submitted") ??
    shopTax.data?.[0] ??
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

      {print.data && note ? (
        <DeliveryNoteDocument
          detail={print.data}
          company={print.data.company}
          seller={seller}
          shopTax={shopTaxRow}
        />
      ) : null}
    </section>
  )
}

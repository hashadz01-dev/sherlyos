/**
 * Queue of purchase orders captured from email attachments.
 * Accounts reviews each draft here before creating a shop order.
 */
import { useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { FilterSelect, FilterToolbar } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { listPoQueue } from "@/lib/po-intake/api"
import { poStatusLabel, poStatusTone } from "@/lib/po-intake/rules"

const FILTERS = [
  { value: "open", label: "Needs review" },
  { value: "rejected", label: "Rejected" },
  { value: "converted", label: "Converted" },
  { value: "all", label: "All" },
] as const

export function PoQueuePage() {
  useDocumentTitle("Purchase orders")
  const [status, setStatus] = useState<(typeof FILTERS)[number]["value"]>("open")
  const queue = useQuery({
    queryKey: ["po-queue", status],
    queryFn: () => listPoQueue(status),
  })

  return (
    <section className="min-w-0">
      <PageHeader
        title="Purchase orders"
        description="Purchase orders extracted from email attachments. Review the scraped lines, then create a draft shop order."
      />
      <FilterToolbar>
        <FilterSelect label="Status" value={status} onChange={(value) => setStatus(value as typeof status)}>
          {FILTERS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </FilterSelect>
      </FilterToolbar>
      {queue.isLoading ? <LoadingBlock label="Loading purchase orders" /> : null}
      {queue.error ? (
        <p role="alert" className="text-sm text-destructive">
          {queue.error.message}
        </p>
      ) : null}
      {queue.data && queue.data.length === 0 ? (
        <EmptyState
          title="No purchase orders yet"
          description="Open an email with a PO attachment and choose Extract PO."
        />
      ) : null}
      {queue.data && queue.data.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Buyer</th>
                <th className="px-4 py-3 font-medium">PO</th>
                <th className="px-4 py-3 font-medium">Lines</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {queue.data.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-4 py-3">
                    <Link to={`/po-intake/${row.id}`} className="font-medium underline-offset-2 hover:underline">
                      {row.shop_name || row.buyer_name || row.filename}
                    </Link>
                    <p className="text-xs text-muted-foreground">{row.filename}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p>{row.po_number || "—"}</p>
                    <p className="text-xs text-muted-foreground">{row.po_date || "No PO date"}</p>
                  </td>
                  <td className="px-4 py-3">
                    {row.matched_count} of {row.line_count} matched
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={poStatusTone(row.status)}>{poStatusLabel(row.status)}</StatusBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

/**
 * Queue of purchase orders captured from email attachments.
 * Accounts reviews each draft here before creating a shop order.
 * The queue lives under Email inbox (Show → Purchase orders); /po-intake redirects there.
 */
import { useState } from "react"
import { Link, Navigate } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { FilterSelect, FilterToolbar } from "@/features/masters/MasterControls"
import { listPoQueue, type PoQueueLine } from "@/lib/po-intake/api"
import { poExtractErrorMessage, poStatusLabel, poStatusTone } from "@/lib/po-intake/rules"

const FILTERS = [
  { value: "open", label: "Needs review" },
  { value: "rejected", label: "Rejected" },
  { value: "converted", label: "Converted" },
  { value: "all", label: "All" },
] as const

/** One analyzed line: quantity and the product named on the purchase order. */
function lineLabel(line: PoQueueLine) {
  const qty =
    line.quantity != null ? `${line.quantity}${line.uom_raw ? ` ${line.uom_raw}` : ""}` : null
  return [line.product_name || line.description, qty].filter(Boolean).join(" · ")
}

/** Table + status filter embedded in Email inbox — no second page chrome. */
export function PoQueuePanel({
  syncing = false,
  syncError = null,
}: {
  syncing?: boolean
  syncError?: string | null
}) {
  const [status, setStatus] = useState<(typeof FILTERS)[number]["value"]>("open")
  const queue = useQuery({
    queryKey: ["po-queue", status],
    queryFn: () => listPoQueue(status),
  })

  return (
    <div className="space-y-4">
      <FilterToolbar>
        <FilterSelect label="Status" value={status} onChange={(value) => setStatus(value as typeof status)}>
          {FILTERS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </FilterSelect>
      </FilterToolbar>
      {syncing ? (
        <p className="text-sm text-muted-foreground">Reading purchase-order attachments…</p>
      ) : null}
      {syncError ? (
        <p role="alert" className="text-sm text-destructive">
          {poExtractErrorMessage(syncError)}
        </p>
      ) : null}
      {queue.isLoading ? <LoadingBlock label="Loading purchase orders" /> : null}
      {queue.error ? (
        <p role="alert" className="text-sm text-destructive">
          {queue.error.message}
        </p>
      ) : null}
      {queue.data && queue.data.length === 0 && !syncing ? (
        <EmptyState
          title="No purchase orders yet"
          description="Purchase-order emails are synced automatically. The analyzed buyer, PO number, and lines appear here."
        />
      ) : null}
      {queue.data && queue.data.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Buyer</th>
                <th className="px-4 py-3 font-medium">PO</th>
                <th className="px-4 py-3 font-medium">Purchase info</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {queue.data.map((row) => (
                <tr key={row.id} className="border-t border-border align-top">
                  <td className="px-4 py-3">
                    <Link to={`/po-intake/${row.id}`} className="font-medium underline-offset-2 hover:underline">
                      {row.shop_name || row.buyer_name || row.filename}
                    </Link>
                    <p className="text-xs text-muted-foreground">{row.filename}</p>
                    {row.buyer_gstin ? (
                      <p className="text-xs text-muted-foreground">{row.buyer_gstin}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <p>{row.po_number || "—"}</p>
                    <p className="text-xs text-muted-foreground">{row.po_date || "No PO date"}</p>
                    {row.delivery_date ? (
                      <p className="text-xs text-muted-foreground">Delivery {row.delivery_date}</p>
                    ) : null}
                    {row.grand_total != null ? (
                      <p className="text-xs text-muted-foreground">Total ₹{row.grand_total}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <p>
                      {row.matched_count} of {row.line_count} matched
                    </p>
                    {(row.lines ?? []).length > 0 ? (
                      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                        {(row.lines ?? []).slice(0, 6).map((line) => (
                          <li key={`${row.id}-${line.line_no}`}>{lineLabel(line)}</li>
                        ))}
                        {(row.lines ?? []).length > 6 ? (
                          <li>+{(row.lines ?? []).length - 6} more</li>
                        ) : null}
                      </ul>
                    ) : null}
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
    </div>
  )
}

/** Legacy /po-intake URL — queue now lives on Email inbox. */
export function PoQueuePage() {
  return <Navigate to="/emails?view=po" replace />
}

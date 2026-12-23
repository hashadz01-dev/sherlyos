import { Link, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { formatCasesAndPieces } from "@/lib/masters/pack-quantity"
import { useAccess } from "@/lib/access/use-access"
import {
  pickingKeys,
  previewOrderAllocation,
  releaseOrderPickForDispatch,
  reserveOrderAllocation,
} from "@/lib/picking/api"
import { cutoverBlocksPicking, isStalePickingVersion } from "@/lib/picking/rules"

export function PickingAllocatePage() {
  const { orderId = "" } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { can } = useAccess()
  const preview = useQuery({
    queryKey: pickingKeys.preview(orderId),
    queryFn: () => previewOrderAllocation(orderId),
    enabled: orderId !== "",
  })
  useDocumentTitle(preview.data ? `Allocate ${preview.data.order_number}` : "Allocate order")

  const reserve = useMutation({
    mutationFn: async () => {
      if (!preview.data) throw new Error("Preview is not loaded.")
      const reserved = await reserveOrderAllocation({
        target_order: preview.data.order_id,
        expected_order_version: preview.data.order_version,
        idempotency_key: `pk-reserve-${crypto.randomUUID()}`,
      })
      // Reserved godown cases go straight to dispatch. Packing counts are not used.
      return releaseOrderPickForDispatch({
        target_order: reserved.order_id,
        idempotency_key: `pk-release-${crypto.randomUUID()}`,
      })
    },
    onSuccess: async (detail) => {
      await queryClient.invalidateQueries({ queryKey: pickingKeys.queue("pending_allocation") })
      await queryClient.invalidateQueries({ queryKey: ["dispatch-queue"] })
      navigate(
        can("dispatch.confirm")
          ? `/dispatch/prepare/${detail.order_id}`
          : `/orders/${detail.order_id}`,
      )
    },
  })

  const cutoverMessage = preview.data
    ? cutoverBlocksPicking(preview.data.cutover)
    : null
  const errorMessage =
    reserve.error && isStalePickingVersion(reserve.error)
      ? "This order changed. Reload the preview before reserving."
      : reserve.error?.message

  return (
    <section className="min-w-0">
      <PageHeader
        title={preview.data ? `Allocate ${preview.data.order_number}` : "Allocate order"}
        description="FEFO for expiry-controlled products, FIFO for non-expiring products. If the earliest lot cannot cover a line alone, allocation prefers a later single lot that can cover the full quantity. Allocation normally runs when the Store Keeper accepts the run sheet; use this page to retry an order that was flagged. Verification does not reserve stock. Confirming creates crate and lot reservations without changing the ledger."
        action={
          <Button asChild variant="outline">
            <Link to="/picking">Back to queue</Link>
          </Button>
        }
      />
      {preview.isLoading ? <LoadingBlock label="Loading allocation preview" /> : null}
      {preview.error ? (
        <p role="alert" className="text-sm text-destructive">
          {preview.error.message}
        </p>
      ) : null}
      {preview.data ? (
        <div className="space-y-4">
          {preview.data.delivery_note_status ? (
            <p className="text-sm text-slate-600">
              Delivery note status: {preview.data.delivery_note_status}. A verified order does not
              guarantee reserved stock.
            </p>
          ) : (
            <p className="text-sm text-slate-600">No delivery note on this order.</p>
          )}
          {cutoverMessage ? (
            <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {cutoverMessage}
            </p>
          ) : null}
          {preview.data.blockers.length > 0 ? (
            <ul className="list-disc space-y-1 rounded-xl bg-slate-50 px-6 py-3 text-sm">
              {preview.data.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          ) : null}
          {preview.data.lines.map((line) => (
            <article key={line.order_line_id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">
                  {line.sku} · {line.product_name}
                </h2>
                <StatusBadge tone={line.eligible ? "success" : "danger"}>
                  Ordered{" "}
                  {formatCasesAndPieces(line.requested_cases)} · Eligible{" "}
                  {formatCasesAndPieces(line.allocated_cases)} · Shortfall{" "}
                  {formatCasesAndPieces(line.shortfall_cases)}
                </StatusBadge>
              </div>
              {line.blockers.length > 0 ? (
                <p className="mb-2 text-sm text-destructive">{line.blockers.join(" ")}</p>
              ) : null}
              {line.single_lot_cover || (line.notes && line.notes.length > 0) ? (
                <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
                  {line.notes && line.notes.length > 0
                    ? line.notes.join(" ")
                    : "Single-lot cover overwrite applied: the earliest lot could not cover this line alone."}
                </p>
              ) : null}
              {line.slices.length === 0 ? (
                <p className="text-sm text-slate-600">No eligible crate or lot stock.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="py-2 font-medium">Zone / crate</th>
                      <th className="py-2 font-medium">Lot</th>
                      <th className="py-2 font-medium">Expiry</th>
                      <th className="py-2 font-medium">Available</th>
                      <th className="py-2 font-medium">Reserve</th>
                    </tr>
                  </thead>
                  <tbody>
                    {line.slices.map((slice) => (
                      <tr key={`${slice.lot_id}-${slice.crate_id}`} className="border-t border-slate-100">
                        <td className="py-2">
                          {slice.zone_code} / {slice.crate_code}
                        </td>
                        <td className="py-2">{slice.manufacturer_lot_code ?? slice.lot_id.slice(0, 8)}</td>
                        <td className="py-2">{slice.expiry_date ?? "—"}</td>
                        <td className="py-2">
                          {formatCasesAndPieces(slice.available_cases)}
                        </td>
                        <td className="py-2">
                          {formatCasesAndPieces(slice.reserved_cases)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          ))}
          {errorMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          ) : null}
          {can("picking.allocate") ? (
            <Button
              type="button"
              disabled={!preview.data.eligible || reserve.isPending}
              onClick={() => reserve.mutate()}
            >
              {reserve.isPending ? "Reserving" : "Confirm reservation"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

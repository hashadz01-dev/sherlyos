import { useRef } from "react"
import { useNavigate } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  checkPlanOrderAvailability,
  createDeliveryNote,
  deliveryNoteIdempotencyKey,
} from "@/lib/delivery-notes/api"
import { planOrderPackSummary } from "@/lib/delivery-notes/plan-availability"

/**
 * One-click "Create delivery note" for a verified order.
 * Creates and generates the note in a single request, then opens the finished
 * delivery note (document view with Print) directly. There is no separate
 * confirmation page in between.
 * Authorization and order-state rules are enforced by the create_delivery_note
 * RPC, so a refused request surfaces its message under the button.
 */
export function CreateDeliveryNoteButton({
  orderId,
  label = "Create delivery note",
  className = "w-full sm:w-auto",
}: {
  orderId: string
  label?: string
  className?: string
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // One key per order, kept across clicks: a double click or a retry after a dropped
  // connection replays the same server request instead of creating a second note.
  // Keyed by order so this button stays correct if the host screen switches orders.
  const keysByOrder = useRef(new Map<string, string>())
  function keyFor(targetOrderId: string) {
    let key = keysByOrder.current.get(targetOrderId)
    if (!key) {
      key = deliveryNoteIdempotencyKey("dn-create")
      keysByOrder.current.set(targetOrderId, key)
    }
    return key
  }

  const packing = useQuery({
    queryKey: ["plan-order-availability", orderId],
    queryFn: () => checkPlanOrderAvailability(orderId),
  })
  const packBlock = packing.data ? planOrderPackSummary(packing.data) : null

  const create = useMutation({
    mutationFn: () => createDeliveryNote(orderId, keyFor(orderId)),
    onSuccess: async (detail) => {
      const noteId = detail.delivery_note.id
      // create_delivery_note returns the same payload as get_delivery_note, so seed
      // the detail cache and the note renders immediately instead of flashing a loader.
      queryClient.setQueryData(["delivery-note", noteId], detail)
      // Warm the lazy detail-page chunk so navigation does not show a blank frame.
      await import("@/features/delivery-notes/DeliveryNoteDetailPage").catch(() => undefined)
      // Mark related lists stale without waiting on their refetch.
      void queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
      void queryClient.invalidateQueries({ queryKey: ["verified-orders-without-dn"] })
      void queryClient.invalidateQueries({ queryKey: ["order", orderId] })
      navigate(`/deliveries/${noteId}`)
    },
  })

  return (
    <div className="grid gap-1">
      <Button
        type="button"
        className={className}
        onClick={() => create.mutate()}
        disabled={create.isPending || packing.isLoading || Boolean(packBlock)}
      >
        {create.isPending ? "Creating delivery note…" : label}
      </Button>
      {packBlock ? (
        <p role="alert" className="text-sm text-destructive">
          {packBlock}
        </p>
      ) : null}
      {packing.error ? (
        <p role="alert" className="text-sm text-destructive">
          {packing.error.message}
        </p>
      ) : null}
      {create.error ? (
        <p role="alert" className="text-sm text-destructive">
          {create.error.message}
        </p>
      ) : null}
    </div>
  )
}

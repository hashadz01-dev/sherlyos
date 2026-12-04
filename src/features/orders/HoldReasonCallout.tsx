import { formatIst } from "@/lib/datetime/ist"
import type { OrderEvent, OrderRow } from "@/lib/orders/api"
import { latestHoldNote, orderStatusActorAttribution } from "@/lib/orders/verification"

/**
 * Explains why Accounts held an order.
 * Shared by the order detail screen (salesperson and Accounts) and the edit
 * screen, so whoever must correct the order sees the exact reason, who held it,
 * and when. Renders nothing unless the order is held and a reason was recorded.
 */
export function HoldReasonCallout({
  order,
  events,
  className = "",
}: {
  order: OrderRow
  events: OrderEvent[]
  /** Extra spacing classes from the host screen, such as a bottom margin. */
  className?: string
}) {
  const note = latestHoldNote(order.status, events)
  if (!note) return null

  // "Held by <name>" and the IST time, joined only with the parts that exist.
  const meta = [
    orderStatusActorAttribution(order),
    order.held_at ? formatIst(order.held_at) : null,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <div
      role="status"
      className={`grid gap-1 rounded-2xl bg-[var(--status-warning-bg)] px-4 py-3 text-sm text-[var(--status-warning)] ${className}`.trim()}
    >
      <p className="font-medium">Held for correction.</p>
      {meta ? <p className="text-xs">{meta}</p> : null}
      <p>
        <span className="font-medium">Reason:</span>{" "}
        {/* Preserve line breaks the Accounts user typed in the note. */}
        <span className="whitespace-pre-wrap">{note}</span>
      </p>
    </div>
  )
}

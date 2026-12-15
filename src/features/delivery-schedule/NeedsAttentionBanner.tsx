/**
 * Compact top banner when delivery notes need a route decision. Only renders when non-empty.
 */
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ScheduleRow } from "@/lib/delivery-schedule/api"

export function NeedsAttentionBanner({
  rows,
  onResolve,
}: {
  rows: ScheduleRow[]
  onResolve: () => void
}) {
  if (rows.length === 0) return null

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-950"
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
        <p>
          {rows.length === 1
            ? "1 note needs a route decision"
            : `${rows.length} notes need a route decision`}{" "}
          (no route, conflicting delivery people, or unmapped route list).
        </p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onResolve}>
        Resolve
      </Button>
    </div>
  )
}

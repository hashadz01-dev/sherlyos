/**
 * Compact read-only timeline for godown dispatch / invoice / delivery stamps.
 */
import type { ReactNode } from "react"
import { formatOperationalStamp, type OperationalStamp } from "@/lib/operations/timestamps"

export type OperationalStampView = OperationalStamp & {
  /** Replaces the default time when a stamp needs a name or a status under it. */
  content?: ReactNode
}

export function OperationalTimestamps({
  title = "Operational timestamps",
  stamps,
}: {
  title?: string
  stamps: OperationalStampView[]
}) {
  if (stamps.length === 0) return null

  return (
    <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200/80">
      <h2 className="mb-3 text-sm font-medium">{title}</h2>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {stamps.map((row) => (
          <div key={row.label}>
            {row.content ?? (
              <>
                <dt className="text-slate-500">{row.label}</dt>
                <dd className={row.at ? "font-medium text-foreground" : "text-muted-foreground"}>
                  {formatOperationalStamp(row.at)}
                </dd>
              </>
            )}
          </div>
        ))}
      </dl>
    </div>
  )
}

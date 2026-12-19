import type { PreparedPeriodMetric } from "@/features/dashboard/period-metrics"

/**
 * Historical activity counts for the selected window.
 * Unauthorized metrics stay hidden. A failed load is shown as an error, not as zero.
 */
export function PeriodActivityPanel({
  metrics,
  loading = false,
  error = null,
}: {
  metrics?: PreparedPeriodMetric[] | null
  loading?: boolean
  error?: string | null
}) {
  if (loading) {
    return (
      <p className="mb-4 text-sm text-muted-foreground" role="status">
        Loading period activity…
      </p>
    )
  }

  if (error) {
    return (
      <div
        className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 ring-1 ring-amber-200"
        role="alert"
      >
        Period metrics could not load: {error}
      </div>
    )
  }

  const ready = (metrics ?? []).filter((metric) => metric.state === "ready")
  if (ready.length === 0) {
    return (
      <p className="mb-4 text-sm text-muted-foreground" role="status">
        No authorized period metrics for this window.
      </p>
    )
  }

  return (
    <section className="mb-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <h2 className="text-sm font-semibold text-slate-900">Historical activity</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Event counts for the selected period. Stock and open queues stay on the current snapshot.
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {ready.map((metric) => (
          <li
            key={metric.key}
            className="rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200/70"
          >
            <p className="text-[11px] font-medium text-slate-500">{metric.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-slate-950">
              {metric.total}
            </p>
            <p className="mt-0.5 text-[10px] text-slate-400">
              {metric.series?.length ?? 0} UTC days
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

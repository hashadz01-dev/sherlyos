import { Button } from "@/components/ui/button"
import type { FloorFilter } from "@/features/administration/godowns/components/floor-map/selection"

const FILTERS: { id: FloorFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "stock", label: "With stock" },
  { id: "empty", label: "Empty" },
]

export function FloorMapToolbar({
  query,
  onQuery,
  filter,
  onFilter,
  measurements,
  onMeasurements,
}: {
  query: string
  onQuery: (value: string) => void
  filter: FloorFilter
  onFilter: (value: FloorFilter) => void
  measurements: boolean
  onMeasurements: (value: boolean) => void
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="min-w-[12rem] flex-1">
        <span className="sr-only">Find a product on the floor</span>
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Find a product on the floor"
          className="h-9 w-full rounded-lg border border-border bg-white px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </label>
      <div
        role="group"
        aria-label="Crate filter"
        className="flex rounded-lg bg-white p-0.5 ring-1 ring-slate-200"
      >
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={filter === item.id}
            onClick={() => onFilter(item.id)}
            className={`rounded-md px-2.5 py-1.5 text-sm ${
              filter === item.id
                ? "bg-[var(--color-navy)] text-white"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <Button
        type="button"
        variant={measurements ? "default" : "outline"}
        size="sm"
        aria-pressed={measurements}
        onClick={() => onMeasurements(!measurements)}
      >
        Measurements
      </Button>
    </div>
  )
}

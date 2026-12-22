import type { FloorZoneView } from "@/lib/warehouse/floor-map"

export function ZoneSummaryList({
  zones,
  stockReady,
  selectedKey,
  onSelect,
}: {
  zones: FloorZoneView[]
  stockReady: boolean
  selectedKey: string | null
  onSelect: (key: string) => void
}) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
      <h2 className="mb-3 text-sm font-semibold">Zones</h2>
      <ul className="space-y-2">
        {zones.map((zone) => {
          const capacity = zone.metrics?.configuredCapacity ?? 0
          const onHand = zone.metrics?.onHand ?? 0
          const ratio =
            stockReady && zone.zone && capacity > 0 ? Math.min(1, onHand / capacity) : 0
          const label = !zone.zone
            ? "Not set up"
            : !stockReady
              ? "Stock figures are unavailable"
              : `${onHand} of ${capacity}`
          return (
            <li key={zone.key}>
              <button
                type="button"
                onClick={() => onSelect(zone.key)}
                aria-pressed={selectedKey === zone.key}
                className={`flex w-full items-center gap-3 rounded-lg px-1 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-navy)] ${
                  selectedKey === zone.key ? "bg-slate-50" : ""
                }`}
              >
                <span className="w-16 text-sm font-medium">Zone {zone.key}</span>
                <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <span
                    className={`block h-full ${
                      zone.quarantine ? "bg-[var(--status-quarantine)]" : "bg-emerald-600"
                    }`}
                    style={{ width: `${Math.round(ratio * 100)}%` }}
                  />
                </span>
                <span className="w-28 text-right text-sm tabular-nums text-muted-foreground">
                  {label}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

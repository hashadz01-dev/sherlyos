import { useMemo, useState } from "react"
import { Link } from "react-router"
import { Metric } from "@/features/administration/godowns/components/WarehouseChrome"
import { FloorMap } from "@/features/administration/godowns/components/floor-map/FloorMap"
import { FloorMapToolbar } from "@/features/administration/godowns/components/floor-map/FloorMapToolbar"
import { LocationPanel } from "@/features/administration/godowns/components/floor-map/LocationPanel"
import { RackElevation } from "@/features/administration/godowns/components/floor-map/RackElevation"
import { ZoneSummaryList } from "@/features/administration/godowns/components/floor-map/ZoneSummaryList"
import type {
  FloorFilter,
  FloorSelection,
} from "@/features/administration/godowns/components/floor-map/selection"
import { formatCases } from "@/lib/warehouse/capacity"
import { buildFloorMap } from "@/lib/warehouse/floor-map"
import type { FloorPlan } from "@/lib/warehouse/floor-plan"
import type { GodownRecord, WarehouseSnapshot } from "@/lib/warehouse/model"
import { zoneCratesPath } from "@/lib/warehouse/paths"
import type { WarehouseZone } from "@/lib/warehouse/api"

/** Mapped godown floor. Off-plan stock stays listed under the drawing. */
export function GodownFloorMap({
  plan,
  snapshot,
  godown,
  godowns,
  zonesHere,
  stockReady,
  stockBlocked,
}: {
  plan: FloorPlan
  snapshot: WarehouseSnapshot
  godown: GodownRecord
  godowns: GodownRecord[]
  zonesHere: WarehouseZone[]
  stockReady: boolean
  stockBlocked: boolean
}) {
  const model = useMemo(
    () => buildFloorMap(snapshot, godown.id, plan),
    [snapshot, godown.id, plan],
  )
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<FloorFilter>("all")
  const [measurements, setMeasurements] = useState(true)
  const [selection, setSelection] = useState<FloorSelection>(null)
  const offPlanEmpty =
    model.offPlanZones.length === 0 && model.offPlanCrates.length === 0

  return (
    <div className="max-w-full overflow-x-hidden">
      <dl className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <Metric
            label="Cases on hand"
            value={
              stockReady
                ? formatCases(model.godownCases)
                : "Stock figures are unavailable"
            }
          />
        </div>
        <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <Metric
            label="Floor crates set up"
            value={`${model.placesSetUp} of ${model.placeCount}`}
          />
        </div>
        <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <Metric
            label="Empty crates"
            value={stockReady ? String(model.emptyCrates) : "Stock figures are unavailable"}
          />
        </div>
      </dl>

      <FloorMapToolbar
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        measurements={measurements}
        onMeasurements={setMeasurements}
      />

      {stockBlocked || !stockReady ? (
        <p role="status" className="mb-3 text-sm text-muted-foreground">
          Stock figures are unavailable
        </p>
      ) : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 max-w-full overflow-x-auto rounded-2xl bg-white p-3 ring-1 ring-slate-200">
          <FloorMap
            plan={plan}
            model={model}
            stockReady={stockReady}
            measurements={measurements}
            query={query}
            filter={filter}
            selection={selection}
            onSelect={setSelection}
          />
          <ul className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <li className="flex items-center gap-1.5">
              <span className="size-3 rounded-sm bg-emerald-200" aria-hidden="true" />
              Stock, filled to the level held
            </li>
            <li className="flex items-center gap-1.5">
              <span
                className="size-3 rounded-sm bg-[var(--status-quarantine-bg)] ring-1 ring-[var(--status-quarantine)]"
                aria-hidden="true"
              />
              Quarantine
            </li>
          </ul>
        </div>
        <LocationPanel
          model={model}
          selection={selection}
          stockReady={stockReady}
          godown={godown}
          godowns={godowns}
          zonesHere={zonesHere}
          crates={snapshot.crates}
        />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <RackElevation
          shelves={model.shelves}
          bays={plan.rack.bays}
          levels={plan.rack.levels}
          stockReady={stockReady}
          highlighted={selection?.kind === "rack" || selection?.kind === "shelf"}
          selectedCode={selection?.kind === "shelf" ? selection.code : null}
          onSelect={(code) => setSelection({ kind: "shelf", code })}
        />
        <ZoneSummaryList
          zones={model.zones}
          stockReady={stockReady}
          selectedKey={selection?.kind === "zone" ? selection.key : null}
          onSelect={(key) => setSelection({ kind: "zone", key })}
        />
      </div>
      {offPlanEmpty ? null : (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold">Not on the floor plan</h2>
          <ul className="grid gap-2">
            {model.offPlanZones.map((row) => (
              <li key={row.zone.id}>
                <Link
                  to={zoneCratesPath(godown, godowns, row.zone, zonesHere)}
                  className="block rounded-2xl bg-white p-3 text-sm ring-1 ring-slate-200"
                >
                  {row.zone.name} ({row.zone.code}) ·{" "}
                  {stockReady ? formatCases(row.cases) : "Stock figures are unavailable"}
                </Link>
              </li>
            ))}
            {model.offPlanCrates.map((row) => (
              <li key={row.crate.id}>
                <Link
                  to={zoneCratesPath(godown, godowns, row.zone, zonesHere)}
                  className="block rounded-2xl bg-white p-3 text-sm ring-1 ring-slate-200"
                >
                  {row.crate.code} in {row.zone.code} ·{" "}
                  {stockReady ? formatCases(row.cases) : "Stock figures are unavailable"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

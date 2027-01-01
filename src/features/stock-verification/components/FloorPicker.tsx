import type { ReactNode } from "react"
import { CountFloorMap } from "@/features/stock-verification/components/CountFloorMap"
import {
  placeTones,
  type PlaceTone,
  type PlaceView,
} from "@/features/stock-verification/components/place-view"
import {
  CrateTiles,
  ZoneChips,
  type CrateTile,
} from "@/features/stock-verification/components/ZonePicker"
import type { FloorPlan } from "@/lib/warehouse/floor-plan"

export type PickerCrate = CrateTile & { place: string | null }

export type PickerZone = {
  key: string
  kind: "floor" | "rack" | "off-plan"
  note: string
  finished: boolean
  crates: PickerCrate[]
}

export type PickerSelection = { zoneKey: string; crateId: string | null } | null

function zoneName(zone: { key: string; kind: PickerZone["kind"] }) {
  return zone.kind === "rack" ? "Rack" : `Zone ${zone.key}`
}

/**
 * Zone, then crate, then whatever the page shows for that crate.
 * Wide screens pick on the floor map. Narrow ones pick with zone buttons and tiles.
 */
export function FloorPicker({
  plan,
  zones,
  selection,
  onSelect,
  legend,
  placeholder,
  children,
}: {
  plan: FloorPlan
  zones: PickerZone[]
  selection: PickerSelection
  onSelect: (selection: PickerSelection) => void
  legend: { tone: PlaceTone; label: string }[]
  /** Shown before a zone is picked. */
  placeholder: ReactNode
  /** Products of the selected crate. */
  children: ReactNode
}) {
  const places = new Map<string, PlaceView>()
  const byPlace = new Map<string, { zoneKey: string; crateId: string }>()
  for (const zone of zones) {
    for (const crate of zone.crates) {
      if (!crate.place) continue
      places.set(crate.place, crate.view)
      byPlace.set(crate.place, { zoneKey: zone.key, crateId: crate.id })
    }
  }
  const zone = zones.find((row) => row.key === selection?.zoneKey) ?? null
  const crate = zone?.crates.find((row) => row.id === selection?.crateId) ?? null
  const offPlan = zones.filter(
    (row) => row.kind === "off-plan" || row.crates.some((item) => !item.place),
  )
  const chips = (rows: PickerZone[]) => (
    <ZoneChips
      zones={rows.map((row) => ({
        key: row.key,
        name: zoneName(row),
        note: row.note,
        finished: row.finished,
      }))}
      selected={zone?.key ?? null}
      onSelect={(key) => onSelect({ zoneKey: key, crateId: null })}
    />
  )

  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 items-start gap-4 @7xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="min-w-0 @3xl:rounded-2xl @3xl:bg-white @3xl:p-4 @3xl:ring-1 @3xl:ring-slate-200">
          <div className="@3xl:hidden">{chips(zones)}</div>
          <div className="hidden @3xl:block">
            <CountFloorMap
              plan={plan}
              places={places}
              zoneNotes={new Map(zones.map((row) => [row.key, row.note]))}
              selectedZone={zone?.key ?? null}
              selectedPlace={crate?.place ?? null}
              onSelectZone={(key) => onSelect({ zoneKey: key, crateId: null })}
              onSelectPlace={(code) => onSelect(byPlace.get(code) ?? null)}
            />
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {legend.map((item) => (
                <li key={item.tone} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-3 rounded-sm border"
                    style={{
                      background: placeTones[item.tone].fill,
                      borderColor: placeTones[item.tone].stroke,
                    }}
                  />
                  {item.label}
                </li>
              ))}
            </ul>
            {offPlan.length > 0 ? (
              <div className="mt-4 grid gap-2">
                <p className="text-sm font-medium">Places that are not on the floor map</p>
                {chips(offPlan)}
              </div>
            ) : null}
          </div>
        </div>
        <div className="min-w-0 rounded-2xl bg-white p-4 text-sm ring-1 ring-slate-200">
          {zone ? (
            <div className="grid min-w-0 gap-4">
              {crate ? (
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">
                    {zone.kind === "rack" ? "Shelf" : "Crate"} {crate.code}
                  </h2>
                  <button
                    type="button"
                    className="min-h-9 cursor-pointer rounded-lg px-2 text-sm font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand"
                    onClick={() => onSelect({ zoneKey: zone.key, crateId: null })}
                  >
                    Back to {zone.kind === "rack" ? "the rack" : `zone ${zone.key}`}
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <h2 className="text-lg font-semibold">{zoneName(zone)}</h2>
                    <p className="text-muted-foreground">
                      Pick a {zone.kind === "rack" ? "shelf" : "crate"}.
                      {zone.kind === "floor" ? " The bottom row is nearest the entrance." : ""}
                    </p>
                  </div>
                  <CrateTiles
                    tiles={zone.crates}
                    kind={zone.kind}
                    selected={null}
                    onSelect={(id) => onSelect({ zoneKey: zone.key, crateId: id })}
                  />
                </>
              )}
              {crate ? children : null}
            </div>
          ) : (
            placeholder
          )}
        </div>
      </div>
    </div>
  )
}

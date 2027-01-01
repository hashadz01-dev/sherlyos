import { cn } from "cn"
import { placeTones, type PlaceView } from "@/features/stock-verification/components/place-view"

export type ZoneOption = { key: string; name: string; note: string; finished: boolean }

/** Zone buttons. On a phone these replace the zone labels on the floor map. */
export function ZoneChips({
  zones,
  selected,
  onSelect,
}: {
  zones: ZoneOption[]
  selected: string | null
  onSelect: (key: string) => void
}) {
  return (
    <div role="group" aria-label="Zones" className="flex flex-wrap gap-2">
      {zones.map((zone) => (
        <button
          key={zone.key}
          type="button"
          aria-pressed={selected === zone.key}
          onClick={() => onSelect(zone.key)}
          className={cn(
            "min-h-11 cursor-pointer rounded-xl border px-3 py-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
            selected === zone.key
              ? "border-navy bg-navy text-white"
              : zone.finished
                ? "border-emerald-600/40 bg-emerald-50 text-emerald-950"
                : "border-slate-300 bg-white text-navy",
          )}
        >
          <span className="block font-semibold">{zone.name}</span>
          <span className="block text-xs">{zone.note}</span>
        </button>
      ))}
    </div>
  )
}

export type CrateTile = { id: string; code: string; view: PlaceView }

/**
 * Crates of one zone, laid out the way they stand: back wall at the top, entrance
 * wall at the bottom. Rack shelves show as the front view, level 4 at the top.
 */
export function CrateTiles({
  tiles,
  kind,
  selected,
  onSelect,
}: {
  tiles: CrateTile[]
  kind: "floor" | "rack" | "off-plan"
  selected: string | null
  onSelect: (id: string) => void
}) {
  return (
    <div
      role="group"
      aria-label={kind === "rack" ? "Shelves" : "Crates"}
      className={cn("grid gap-2", kind === "rack" ? "grid-cols-4" : "grid-cols-2")}
    >
      {arrange(tiles, kind).map((tile) => {
        const tone = placeTones[tile.view.tone]
        return (
          <button
            key={tile.id}
            type="button"
            aria-label={tile.view.label}
            aria-pressed={selected === tile.id}
            onClick={() => onSelect(tile.id)}
            style={{ background: tone.fill, borderColor: tone.stroke, color: tone.text }}
            className={cn(
              "min-h-14 min-w-0 cursor-pointer rounded-xl border px-2 py-1.5 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
              selected === tile.id && "ring-2 ring-navy",
            )}
          >
            <span className="block text-sm font-semibold">{tile.code}</span>
            <span className="block text-xs">{tile.view.note ?? "Empty"}</span>
          </button>
        )
      })}
    </div>
  )
}

function arrange(tiles: CrateTile[], kind: "floor" | "rack" | "off-plan") {
  if (kind === "off-plan") return tiles
  if (kind === "floor") {
    const rows: CrateTile[][] = []
    for (let index = 0; index < tiles.length; index += 2) rows.push(tiles.slice(index, index + 2))
    return rows.reverse().flat()
  }
  // R-A1 to R-D4: highest level first, bays left to right.
  return [...tiles].sort(
    (left, right) =>
      right.code.slice(-1).localeCompare(left.code.slice(-1)) ||
      left.code.localeCompare(right.code),
  )
}

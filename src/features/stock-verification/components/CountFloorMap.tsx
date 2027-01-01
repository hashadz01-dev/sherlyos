import type { KeyboardEvent } from "react"
import {
  FloorPlanBase,
  FloorPlanWalls,
} from "@/features/administration/godowns/components/floor-map/FloorPlanShell"
import { placeTones, type PlaceView } from "@/features/stock-verification/components/place-view"
import { cratePlaces, shelfCode, type FloorPlan } from "@/lib/warehouse/floor-plan"

const PAD = 14

function activate(event: KeyboardEvent, action: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault()
    action()
  }
}

function hitProps(label: string, pressed: boolean, action: () => void) {
  return {
    role: "button",
    tabIndex: 0,
    "aria-label": label,
    "aria-pressed": pressed,
    className: "floor-map-hit cursor-pointer",
    onClick: action,
    onKeyDown: (event: KeyboardEvent) => activate(event, action),
  }
}

/**
 * The godown floor used for picking a place to count. Same walls and crate
 * places as the Godowns page, coloured by what each crate still needs.
 */
export function CountFloorMap({
  plan,
  places,
  zoneNotes,
  selectedZone,
  selectedPlace,
  onSelectZone,
  onSelectPlace,
}: {
  plan: FloorPlan
  /** Keyed by place code, such as A-01 or R-B2. */
  places: Map<string, PlaceView>
  /** Short line under each zone letter, keyed by zone. */
  zoneNotes: Map<string, string>
  selectedZone: string | null
  selectedPlace: string | null
  onSelectZone: (key: string) => void
  onSelectPlace: (code: string) => void
}) {
  const roomW = plan.room.width
  const roomD = plan.room.depth
  const bayTop = roomD - plan.bay.depth
  const totalW = roomW + plan.bay.width
  const aisleY = plan.crate.depth * 2
  const aisleH = roomD - plan.crate.depth * 4
  const rackKey = plan.rack.zoneCode
  const rackNote = zoneNotes.get(rackKey)

  return (
    <svg
      role="group"
      aria-label="Godown floor map"
      viewBox={`${-PAD} ${-PAD} ${totalW + PAD * 2} ${roomD + PAD * 2}`}
      className="h-auto w-full"
    >
      <FloorPlanBase plan={plan} />

      {cratePlaces(plan).map((place) => {
        const view = places.get(place.code)
        const tone = placeTones[view?.tone ?? "missing"]
        const selected = selectedPlace === place.code
        const body = (
          <>
            <rect
              x={place.x}
              y={place.y + 2}
              width={place.width}
              height={place.depth - 4}
              rx={14}
              fill={selected ? "var(--color-navy)" : tone.fill}
              stroke={selected ? "var(--color-navy)" : tone.stroke}
              strokeWidth={2.5}
              strokeDasharray={view ? undefined : "8 6"}
            />
            <text
              x={place.x + place.width / 2}
              y={place.y + place.depth / 2 + (view?.note ? 0 : 12)}
              textAnchor="middle"
              fontSize={36}
              fontWeight={700}
              fill={selected ? "#ffffff" : tone.text}
            >
              {String(place.slot).padStart(2, "0")}
            </text>
            {view?.note ? (
              <text
                x={place.x + place.width / 2}
                y={place.y + place.depth / 2 + 30}
                textAnchor="middle"
                fontSize={22}
                fontWeight={600}
                fill={selected ? "#ffffff" : tone.text}
              >
                {view.note}
              </text>
            ) : null}
          </>
        )
        return view ? (
          <g
            key={place.code}
            {...hitProps(view.label, selected, () => onSelectPlace(place.code))}
          >
            {body}
          </g>
        ) : (
          <g key={place.code} aria-hidden="true">
            {body}
          </g>
        )
      })}

      {plan.zones.map((zone) => {
        const note = zoneNotes.get(zone.key)
        if (note === undefined) return null
        const selected = selectedZone === zone.key
        return (
          <g
            key={zone.key}
            {...hitProps(`Zone ${zone.key}, ${note}`, selected, () => onSelectZone(zone.key))}
          >
            <rect
              x={zone.x + 8}
              y={aisleY + 8}
              width={zone.width - 16}
              height={aisleH - 16}
              rx={12}
              fill={selected ? "var(--color-navy)" : "#ffffff"}
              stroke={selected ? "var(--color-navy)" : "#93c5fd"}
              strokeWidth={2}
            />
            <text
              x={zone.x + 30}
              y={aisleY + aisleH / 2 + 12}
              fontSize={36}
              fontWeight={700}
              fill={selected ? "#ffffff" : "var(--color-navy)"}
            >
              {zone.key}
            </text>
            <text
              x={zone.x + zone.width - 28}
              y={aisleY + aisleH / 2 + 8}
              textAnchor="end"
              fontSize={22}
              fontWeight={600}
              fill={selected ? "#ffffff" : "#334155"}
            >
              {note}
            </text>
          </g>
        )
      })}

      {rackNote === undefined ? null : (
        <g
          {...hitProps(`Rack, ${rackNote}`, selectedZone === rackKey, () => onSelectZone(rackKey))}
        >
          <rect
            x={roomW + 10}
            y={bayTop + 10}
            width={plan.bay.width - 20}
            height={plan.bay.depth - 20}
            rx={12}
            fill="#ffffff"
            stroke={selectedZone === rackKey ? "var(--color-navy)" : "#93c5fd"}
            strokeWidth={selectedZone === rackKey ? 8 : 2}
          />
          <text
            x={roomW + plan.bay.width / 2}
            y={bayTop + 52}
            textAnchor="middle"
            fontSize={30}
            fontWeight={700}
            fill="var(--color-navy)"
          >
            Rack
          </text>
          <text
            x={roomW + plan.bay.width / 2}
            y={bayTop + 82}
            textAnchor="middle"
            fontSize={22}
            fontWeight={600}
            fill="#334155"
          >
            {rackNote}
          </text>
          {/* Front view in small: bays across, level 4 at the top. */}
          {plan.rack.bays.flatMap((bay, column) =>
            Array.from({ length: plan.rack.levels }, (_, index) => {
              const view = places.get(shelfCode(plan, bay, plan.rack.levels - index))
              const tone = placeTones[view?.tone ?? "missing"]
              return (
                <rect
                  key={`${bay}${index}`}
                  x={roomW + 26 + column * 38}
                  y={bayTop + 104 + index * 50}
                  width={33}
                  height={44}
                  rx={6}
                  fill={tone.fill}
                  stroke={tone.stroke}
                  strokeWidth={2}
                />
              )
            }),
          )}
        </g>
      )}

      <FloorPlanWalls plan={plan} />
    </svg>
  )
}

/** Small drawing for a godown card. Colour only, so the card text carries the meaning. */
export function MiniFloorMap({
  plan,
  places,
}: {
  plan: FloorPlan
  places: Map<string, PlaceView>
}) {
  const roomW = plan.room.width
  const roomD = plan.room.depth
  const bayTop = roomD - plan.bay.depth
  return (
    <svg
      aria-hidden="true"
      viewBox={`${-PAD} ${-PAD} ${roomW + plan.bay.width + PAD * 2} ${roomD + PAD * 2}`}
      className="h-auto w-full"
    >
      <FloorPlanBase plan={plan} />
      {cratePlaces(plan).map((place) => {
        const tone = placeTones[places.get(place.code)?.tone ?? "empty"]
        return (
          <rect
            key={place.code}
            x={place.x + 4}
            y={place.y + 6}
            width={place.width - 8}
            height={place.depth - 12}
            rx={14}
            fill={tone.solid}
          />
        )
      })}
      {plan.rack.bays.flatMap((bay, column) =>
        Array.from({ length: plan.rack.levels }, (_, index) => {
          const view = places.get(shelfCode(plan, bay, plan.rack.levels - index))
          return (
            <rect
              key={`${bay}${index}`}
              x={roomW + 22 + column * 40}
              y={bayTop + 24 + index * 72}
              width={34}
              height={62}
              rx={6}
              fill={placeTones[view?.tone ?? "empty"].solid}
            />
          )
        }),
      )}
      <FloorPlanWalls plan={plan} entrance={false} />
    </svg>
  )
}

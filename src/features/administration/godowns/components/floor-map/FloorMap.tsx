import type { KeyboardEvent } from "react"
import { crateCapacityCases } from "@/lib/warehouse/capacity"
import type { FloorMapModel, FloorCratePlace } from "@/lib/warehouse/floor-map"
import type { FloorPlan } from "@/lib/warehouse/floor-plan"
import type { FloorFilter, FloorSelection } from "@/features/administration/godowns/components/floor-map/selection"

const PAD = { left: 78, top: 52, right: 72, bottom: 96 }

function activate(event: KeyboardEvent, action: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault()
    action()
  }
}

function productMatches(
  products: { name: string; sku: string }[],
  query: string,
) {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return products.some(
    (line) =>
      line.name.toLowerCase().includes(needle) ||
      line.sku.toLowerCase().includes(needle),
  )
}

function placeVisible(
  place: FloorCratePlace,
  filter: FloorFilter,
  query: string,
  stockReady: boolean,
) {
  if (!productMatches(place.products, query) && query.trim()) return false
  if (filter === "all") return true
  if (!place.setUp) return false
  if (!stockReady) return true
  const onHand = place.metrics?.onHand ?? 0
  if (filter === "stock") return onHand > 0
  return onHand === 0
}

function crateLabel(place: FloorCratePlace, stockReady: boolean) {
  if (!place.setUp) return `Crate ${place.code}, not set up`
  if (!stockReady) return `Crate ${place.code}, stock figures are unavailable`
  const capacity = place.crate ? crateCapacityCases(place.crate) : 0
  const onHand = place.metrics?.onHand ?? 0
  const bits = [`Crate ${place.code}, ${onHand} of ${capacity} cases`]
  if (place.quarantine) bits.push("quarantine")
  if (place.crate && !place.crate.is_active) bits.push("inactive")
  if ((place.metrics?.overCapacity ?? 0) > 0) bits.push("over capacity")
  return bits.join(", ")
}

function fillTone(place: FloorCratePlace) {
  if (!place.setUp) return "none"
  if (place.crate && !place.crate.is_active) return "#cbd5e1"
  if ((place.metrics?.overCapacity ?? 0) > 0) return "#fde68a"
  if (place.quarantine) return "#fed7aa"
  return "#bbf7d0"
}

/** Dimension line. Side lengths turn upright so the label stays inside the drawing. */
function Measure({
  x1,
  y1,
  x2,
  y2,
  label,
  labelX,
  labelY,
}: {
  x1: number
  y1: number
  x2: number
  y2: number
  label: string
  labelX: number
  labelY: number
}) {
  const vertical = x1 === x2
  return (
    <g aria-hidden="true">
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#64748b" strokeWidth={1.5} />
      {vertical ? (
        <>
          {/* Ticks cross a vertical dimension line. */}
          <line
            x1={x1 - 6}
            y1={y1}
            x2={x1 + 6}
            y2={y1}
            stroke="#64748b"
            strokeWidth={1.5}
          />
          <line
            x1={x2 - 6}
            y1={y2}
            x2={x2 + 6}
            y2={y2}
            stroke="#64748b"
            strokeWidth={1.5}
          />
        </>
      ) : (
        <>
          <line
            x1={x1}
            y1={y1 - 6}
            x2={x1}
            y2={y1 + 6}
            stroke="#64748b"
            strokeWidth={1.5}
          />
          <line
            x1={x2}
            y1={y2 - 6}
            x2={x2}
            y2={y2 + 6}
            stroke="#64748b"
            strokeWidth={1.5}
          />
        </>
      )}
      <text
        x={labelX}
        y={labelY}
        textAnchor="middle"
        dominantBaseline={vertical ? "middle" : undefined}
        fontSize={18}
        fill="#334155"
        transform={vertical ? `rotate(-90 ${labelX} ${labelY})` : undefined}
      >
        {label}
      </text>
    </g>
  )
}

export function FloorMap({
  plan,
  model,
  stockReady,
  measurements,
  query,
  filter,
  selection,
  onSelect,
}: {
  plan: FloorPlan
  model: FloorMapModel
  stockReady: boolean
  measurements: boolean
  query: string
  filter: FloorFilter
  selection: FloorSelection
  onSelect: (selection: FloorSelection) => void
}) {
  const roomW = plan.room.width
  const roomD = plan.room.depth
  const bayTop = roomD - plan.bay.depth
  const totalW = roomW + plan.bay.width
  const viewW = totalW + PAD.left + PAD.right
  const viewH = roomD + PAD.top + PAD.bottom
  const aisleY = plan.crate.depth * 2
  const aisleH = roomD - plan.crate.depth * 4

  return (
    <svg
      role="img"
      aria-label="Godown floor plan drawn to scale"
      viewBox={`${-PAD.left} ${-PAD.top} ${viewW} ${viewH}`}
      className="floor-map-svg h-auto w-full max-[900px]:min-w-[860px]"
    >
      {/* Floor */}
      <path
        d={`M0 0 H${roomW} V${bayTop} H${totalW} V${roomD} H0 Z`}
        fill="#f8fafc"
      />
      <rect
        x={0}
        y={aisleY}
        width={roomW}
        height={Math.max(aisleH, 0)}
        fill="#eef4fb"
      />

      {/* Zone dividers */}
      {plan.zones.slice(1).map((zone) => (
        <line
          key={zone.key}
          x1={zone.x}
          y1={0}
          x2={zone.x}
          y2={roomD}
          stroke="#93c5fd"
          strokeWidth={2}
          strokeDasharray="8 8"
        />
      ))}

      {/* Crates */}
      {model.zones.flatMap((zone) =>
        zone.places.map((place) => {
          const shown = placeVisible(place, filter, query, stockReady)
          const selected =
            selection?.kind === "crate" && selection.code === place.code
          const capacity = place.crate ? crateCapacityCases(place.crate) : 0
          const onHand = place.metrics?.onHand ?? 0
          const ratio =
            stockReady && place.setUp && capacity > 0
              ? Math.min(1, onHand / capacity)
              : 0
          const fillH = place.depth * ratio
          const selectedZone =
            selection?.kind === "zone" && selection.key === place.zoneKey
          return (
            <g
              key={place.code}
              role="button"
              tabIndex={0}
              aria-label={crateLabel(place, stockReady)}
              aria-pressed={selected}
              opacity={shown ? 1 : 0.22}
              className="floor-map-hit"
              onClick={() => onSelect({ kind: "crate", code: place.code })}
              onKeyDown={(event) =>
                activate(event, () => onSelect({ kind: "crate", code: place.code }))
              }
            >
              <clipPath id={`crate-${place.code}`}>
                <rect
                  x={place.x}
                  y={place.y}
                  width={place.width}
                  height={place.depth}
                  rx={14}
                />
              </clipPath>
              <rect
                x={place.x}
                y={place.y}
                width={place.width}
                height={place.depth}
                rx={14}
                fill={place.setUp ? "#ffffff" : "#f8fafc"}
                stroke={
                  selected || selectedZone
                    ? "var(--color-brand)"
                    : place.quarantine
                      ? "var(--status-quarantine)"
                      : "#94a3b8"
                }
                strokeWidth={selected ? 5 : 2.5}
                strokeDasharray={place.setUp ? undefined : "8 6"}
              />
              {place.setUp && stockReady ? (
                <rect
                  className="floor-crate-fill"
                  clipPath={`url(#crate-${place.code})`}
                  x={place.x}
                  y={place.y + place.depth - fillH}
                  width={place.width}
                  height={fillH}
                  fill={fillTone(place)}
                />
              ) : null}
              <text
                x={place.x + place.width / 2}
                y={place.y + place.depth / 2 - (place.setUp ? 4 : -6)}
                textAnchor="middle"
                fontSize={28}
                fontWeight={700}
                fill="var(--color-navy)"
              >
                {String(place.slot).padStart(2, "0")}
              </text>
              {place.setUp ? (
                <text
                  x={place.x + place.width / 2}
                  y={place.y + place.depth / 2 + 24}
                  textAnchor="middle"
                  fontSize={16}
                  fill="var(--color-navy)"
                >
                  {!stockReady
                    ? "—"
                    : `${onHand}/${capacity}`}
                </text>
              ) : null}
              {place.quarantine && place.setUp ? (
                <text
                  x={place.x + place.width / 2}
                  y={place.y + 16}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--status-quarantine)"
                >
                  Q
                </text>
              ) : null}
            </g>
          )
        }),
      )}

      {/* Zone labels in the aisle */}
      {model.zones.map((zone) => {
        const planZone = plan.zones.find((row) => row.key === zone.key)
        if (!planZone) return null
        const selected = selection?.kind === "zone" && selection.key === zone.key
        const cases =
          !zone.zone
            ? "Not set up"
            : !stockReady
              ? "Stock unavailable"
              : `${zone.metrics?.onHand ?? 0} cases`
        return (
          <g
            key={`label-${zone.key}`}
            role="button"
            tabIndex={0}
            aria-label={`Zone ${zone.key}, ${cases}${zone.quarantine ? ", quarantine" : ""}`}
            aria-pressed={selected}
            className="floor-map-hit"
            onClick={() => onSelect({ kind: "zone", key: zone.key })}
            onKeyDown={(event) =>
              activate(event, () => onSelect({ kind: "zone", key: zone.key }))
            }
          >
            <rect
              x={planZone.x + 8}
              y={aisleY + 10}
              width={planZone.width - 16}
              height={Math.max(aisleH - 20, 36)}
              rx={10}
              fill={selected ? "#dbeafe" : "transparent"}
            />
            <text
              x={planZone.x + planZone.width / 2}
              y={aisleY + aisleH / 2 - 6}
              textAnchor="middle"
              fontSize={26}
              fontWeight={700}
              fill="var(--color-navy)"
            >
              {zone.key}
            </text>
            <text
              x={planZone.x + planZone.width / 2}
              y={aisleY + aisleH / 2 + 18}
              textAnchor="middle"
              fontSize={14}
              fill="var(--color-navy)"
            >
              {cases}
            </text>
          </g>
        )
      })}

      {/* Rack bay */}
      <g
        role="button"
        tabIndex={0}
        aria-label="Rack"
        aria-pressed={selection?.kind === "rack"}
        className="floor-map-hit"
        onClick={() => onSelect({ kind: "rack" })}
        onKeyDown={(event) => activate(event, () => onSelect({ kind: "rack" }))}
      >
        <rect
          x={roomW + 10}
          y={bayTop + 10}
          width={plan.bay.width - 20}
          height={plan.bay.depth - 20}
          rx={8}
          fill={selection?.kind === "rack" ? "#dbeafe" : "#ffffff"}
          stroke="#94a3b8"
          strokeWidth={2}
        />
        {plan.rack.bays
          .slice()
          .reverse()
          .map((bay, index) => {
            const slotH = (plan.bay.depth - 36) / plan.rack.bays.length
            const y = bayTop + 18 + index * slotH
            return (
              <g key={bay}>
                <rect
                  x={roomW + 22}
                  y={y}
                  width={plan.bay.width - 44}
                  height={slotH - 8}
                  rx={6}
                  fill="#f8fafc"
                  stroke="#cbd5e1"
                />
                <text
                  x={roomW + plan.bay.width / 2}
                  y={y + slotH / 2}
                  textAnchor="middle"
                  fontSize={20}
                  fontWeight={700}
                  fill="var(--color-navy)"
                >
                  {bay}
                </text>
              </g>
            )
          })}
        <text
          x={roomW + plan.bay.width / 2}
          y={bayTop + plan.bay.depth - 8}
          textAnchor="middle"
          fontSize={14}
          fill="#334155"
        >
          Rack
        </text>
      </g>

      {/* Walls, with a gap at the entrance and a dashed opening into the rack bay */}
      <g fill="none" stroke="var(--color-navy)" strokeWidth={10} strokeLinecap="square">
        <path d={`M0 0 H${roomW}`} />
        <path d={`M0 0 V${roomD}`} />
        <path d={`M${roomW} 0 V${bayTop}`} />
        <path d={`M${roomW} ${bayTop} H${totalW} V${roomD}`} />
        <path d={`M0 ${roomD} H${plan.entrance.x}`} />
        <path
          d={`M${plan.entrance.x + plan.entrance.width} ${roomD} H${totalW}`}
        />
      </g>
      <line
        x1={roomW}
        y1={bayTop}
        x2={roomW}
        y2={roomD}
        stroke="var(--color-brand)"
        strokeWidth={3}
        strokeDasharray="10 8"
      />
      <line
        x1={plan.entrance.x}
        y1={roomD}
        x2={plan.entrance.x + plan.entrance.width}
        y2={roomD}
        stroke="var(--color-brand)"
        strokeWidth={3}
        strokeDasharray="10 8"
      />
      <polygon
        points={`${plan.entrance.x + plan.entrance.width / 2},${roomD - 78} ${plan.entrance.x + plan.entrance.width / 2 - 14},${roomD - 48} ${plan.entrance.x + plan.entrance.width / 2 + 14},${roomD - 48}`}
        fill="var(--color-brand)"
      />
      <text
        x={plan.entrance.x + plan.entrance.width / 2}
        y={roomD - 18}
        textAnchor="middle"
        fontSize={18}
        fontWeight={600}
        fill="var(--color-brand)"
      >
        Entrance
      </text>

      {measurements ? (
        <g>
          <Measure
            x1={0}
            y1={-28}
            x2={roomW}
            y2={-28}
            label={`${roomW} cm`}
            labelX={roomW / 2}
            labelY={-36}
          />
          <Measure
            x1={-28}
            y1={0}
            x2={-28}
            y2={roomD}
            label={`${roomD} cm`}
            labelX={-48}
            labelY={roomD / 2}
          />
          <Measure
            x1={roomW}
            y1={bayTop - 18}
            x2={totalW}
            y2={bayTop - 18}
            label={`${plan.bay.width} cm`}
            labelX={roomW + plan.bay.width / 2}
            labelY={bayTop - 26}
          />
          <Measure
            x1={totalW + 24}
            y1={bayTop}
            x2={totalW + 24}
            y2={roomD}
            label={`${plan.bay.depth} cm`}
            labelX={totalW + 46}
            labelY={bayTop + plan.bay.depth / 2}
          />
          <Measure
            x1={0}
            y1={roomD + 28}
            x2={plan.entrance.x}
            y2={roomD + 28}
            label={`${plan.entrance.x} cm`}
            labelX={plan.entrance.x / 2}
            labelY={roomD + 48}
          />
          <Measure
            x1={plan.entrance.x}
            y1={roomD + 28}
            x2={plan.entrance.x + plan.entrance.width}
            y2={roomD + 28}
            label={`${plan.entrance.width} cm`}
            labelX={plan.entrance.x + plan.entrance.width / 2}
            labelY={roomD + 48}
          />
          <Measure
            x1={0}
            y1={roomD + 64}
            x2={totalW}
            y2={roomD + 64}
            label={`${totalW} cm`}
            labelX={totalW / 2}
            labelY={roomD + 84}
          />
        </g>
      ) : null}
    </svg>
  )
}

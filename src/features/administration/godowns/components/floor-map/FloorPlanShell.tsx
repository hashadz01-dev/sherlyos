import type { FloorPlan } from "@/lib/warehouse/floor-plan"

/** Floor, aisle and zone dividers. Every drawing of a godown starts with this layer. */
export function FloorPlanBase({ plan }: { plan: FloorPlan }) {
  const roomW = plan.room.width
  const roomD = plan.room.depth
  const bayTop = roomD - plan.bay.depth
  const totalW = roomW + plan.bay.width
  const aisleY = plan.crate.depth * 2
  const aisleH = roomD - plan.crate.depth * 4
  return (
    <>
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
    </>
  )
}

/** Walls and the entrance. Drawn last so they sit over the crates. */
export function FloorPlanWalls({ plan, entrance = true }: { plan: FloorPlan; entrance?: boolean }) {
  const roomW = plan.room.width
  const roomD = plan.room.depth
  const bayTop = roomD - plan.bay.depth
  const totalW = roomW + plan.bay.width
  return (
    <>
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
      {entrance ? (
        <>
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
        </>
      ) : null}
    </>
  )
}

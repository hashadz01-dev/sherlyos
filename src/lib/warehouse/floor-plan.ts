/**
 * Measured floor plans, in centimetres. x runs left to right, y runs from the
 * back wall (0) to the entrance wall. Presentation only: nothing here changes
 * stock, capacity or permissions.
 */
export type FloorZone = {
  key: string
  x: number
  width: number
  /** "back" means only the two rows behind the aisle exist (entrance in front). */
  rows: "all" | "back"
}

export type FloorPlan = {
  room: { width: number; depth: number }
  /** Rack bay on the right-hand side, flush with the entrance wall. */
  bay: { width: number; depth: number }
  entrance: { x: number; width: number }
  /** Change this one line when the crates are standardised. */
  crate: { width: number; depth: number }
  zones: FloorZone[]
  rack: { zoneCode: string; bays: string[]; levels: number }
}

export const MILK_GODOWN_PLAN: FloorPlan = {
  room: { width: 1700, depth: 535 },
  bay: { width: 200, depth: 330 },
  entrance: { x: 720, width: 190 },
  crate: { width: 110, depth: 110 },
  zones: [
    { key: "A", x: 0, width: 240, rows: "all" },
    { key: "B", x: 240, width: 240, rows: "all" },
    { key: "C", x: 480, width: 240, rows: "all" },
    { key: "D", x: 720, width: 240, rows: "back" },
    { key: "E", x: 960, width: 247, rows: "all" },
    { key: "F", x: 1207, width: 246, rows: "all" },
    { key: "G", x: 1453, width: 247, rows: "all" },
  ],
  rack: { zoneCode: "R", bays: ["A", "B", "C", "D"], levels: 4 },
}

/** Every godown uses the measured milk-godown floor plan. */
export function floorPlanForGodown(code: string | null | undefined) {
  if (!code?.trim()) return undefined
  return MILK_GODOWN_PLAN
}

/** Floor crates in a zone: four behind the aisle, otherwise eight. */
export function floorPlaceCount(zone: FloorZone) {
  return zone.rows === "back" ? 4 : 8
}

/** Shelf codes in bay order, level 1 first, matching the rack front view. */
export function rackShelfCodes(plan: FloorPlan) {
  return plan.rack.bays.flatMap((bay) =>
    Array.from({ length: plan.rack.levels }, (_, index) =>
      shelfCode(plan, bay, index + 1),
    ),
  )
}

export type CratePlace = {
  zoneKey: string
  slot: number
  code: string
  x: number
  y: number
  width: number
  depth: number
}

/**
 * Slots count from the entrance wall towards the back wall, left then right:
 * 01 02 at the entrance wall, 03 04 next, then the aisle, 05 06, and 07 08 at
 * the back wall. Zone D has only the back rows, numbered 01 to 04.
 */
export function cratePlaces(plan: FloorPlan): CratePlace[] {
  const { width, depth } = plan.crate
  const rowY = [
    plan.room.depth - depth,
    plan.room.depth - depth * 2,
    depth,
    0,
  ]
  return plan.zones.flatMap((zone) => {
    const rows = zone.rows === "back" ? rowY.slice(2) : rowY
    const gap = (zone.width - width * 2) / 3
    return rows.flatMap((y, row) =>
      [0, 1].map((column) => {
        const slot = row * 2 + column + 1
        return {
          zoneKey: zone.key,
          slot,
          code: `${zone.key}-${String(slot).padStart(2, "0")}`,
          x: zone.x + gap + column * (width + gap),
          y,
          width,
          depth,
        }
      }),
    )
  })
}

/** Shelf codes such as R-A1. Level 1 is the bottom shelf. */
export function shelfCode(plan: FloorPlan, bay: string, level: number) {
  return `${plan.rack.zoneCode}-${bay}${level}`
}

import { describe, expect, it } from "vitest"
import {
  cratePlaces,
  MILK_GODOWN_PLAN,
  shelfCode,
  type FloorPlan,
} from "@/lib/warehouse/floor-plan"

function withCrate(width: number, depth: number): FloorPlan {
  return { ...MILK_GODOWN_PLAN, crate: { width, depth } }
}

function overlaps(
  a: { x: number; y: number; width: number; depth: number },
  b: { x: number; y: number; width: number; depth: number },
) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.depth &&
    a.y + a.depth > b.y
  )
}

describe("milk godown floor plan", () => {
  it("places 52 crates", () => {
    expect(cratePlaces(MILK_GODOWN_PLAN)).toHaveLength(52)
  })

  it.each([
    [110, 110],
    [100, 120],
    [120, 100],
    [120, 120],
  ])("keeps %s x %s crates inside the room without overlap", (width, depth) => {
    const plan = withCrate(width, depth)
    const places = cratePlaces(plan)
    expect(places).toHaveLength(52)
    for (const place of places) {
      expect(place.width).toBe(width)
      expect(place.depth).toBe(depth)
      expect(place.x).toBeGreaterThanOrEqual(0)
      expect(place.y).toBeGreaterThanOrEqual(0)
      expect(place.x + place.width).toBeLessThanOrEqual(plan.room.width)
      expect(place.y + place.depth).toBeLessThanOrEqual(plan.room.depth)
    }
    for (let i = 0; i < places.length; i += 1) {
      for (let j = i + 1; j < places.length; j += 1) {
        expect(overlaps(places[i], places[j])).toBe(false)
      }
    }
  })

  it("gives zone D exactly four places, all behind the aisle", () => {
    const places = cratePlaces(MILK_GODOWN_PLAN).filter((place) => place.zoneKey === "D")
    expect(places).toHaveLength(4)
    const aisleStart = MILK_GODOWN_PLAN.crate.depth * 2
    for (const place of places) {
      expect(place.y + place.depth).toBeLessThanOrEqual(aisleStart)
    }
    expect(places.map((place) => place.code)).toEqual(["D-01", "D-02", "D-03", "D-04"])
  })

  it("names 16 rack shelves", () => {
    const codes = MILK_GODOWN_PLAN.rack.bays.flatMap((bay) =>
      Array.from({ length: MILK_GODOWN_PLAN.rack.levels }, (_, index) =>
        shelfCode(MILK_GODOWN_PLAN, bay, index + 1),
      ),
    )
    expect(codes).toHaveLength(16)
    expect(codes).toContain("R-A1")
    expect(codes).toContain("R-D4")
  })
})

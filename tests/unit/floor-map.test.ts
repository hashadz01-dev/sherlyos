import { describe, expect, it } from "vitest"
import {
  buildFloorMap,
  floorBoardSlots,
  floorSlotCount,
  matchFloorCrateSlot,
  matchFloorPlaceSlot,
} from "@/lib/warehouse/floor-map"
import { buildCrateBoard } from "@/lib/warehouse/model"
import { MILK_GODOWN_PLAN } from "@/lib/warehouse/floor-plan"
import type { WarehouseSnapshot } from "@/lib/warehouse/model"

function snapshot(partial: Partial<WarehouseSnapshot> = {}): WarehouseSnapshot {
  return {
    godowns: [{ id: "g1", code: "gd_1", name: "Godown-1", is_active: true }],
    zones: [],
    crates: [],
    balances: [],
    lots: [],
    reservations: [],
    holds: [],
    reservationsVisible: true,
    holdsVisible: true,
    ...partial,
  }
}

describe("floor map join", () => {
  it("keeps plan cases plus off-plan cases equal to the godown total", () => {
    const ready = snapshot({
      zones: [
        {
          id: "za",
          branch_id: "g1",
          code: "A",
          name: "Zone A",
          location_role: "storage",
          is_active: true,
        },
        {
          id: "zq",
          branch_id: "g1",
          code: "QRN",
          name: "Quarantine",
          location_role: "quarantine",
          is_active: true,
        },
      ],
      crates: [
        {
          id: "ca",
          zone_id: "za",
          code: "A-01",
          name: "A-01",
          location_role: "storage",
          is_active: true,
          capacity_cases: 50,
        },
        {
          id: "cq",
          zone_id: "zq",
          code: "QRN-01",
          name: "QRN-01",
          location_role: "quarantine",
          is_active: true,
          capacity_cases: 50,
        },
      ],
      balances: [
        {
          godown_id: "g1",
          godown_code: "gd_1",
          godown_name: "Godown-1",
          zone_id: "za",
          zone_code: "A",
          zone_name: "Zone A",
          crate_id: "ca",
          crate_code: "A-01",
          crate_name: "A-01",
          product_id: "p1",
          product_sku: "AAA",
          product_name: "Alpha",
          quantity: 12,
        },
        {
          godown_id: "g1",
          godown_code: "gd_1",
          godown_name: "Godown-1",
          zone_id: "zq",
          zone_code: "QRN",
          zone_name: "Quarantine",
          crate_id: "cq",
          crate_code: "QRN-01",
          crate_name: "QRN-01",
          product_id: "pq",
          product_sku: "QQQ",
          product_name: "Held",
          quantity: 4,
        },
      ],
    })
    const map = buildFloorMap(ready, "g1", MILK_GODOWN_PLAN)
    expect(map.planCases + map.offPlanCases).toBe(map.godownCases)
    expect(map.godownCases).toBe(16)
    expect(map.offPlanZones.some((row) => row.zone.code === "QRN")).toBe(true)
  })

  it("marks a quarantine zone F at position F, and a storage zone F as storage", () => {
    const quarantine = buildFloorMap(
      snapshot({
        zones: [
          {
            id: "zf",
            branch_id: "g1",
            code: "ZONE F",
            name: "Zone F",
            location_role: "quarantine",
            is_active: true,
          },
        ],
      }),
      "g1",
      MILK_GODOWN_PLAN,
    )
    const storage = buildFloorMap(
      snapshot({
        zones: [
          {
            id: "zf",
            branch_id: "g1",
            code: "F",
            name: "Zone F",
            location_role: "storage",
            is_active: true,
          },
        ],
      }),
      "g1",
      MILK_GODOWN_PLAN,
    )
    const quarantineF = quarantine.zones.find((zone) => zone.key === "F")
    const storageF = storage.zones.find((zone) => zone.key === "F")
    expect(quarantineF?.zone?.id).toBe("zf")
    expect(quarantineF?.quarantine).toBe(true)
    expect(storageF?.zone?.id).toBe("zf")
    expect(storageF?.quarantine).toBe(false)
  })

  it("treats a missing crate as not set up, and keeps stock over capacity", () => {
    const map = buildFloorMap(
      snapshot({
        zones: [
          {
            id: "za",
            branch_id: "g1",
            code: "A",
            name: "Zone A",
            location_role: "storage",
            is_active: true,
          },
        ],
        crates: [
          {
            id: "ca",
            zone_id: "za",
            code: "A-01",
            name: "A-01",
            location_role: "storage",
            is_active: true,
            capacity_cases: 50,
          },
        ],
        balances: [
          {
            godown_id: "g1",
            godown_code: "gd_1",
            godown_name: "Godown-1",
            zone_id: "za",
            zone_code: "A",
            zone_name: "Zone A",
            crate_id: "ca",
            crate_code: "A-01",
            crate_name: "A-01",
            product_id: "p1",
            product_sku: "AAA",
            product_name: "Alpha",
            quantity: 53,
          },
        ],
      }),
      "g1",
      MILK_GODOWN_PLAN,
    )
    const missing = map.zones
      .find((zone) => zone.key === "A")
      ?.places.find((place) => place.code === "A-02")
    const over = map.zones
      .find((zone) => zone.key === "A")
      ?.places.find((place) => place.code === "A-01")
    expect(missing?.setUp).toBe(false)
    expect(missing?.crate).toBeNull()
    expect(missing?.metrics).toBeNull()
    expect(over?.metrics?.onHand).toBe(53)
    expect(over?.metrics?.overCapacity).toBe(3)
  })

  it("keeps Zone B on eight floor positions and Zone D on four", () => {
    expect(floorSlotCount(MILK_GODOWN_PLAN, "B")).toBe(8)
    expect(floorSlotCount(MILK_GODOWN_PLAN, "D")).toBe(4)
    expect(floorSlotCount(MILK_GODOWN_PLAN, "G")).toBe(8)
    expect(floorSlotCount(MILK_GODOWN_PLAN, "R")).toBe(16)
    expect(floorBoardSlots(MILK_GODOWN_PLAN, "G")?.codes.at(-1)).toBe("G-08")
    expect(matchFloorPlaceSlot("R-A1", floorBoardSlots(MILK_GODOWN_PLAN, "R")?.codes ?? [])).toBe(1)
    expect(matchFloorCrateSlot("B", "B-05", 8)).toBe(5)
    expect(matchFloorCrateSlot("D", "D-05", 4)).toBeNull()
    const ready = snapshot({
      zones: [
        {
          id: "zb",
          branch_id: "g1",
          code: "B",
          name: "Zone B",
          location_role: "storage",
          is_active: true,
        },
      ],
      crates: [
        {
          id: "cb1",
          zone_id: "zb",
          code: "B-01",
          name: "B-01",
          location_role: "storage",
          is_active: true,
          capacity_cases: 50,
        },
      ],
    })
    const board = buildCrateBoard(ready, "zb", { zoneKey: "B", slotCount: 8 })
    expect(board.positions).toHaveLength(8)
    expect(board.positions[0]?.crate?.code).toBe("B-01")
    expect(board.positions[4]?.crate).toBeNull()
    expect(board.positions[7]?.slot).toBe(8)
  })
})

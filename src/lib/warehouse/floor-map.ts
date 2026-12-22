import type { StockBalance, StockLotBalance } from "@/lib/inventory/api"
import {
  crateCapacityCases,
  configuredCapacityFromCrates,
  isQuarantineRole,
} from "@/lib/warehouse/capacity"
import {
  cratePlaces,
  floorPlaceCount,
  rackShelfCodes,
  shelfCode,
  type CratePlace,
  type FloorPlan,
} from "@/lib/warehouse/floor-plan"
import {
  metricsForCrates,
  type LocationMetrics,
  type WarehouseSnapshot,
} from "@/lib/warehouse/model"
import type { WarehouseCrate, WarehouseZone } from "@/lib/warehouse/api"

export type FloorProductLine = {
  productId: string
  sku: string
  name: string
  quantity: number
  lotCode: string | null
  expiryDate: string | null
}

export type FloorCratePlace = CratePlace & {
  crate: WarehouseCrate | null
  metrics: LocationMetrics | null
  products: FloorProductLine[]
  quarantine: boolean
  setUp: boolean
}

export type FloorZoneView = {
  key: string
  zone: WarehouseZone | null
  metrics: LocationMetrics | null
  placesSetUp: number
  placeCount: number
  places: FloorCratePlace[]
  quarantine: boolean
  products: FloorProductLine[]
}

export type FloorShelfView = {
  code: string
  bay: string
  level: number
  crate: WarehouseCrate | null
  metrics: LocationMetrics | null
  products: FloorProductLine[]
  quarantine: boolean
  setUp: boolean
}

export type OffPlanCrate = {
  crate: WarehouseCrate
  zone: WarehouseZone
  cases: number
}

export type OffPlanZone = {
  zone: WarehouseZone
  cases: number
  crates: OffPlanCrate[]
}

export type FloorMapModel = {
  zones: FloorZoneView[]
  shelves: FloorShelfView[]
  rackZone: WarehouseZone | null
  offPlanZones: OffPlanZone[]
  offPlanCrates: OffPlanCrate[]
  offPlanCases: number
  planCases: number
  godownCases: number
  placesSetUp: number
  placeCount: number
  emptyCrates: number
}

function compactCode(code: string) {
  return code.trim().toUpperCase().replace(/[\s_-]+/g, "")
}

/** Match A or ZONE A. Role is not part of the floor-plan match. */
export function matchesPlanZone(code: string, key: string) {
  const compact = compactCode(code)
  const want = compactCode(key)
  return compact === want || compact === `ZONE${want}`
}

/** Floor-plan places for a zone code. Zone D has four; floor zones otherwise have eight. The rack has one slot per shelf. */
export function floorSlotCount(plan: FloorPlan, zoneCode: string) {
  if (matchesPlanZone(zoneCode, plan.rack.zoneCode)) {
    return plan.rack.bays.length * plan.rack.levels
  }
  const zone = plan.zones.find((row) => matchesPlanZone(zoneCode, row.key))
  if (!zone) return null
  return floorPlaceCount(zone)
}

export type FloorBoardSlots = {
  zoneKey: string
  slotCount: number
  /** Place codes in slot order, the same codes the floor map draws. */
  codes: string[]
}

/** Slot list for a zone page so it follows the same places as the floor map. */
export function floorBoardSlots(plan: FloorPlan, zoneCode: string): FloorBoardSlots | null {
  const slotCount = floorSlotCount(plan, zoneCode)
  if (!slotCount) return null
  if (matchesPlanZone(zoneCode, plan.rack.zoneCode)) {
    return {
      zoneKey: plan.rack.zoneCode,
      slotCount,
      codes: rackShelfCodes(plan),
    }
  }
  const zone = plan.zones.find((row) => matchesPlanZone(zoneCode, row.key))
  if (!zone) return null
  return {
    zoneKey: zone.key,
    slotCount,
    codes: Array.from({ length: slotCount }, (_, index) =>
      `${zone.key}-${String(index + 1).padStart(2, "0")}`,
    ),
  }
}

/** A-05 style slot inside a floor-plan zone, up to that zone's place count. */
export function matchFloorCrateSlot(
  zoneKey: string,
  crateCode: string,
  slotCount: number,
) {
  const compact = compactCode(crateCode)
  const prefix = compactCode(zoneKey)
  const match = compact.match(new RegExp(`^(?:ZONE)?${prefix}0*(\\d+)$`))
  const slot = Number(match?.[1])
  if (!Number.isInteger(slot) || slot < 1 || slot > slotCount) return null
  return slot
}

/** Exact place-code match, including rack shelves such as R-A1. */
export function matchFloorPlaceSlot(crateCode: string, codes: string[]) {
  const index = codes.findIndex((code) => matchesCrateCode(crateCode, code))
  return index >= 0 ? index + 1 : null
}

function matchesCrateCode(code: string, expected: string) {
  return compactCode(code) === compactCode(expected)
}

/** Planned floor keys for a godown: A–G plus the rack on the milk-godown plan. */
export function floorPlanZoneKeys(plan: FloorPlan) {
  return [...plan.zones.map((zone) => zone.key), plan.rack.zoneCode]
}

export type PlannedLayoutZone = {
  key: string
  title: string
  classification: "Normal storage" | "Quarantine"
  rack: boolean
}

/** Resolve a planned route key against the floor plan, then the older A–F layout. */
export function resolvePlannedZone(
  zoneKey: string,
  plan: FloorPlan | undefined,
  fallback: { key: string; title: string; classification: "Normal storage" | "Quarantine" }[],
): PlannedLayoutZone | null {
  const key = zoneKey.trim().toUpperCase()
  if (plan) {
    if (matchesPlanZone(key, plan.rack.zoneCode)) {
      return {
        key: plan.rack.zoneCode,
        title: "Rack",
        classification: "Normal storage",
        rack: true,
      }
    }
    const zone = plan.zones.find((row) => row.key === key)
    if (zone) {
      return {
        key: zone.key,
        title: `Zone ${zone.key}`,
        classification: zone.key === "F" ? "Quarantine" : "Normal storage",
        rack: false,
      }
    }
  }
  const target = fallback.find((row) => row.key === key)
  if (!target) return null
  return { ...target, rack: false }
}

function quarantineOf(zone: WarehouseZone | null, crate: WarehouseCrate | null) {
  return isQuarantineRole(crate?.location_role) || isQuarantineRole(zone?.location_role)
}

function productLines(
  snapshot: WarehouseSnapshot,
  crateId: string,
): FloorProductLine[] {
  const lots = snapshot.lots.filter((lot) => lot.crate_id === crateId && lot.quantity > 0)
  if (lots.length > 0) {
    return lots.map((lot: StockLotBalance) => ({
      productId: lot.product_id,
      sku: lot.product_sku,
      name: lot.product_name,
      quantity: lot.quantity,
      lotCode: lot.manufacturer_lot_code,
      expiryDate: lot.expiry_date,
    }))
  }
  return snapshot.balances
    .filter((line: StockBalance) => line.crate_id === crateId && line.quantity > 0)
    .map((line) => ({
      productId: line.product_id,
      sku: line.product_sku,
      name: line.product_name,
      quantity: line.quantity,
      lotCode: null,
      expiryDate: null,
    }))
}

function crateMetrics(
  snapshot: WarehouseSnapshot,
  crate: WarehouseCrate,
  zonesById: Map<string, WarehouseZone>,
) {
  return metricsForCrates(snapshot, [crate], zonesById, crateCapacityCases(crate))
}

/**
 * Join a measured plan to the warehouse snapshot.
 * Stock totals come from metricsForCrates so the map does not invent a second count.
 */
export function buildFloorMap(
  snapshot: WarehouseSnapshot,
  godownId: string,
  plan: FloorPlan,
): FloorMapModel {
  const zonesById = new Map(snapshot.zones.map((zone) => [zone.id, zone]))
  const godownZones = snapshot.zones.filter((zone) => zone.branch_id === godownId)
  const godownZoneIds = new Set(godownZones.map((zone) => zone.id))
  const godownCrates = snapshot.crates.filter((crate) => godownZoneIds.has(crate.zone_id))
  const places = cratePlaces(plan)
  const usedCrates = new Set<string>()
  const usedZones = new Set<string>()

  const zones: FloorZoneView[] = plan.zones.map((planZone) => {
    const zone =
      godownZones.find((row) => matchesPlanZone(row.code, planZone.key)) ?? null
    if (zone) usedZones.add(zone.id)
    const zoneCrates = zone
      ? godownCrates.filter((crate) => crate.zone_id === zone.id)
      : []
    const zonePlaces = places
      .filter((place) => place.zoneKey === planZone.key)
      .map((place) => {
        const crate =
          zoneCrates.find((row) => matchesCrateCode(row.code, place.code)) ?? null
        if (crate) usedCrates.add(crate.id)
        return {
          ...place,
          crate,
          metrics: crate ? crateMetrics(snapshot, crate, zonesById) : null,
          products: crate ? productLines(snapshot, crate.id) : [],
          quarantine: quarantineOf(zone, crate),
          setUp: crate !== null,
        }
      })
    const matched = zonePlaces.flatMap((place) => (place.crate ? [place.crate] : []))
    return {
      key: planZone.key,
      zone,
      metrics: zone
        ? metricsForCrates(
            snapshot,
            matched,
            zonesById,
            configuredCapacityFromCrates(matched),
          )
        : null,
      placesSetUp: matched.length,
      placeCount: zonePlaces.length,
      places: zonePlaces,
      quarantine: quarantineOf(zone, null),
      products: matched.flatMap((crate) => productLines(snapshot, crate.id)),
    }
  })

  const rackZone =
    godownZones.find((row) => matchesPlanZone(row.code, plan.rack.zoneCode)) ?? null
  if (rackZone) usedZones.add(rackZone.id)
  const rackCrates = rackZone
    ? godownCrates.filter((crate) => crate.zone_id === rackZone.id)
    : []

  const shelves: FloorShelfView[] = plan.rack.bays.flatMap((bay) =>
    Array.from({ length: plan.rack.levels }, (_, index) => {
      const level = index + 1
      const code = shelfCode(plan, bay, level)
      const crate = rackCrates.find((row) => matchesCrateCode(row.code, code)) ?? null
      if (crate) usedCrates.add(crate.id)
      return {
        code,
        bay,
        level,
        crate,
        metrics: crate ? crateMetrics(snapshot, crate, zonesById) : null,
        products: crate ? productLines(snapshot, crate.id) : [],
        quarantine: quarantineOf(rackZone, crate),
        setUp: crate !== null,
      }
    }),
  )

  const offPlanZones: OffPlanZone[] = godownZones
    .filter((zone) => !usedZones.has(zone.id))
    .map((zone) => {
      const crates = godownCrates
        .filter((crate) => crate.zone_id === zone.id)
        .map((crate) => {
          usedCrates.add(crate.id)
          return {
            crate,
            zone,
            cases: crateMetrics(snapshot, crate, zonesById).onHand,
          }
        })
      return {
        zone,
        cases: crates.reduce((sum, row) => sum + row.cases, 0),
        crates,
      }
    })
    // Retired empty leftovers stay in the database; stock on them still lists here.
    .filter((row) => row.zone.is_active || row.cases > 0)

  const offPlanCrates: OffPlanCrate[] = godownCrates
    .filter((crate) => !usedCrates.has(crate.id))
    .flatMap((crate) => {
      const zone = zonesById.get(crate.zone_id)
      if (!zone) return []
      return [
        {
          crate,
          zone,
          cases: crateMetrics(snapshot, crate, zonesById).onHand,
        },
      ]
    })

  const planCrates = [
    ...zones.flatMap((zone) => zone.places.flatMap((place) => (place.crate ? [place.crate] : []))),
    ...shelves.flatMap((shelf) => (shelf.crate ? [shelf.crate] : [])),
  ]
  const planCases = metricsForCrates(snapshot, planCrates, zonesById, 0).onHand
  const offPlanCases =
    offPlanZones.reduce((sum, zone) => sum + zone.cases, 0) +
    offPlanCrates.reduce((sum, row) => sum + row.cases, 0)
  const godownCases = metricsForCrates(snapshot, godownCrates, zonesById, 0).onHand
  const floorPlaces = zones.flatMap((zone) => zone.places)

  return {
    zones,
    shelves,
    rackZone,
    offPlanZones,
    offPlanCrates,
    offPlanCases,
    planCases,
    godownCases,
    placesSetUp: floorPlaces.filter((place) => place.setUp).length,
    placeCount: floorPlaces.length,
    emptyCrates: floorPlaces.filter(
      (place) => place.setUp && (place.metrics?.onHand ?? 0) === 0,
    ).length,
  }
}

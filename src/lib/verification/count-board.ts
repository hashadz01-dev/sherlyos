import type { VerificationDetail, VerificationLine } from "@/lib/verification/api"
import { sameIdSet, type VerificationStatus } from "@/lib/verification/rules"
import { matchFloorPlaceSlot, matchesPlanZone } from "@/lib/warehouse/floor-map"
import { cratePlaces, rackShelfCodes, type FloorPlan } from "@/lib/warehouse/floor-plan"

/** What a product line still needs before the count can be finished. */
export type LineStep = "count" | "recount" | "reason" | "review" | "done"

export type CrateState = "empty" | "count" | "recount" | "reason" | "review" | "matched" | "different"

export type CountCrate = {
  id: string
  code: string
  /** Place on the floor plan, or null when the crate is not drawn. */
  place: string | null
  zoneKey: string
  lines: VerificationLine[]
  state: CrateState
  systemCases: number
  /** Physical minus system cases, added up over the counted lines. */
  variance: number
}

export type CountZone = {
  key: string
  /** Floor zones are A to G. The rack and any zone that is not drawn are handled apart. */
  kind: "floor" | "rack" | "off-plan"
  crates: CountCrate[]
  withStock: number
  finished: number
}

export type CountBoard = {
  zones: CountZone[]
  /** Counting order: zone by zone, then the rack, then places that are not drawn. */
  crates: CountCrate[]
  withStock: number
  finished: number
  todo: { count: number; recount: number; reason: number; review: number }
}

export function physicalCases(line: VerificationLine) {
  return line.recount_cases ?? line.counted_cases
}

/** The server figure includes stock that moved after the snapshot, so it wins when present. */
export function lineVariance(line: VerificationLine) {
  const physical = physicalCases(line)
  if (physical === null) return null
  return line.final_variance_cases ?? physical - line.expected_cases
}

export function movementsPending(line: VerificationLine) {
  const variance = lineVariance(line)
  return (
    (line.movement_ids.length > 0 || (variance !== null && variance !== 0)) &&
    !sameIdSet(line.acknowledged_ledger_ids, line.movement_ids)
  )
}

export function lineStep(line: VerificationLine, status: VerificationStatus): LineStep {
  if (status === "closed") return "done"
  if (line.counted_cases === null) return "count"
  if (line.recount_requested) return "recount"
  if (status === "counting" || status === "recount") {
    if (line.counted_cases !== line.expected_cases && line.recount_cases === null) return "recount"
    if (physicalCases(line) !== line.expected_cases && !line.variance_reason_code) return "reason"
    return "done"
  }
  const variance = lineVariance(line)
  if (movementsPending(line) || (variance !== 0 && !line.reviewed_at)) return "review"
  return "done"
}

const stepOrder = ["count", "recount", "reason", "review"] as const

function crateState(lines: VerificationLine[], status: VerificationStatus): CrateState {
  if (lines.length === 0) return "empty"
  const steps = lines.map((line) => lineStep(line, status))
  const pending = stepOrder.find((step) => steps.includes(step))
  if (pending) return pending
  return lines.some((line) => lineVariance(line) !== 0) ? "different" : "matched"
}

export function isPending(state: CrateState) {
  return state === "count" || state === "recount" || state === "reason" || state === "review"
}

export type PlanSlot = { zoneKey: string; kind: CountZone["kind"]; place: string | null }

/** Where a crate sits on the drawing. Crates without a place keep their own zone code. */
export function planSlot(plan: FloorPlan, zoneCode: string, crateCode: string): PlanSlot {
  const zone = plan.zones.find((row) => matchesPlanZone(zoneCode, row.key))
  if (zone) {
    const codes = cratePlaces(plan)
      .filter((place) => place.zoneKey === zone.key)
      .map((place) => place.code)
    const slot = matchFloorPlaceSlot(crateCode, codes)
    return { zoneKey: zone.key, kind: "floor", place: slot ? codes[slot - 1] : null }
  }
  if (matchesPlanZone(zoneCode, plan.rack.zoneCode)) {
    const codes = rackShelfCodes(plan)
    const slot = matchFloorPlaceSlot(crateCode, codes)
    return { zoneKey: plan.rack.zoneCode, kind: "rack", place: slot ? codes[slot - 1] : null }
  }
  return { zoneKey: zoneCode, kind: "off-plan", place: null }
}

const kindOrder: Record<CountZone["kind"], number> = { floor: 0, rack: 1, "off-plan": 2 }

export function buildCountBoard(
  detail: Pick<VerificationDetail, "scopes" | "lines"> & {
    verification: Pick<VerificationDetail["verification"], "status">
  },
  plan: FloorPlan,
): CountBoard {
  const status = detail.verification.status
  const zones = new Map<string, CountZone>()
  for (const scope of detail.scopes) {
    const slot = planSlot(plan, scope.zone_code, scope.crate_code)
    const lines = detail.lines.filter((line) => line.crate_id === scope.crate_id)
    const crate: CountCrate = {
      id: scope.crate_id,
      code: slot.place ?? scope.crate_code,
      place: slot.place,
      zoneKey: slot.zoneKey,
      lines,
      state: crateState(lines, status),
      systemCases: lines.reduce((sum, line) => sum + line.expected_cases, 0),
      variance: lines.reduce((sum, line) => sum + (lineVariance(line) ?? 0), 0),
    }
    const zone = zones.get(slot.zoneKey) ?? {
      key: slot.zoneKey,
      kind: slot.kind,
      crates: [],
      withStock: 0,
      finished: 0,
    }
    zone.crates.push(crate)
    if (crate.state !== "empty") zone.withStock += 1
    if (crate.state === "matched" || crate.state === "different") zone.finished += 1
    zones.set(slot.zoneKey, zone)
  }
  const ordered = [...zones.values()].sort(
    (left, right) =>
      kindOrder[left.kind] - kindOrder[right.kind] || left.key.localeCompare(right.key),
  )
  for (const zone of ordered) {
    zone.crates.sort((left, right) =>
      left.code.localeCompare(right.code, undefined, { numeric: true }),
    )
  }
  const todo = { count: 0, recount: 0, reason: 0, review: 0 }
  for (const line of detail.lines) {
    const step = lineStep(line, status)
    if (step !== "done") todo[step] += 1
  }
  return {
    zones: ordered,
    crates: ordered.flatMap((zone) => zone.crates),
    withStock: ordered.reduce((sum, zone) => sum + zone.withStock, 0),
    finished: ordered.reduce((sum, zone) => sum + zone.finished, 0),
    todo,
  }
}

/** Next crate that still needs work, starting after the current one and wrapping round. */
export function nextPendingCrate(
  board: CountBoard,
  afterCrateId: string | null,
  state?: CrateState,
) {
  const start = board.crates.findIndex((crate) => crate.id === afterCrateId) + 1
  const walk = [...board.crates.slice(start), ...board.crates.slice(0, start)]
  return (
    walk.find((crate) => (state ? crate.state === state : isPending(crate.state))) ?? null
  )
}

export function caseText(cases: number) {
  return `${cases.toLocaleString("en-IN")} ${cases === 1 ? "case" : "cases"}`
}

export type ClosureFinding = {
  lineId: string
  crateCode: string
  productName: string
  sku: string
  expectedCases: number
  countedCases: number
  variance: number
  /** Added during the count because the snapshot did not list this product in the crate. */
  found: boolean
}

/**
 * Differences and found products that stay on the closed count.
 * A listed product is included only when the physical figure differs.
 * A found product is included even when its count is zero, because the snapshot had none of it.
 */
export function closureFindings(lines: VerificationLine[]): ClosureFinding[] {
  return lines.flatMap((line) => {
    const counted = physicalCases(line)
    if (counted === null) return []
    const variance = lineVariance(line) ?? counted - line.expected_cases
    const found = line.expected_cases === 0
    if (!found && variance === 0) return []
    return [
      {
        lineId: line.id,
        crateCode: line.crate_code,
        productName: line.product_name,
        sku: line.sku,
        expectedCases: line.expected_cases,
        countedCases: counted,
        variance,
        found,
      },
    ]
  })
}

export function varianceLabel(variance: number) {
  if (variance === 0) return "Matched"
  return variance < 0 ? `${Math.abs(variance)} short` : `${variance} extra`
}

export function verificationStatusLabel(status: VerificationStatus) {
  if (status === "draft" || status === "counting") return "Counting"
  if (status === "recount") return "Recount needed"
  if (status === "closed") return "Closed"
  return "Waiting for review"
}

/** "2026-12-29" reads as "29 Dec 2026". The value is a calendar day, so no time zone applies. */
export function formatBusinessDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(date)
    .replace("Sept", "Sep")
}

const blockerText: Record<string, string> = {
  "movement must be reconciled": "Some differences or stock movements still need a review.",
  "inactive object must be reviewed":
    "A crate, zone or product was switched off and needs a review.",
}

const coveredBlockers = new Set([
  "count is missing",
  "recount is required",
  "recount is not finished",
  "photo evidence is required",
])

/** Server blockers in plain words. Counts, recounts and the photo have their own rows. */
export function otherBlockers(blockers: string[]) {
  return blockers
    .filter((blocker) => !coveredBlockers.has(blocker))
    .map((blocker) => blockerText[blocker] ?? blocker)
}

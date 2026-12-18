/**
 * Office Manager packing snapshot for a verified order waiting on a delivery note.
 * Create stays fail-closed until every line is FEFO/FIFO eligible.
 */
import { parseAvailabilitySnapshot, type AvailabilityLine } from "@/lib/orders/availability"

export type PlanLotFact = {
  manufacturer_lot_code: string | null
  expiry_date: string | null
  status: string
  cases: number
  expired: boolean
}

export type PlanAvailabilityLine = AvailabilityLine & {
  sku: string
  name: string
  lots: PlanLotFact[]
}

export type PlanOrderAvailability = {
  order_id: string
  order_number: string
  can_pack: boolean
  blocker_message: string | null
  picking_operational: boolean
  lines: PlanAvailabilityLine[]
}

function asLot(raw: Record<string, unknown>): PlanLotFact {
  return {
    manufacturer_lot_code:
      raw.manufacturer_lot_code == null ? null : String(raw.manufacturer_lot_code),
    expiry_date: raw.expiry_date == null ? null : String(raw.expiry_date),
    status: String(raw.status ?? ""),
    cases: Number(raw.cases ?? 0),
    expired: raw.expired === true,
  }
}

/** Accept the plan packing RPC payload and keep SKU labels for the modal. */
export function parsePlanOrderAvailability(raw: unknown): PlanOrderAvailability {
  const snapshot = parseAvailabilitySnapshot(raw)
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const linesRaw = Array.isArray(record.lines) ? record.lines : []
  const lines = snapshot.lines.map((line, index) => {
    const extra = (linesRaw[index] ?? {}) as Record<string, unknown>
    const lotsRaw = Array.isArray(extra.lots) ? extra.lots : []
    return {
      ...line,
      sku: String(extra.sku ?? line.product_id),
      name: String(extra.name ?? ""),
      lots: lotsRaw.map((item) => asLot((item ?? {}) as Record<string, unknown>)),
    }
  })
  const blocker =
    typeof record.blocker_message === "string" && record.blocker_message.trim()
      ? record.blocker_message.trim()
      : null
  return {
    order_id: String(record.order_id ?? ""),
    order_number: String(record.order_number ?? ""),
    can_pack: record.can_pack === true,
    blocker_message: blocker,
    picking_operational: snapshot.picking_operational,
    lines,
  }
}

/** One operator sentence per blocked line, including expired lot codes. */
export function describePlanPackLine(line: PlanAvailabilityLine) {
  const expiredLots = line.lots
    .filter((lot) => lot.expired)
    .map((lot) => {
      const code = lot.manufacturer_lot_code ?? "lot"
      return `Lot ${code} expired ${lot.expiry_date ?? "unknown"} (${lot.cases} cases)`
    })
  const lotText = expiredLots.length > 0 ? ` ${expiredLots.join("; ")}.` : ""
  return `${line.sku}: requested ${line.requested_cases}, on hand ${line.on_hand_cases}, eligible ${line.eligible_cases}.${lotText}`
}

export function planOrderPackSummary(snapshot: PlanOrderAvailability) {
  if (snapshot.can_pack) return null
  if (snapshot.blocker_message) return snapshot.blocker_message
  const blocked = snapshot.lines.filter(
    (line) => line.shortfall_cases > 0 || line.eligible_cases < line.requested_cases,
  )
  if (blocked.length === 0) {
    return `${snapshot.order_number || "Order"} cannot be packed from packing-eligible stock.`
  }
  return `${snapshot.order_number || "Order"} cannot be packed. ${blocked
    .map((line) => describePlanPackLine(line))
    .join(" ")}`
}

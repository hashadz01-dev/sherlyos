import type { StatusTone } from "@/components/shared/StatusBadge"
import type { DamageScenario, DamageStatus } from "@/lib/damage/rules"

export const damageScenarioLabels: Record<DamageScenario, string> = {
  refill_supply: "Refill supply",
  unloading: "Unloading",
  storage: "Storage",
  loading: "Loading",
  transit: "Transit",
  shop_return: "Shop return",
}

/**
 * Client Excel three-tab names. Internal scenario codes stay unchanged.
 * Loading and shop-return are extra operational scenarios, not extra DB statuses.
 */
export const clientDamageCategoryLabels = {
  receiving: "Receiving / Stock-In Damage",
  warehouse: "Warehouse Damage",
  loading: "Loading Damage",
  transit: "Transit Damage",
} as const

export type ClientDamageCategory = keyof typeof clientDamageCategoryLabels

/** Client classifications stored in free-text damage_reason (1–80). */
export const clientDamageClassifications = [
  "Leakage",
  "Box / Packaging Damage",
  "Crushed",
  "Torn Packaging",
  "Moisture Damage",
  "Handling Damage",
  "Product Breakage",
  "Contamination",
  "Transit Damage",
  "Other",
] as const

/**
 * Map internal scenario → client category. Does not collapse the six
 * operational codes; UAT still records refill vs unloading separately.
 */
export function clientDamageCategory(scenario: string): ClientDamageCategory | null {
  if (scenario === "refill_supply" || scenario === "unloading") return "receiving"
  if (scenario === "storage" || scenario === "shop_return") return "warehouse"
  if (scenario === "loading") return "loading"
  if (scenario === "transit") return "transit"
  return null
}

export function formatClientDamageCategory(scenario: string) {
  const category = clientDamageCategory(scenario)
  return category ? clientDamageCategoryLabels[category] : "—"
}

/**
 * Client Open / Verified only. Closed is a ledger event, not a header status.
 * cancelled and rejected stay internal so they are not mistaken for Closed.
 */
export function clientWorkflowStatus(status: string) {
  if (status === "draft" || status === "submitted" || status === "returned") {
    return "Open"
  }
  if (status === "verified") return "Verified"
  return null
}

export const damageScenarioDescriptions: Record<DamageScenario, string> = {
  refill_supply:
    "DMG-01. Damaged cases recorded on a posted supplier or refill receipt. Accepted stock is not reduced.",
  unloading:
    "DMG-02. Unloading damage against a posted receiving document. Uses remaining receipt damaged cases.",
  storage:
    "DMG-03. Damage found in an authorized godown crate. Submission isolates on-hand stock when isolation is ready.",
  loading:
    "DMG-04. Damage against an eligible packing allocation before dispatch is consumed. Converts the reservation when isolation is ready.",
  transit:
    "DMG-05. Damage on an assigned consumed dispatch. Delivery Persons may report only their assigned runs.",
  shop_return:
    "DMG-06. Shop, expired, or returned-goods damage. No godown choice on create — after submit the Store Keeper confirms physical custody.",
}

export const damageStatusLabels: Record<DamageStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  returned: "Returned",
  verified: "Verified",
  cancelled: "Cancelled",
  rejected: "Rejected",
}

export const damageStatusTone: Record<DamageStatus, StatusTone> = {
  draft: "neutral",
  submitted: "info",
  returned: "warning",
  verified: "success",
  cancelled: "danger",
  rejected: "danger",
}

export const damageHoldKindLabels: Record<string, string> = {
  on_hand_deduction: "On-hand hold",
  reservation_conversion: "Reservation converted",
  quarantine_intake: "Shop-return quarantine intake",
}

export const damageHoldStatusLabels: Record<string, string> = {
  active: "Held",
  released: "Released",
  transferred: "Quarantined",
  written_off: "Written off",
  returned_supplier: "Returned to supplier",
}

/** Isolation classes from list_damage_quarantine_inventory. Not DB statuses. */
export const damageIsolationClassLabels: Record<string, string> = {
  logical_hold: "Held — logical on-hand isolation",
  reservation_converted:
    "Reservation converted — previously allocated loading stock",
  shop_return_intake: "Shop-return quarantine intake",
  transferred_quarantine:
    "Quarantined — physically transferred verified damage",
  written_off: "Written off — authorized ledger posting",
  returned_supplier: "Returned to supplier",
  released: "Released",
}

export function formatHoldKind(kind: string) {
  return damageHoldKindLabels[kind] ?? kind
}

export function formatHoldStatus(status: string) {
  return damageHoldStatusLabels[status] ?? status
}

export function formatIsolationClass(value: string) {
  return damageIsolationClassLabels[value] ?? value
}

export function formatDamageScenario(scenario: string) {
  return damageScenarioLabels[scenario as DamageScenario] ?? scenario
}

/**
 * Report notes already describe the incident. Each scenario still stores a
 * short line reason because create/update require damage_reason (1–80).
 */
export function impliedDamageReason(scenario: string) {
  if (scenario === "refill_supply") return "Refill supply damage"
  if (scenario === "unloading") return "Unloading damage"
  if (scenario === "storage") return "Storage damage"
  if (scenario === "loading") return "Loading damage"
  if (scenario === "transit") return "Transit damage"
  if (scenario === "shop_return") return "Shop return damage"
  return ""
}

export function formatDamageStatus(status: string) {
  return damageStatusLabels[status as DamageStatus] ?? status
}

export { formatCases, formatCasesAndPieces } from "@/lib/masters/pack-quantity"

export function formatTimestamp(value: string | null | undefined) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "—"
  return value.slice(0, 10)
}

/** Persisted damage_report_events.action labels. Unknown actions stay literal. */
export const damageEventActionLabels: Record<string, string> = {
  create: "Report created",
  created: "Report created",
  submit: "Report submitted",
  submitted: "Report submitted",
  returned: "Returned for correction",
  rejected: "Report rejected",
  cancelled: "Report cancelled",
  custody_confirmed: "Custody confirmed",
  isolate: "Stock isolated",
  isolated: "Stock isolated",
  stock_isolated: "Stock isolated",
  verified: "Verified",
  verify: "Verified",
  ordinary_writeoff: "Ordinary write-off posted",
  quarantine_transferred: "Transferred to quarantine",
  holds_released: "Holds released",
  exceptional_requested: "Exceptional requested",
  exceptional_approved: "Exceptional approved",
  exceptional_rejected: "Exceptional rejected",
  exceptional_posted: "Exceptional posted — ledger complete",
  evidence_uploaded: "Evidence uploaded",
  evidence_finalized: "Evidence finalized",
}

export function formatDamageEventAction(action: string) {
  return damageEventActionLabels[action] ?? action.replaceAll("_", " ")
}

/** Safe activity note: strip internal tokens from event metadata. */
export function activityNote(
  metadata: Record<string, unknown> | null | undefined,
) {
  if (!metadata) return null
  const parts: string[] = []
  const note =
    (typeof metadata.note === "string" && metadata.note) ||
    (typeof metadata.reason === "string" && metadata.reason) ||
    (typeof metadata.decision_reason === "string" &&
      metadata.decision_reason) ||
    null
  if (note) parts.push(note)
  if (typeof metadata.kind === "string" && metadata.kind.trim()) {
    parts.push(metadata.kind)
  }
  if (
    typeof metadata.transaction_id === "string" &&
    metadata.transaction_id.trim()
  ) {
    parts.push(`txn ${metadata.transaction_id.slice(0, 8)}`)
  }
  return parts.length > 0 ? parts.join(" · ") : null
}

export function readinessMessage(stockHoldReady: boolean) {
  if (stockHoldReady) {
    return "Stock-affecting damage isolation is enabled for this environment."
  }
  return "Stock-affecting damage submission is unavailable. Holds and quarantine transfers stay inactive until readiness is enabled by operations."
}

export function sourceReferenceLabel(summary: {
  scenario: string
  receipt_id?: string | null
  receipt_number?: string | null
  picking_request_id?: string | null
  picking_request_number?: string | null
  dispatch_id?: string | null
  dispatch_number?: string | null
  order_id?: string | null
  order_number?: string | null
  shop_id?: string | null
  shop_name?: string | null
}) {
  // Prefer the document number operators already use. The short id is only a fallback.
  if (summary.receipt_number) return summary.receipt_number
  if (summary.receipt_id) return `Receipt ${summary.receipt_id.slice(0, 8)}`
  if (summary.picking_request_number) return summary.picking_request_number
  if (summary.picking_request_id)
    return `Packing ${summary.picking_request_id.slice(0, 8)}`
  if (summary.dispatch_number) return summary.dispatch_number
  if (summary.dispatch_id) return `Dispatch ${summary.dispatch_id.slice(0, 8)}`
  if (summary.order_number) return summary.order_number
  if (summary.order_id) return `Order ${summary.order_id.slice(0, 8)}`
  if (summary.shop_name) return summary.shop_name
  if (summary.shop_id) return `Shop ${summary.shop_id.slice(0, 8)}`
  return "—"
}

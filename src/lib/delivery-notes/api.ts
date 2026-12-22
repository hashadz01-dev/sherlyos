import { callRpc } from "@/lib/masters/api"
import {
  parsePlanOrderAvailability,
  type PlanOrderAvailability,
} from "@/lib/delivery-notes/plan-availability"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

export type { PlanOrderAvailability }

export type DeliveryNoteStatus =
  | "draft"
  | "generated"
  | "sent"
  | "acknowledged"
  | "voided"

export type DeliveryNoteRow = {
  id: string
  delivery_note_number: string
  order_id: string
  shop_id: string
  branch_id: string
  status: DeliveryNoteStatus
  version: number
  idempotency_key: string
  created_by: string
  generated_at: string | null
  generated_by: string | null
  sent_at: string | null
  sent_by: string | null
  acknowledged_at: string | null
  acknowledged_by: string | null
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
  order_number?: string
  /** Present when list_delivery_notes joins shops (GM may lack shops.read). */
  shop_name?: string | null
  total_cases?: number
  /** Set by the Office Manager when scheduling; null until then. */
  delivery_date?: string | null
  delivery_route_id?: string | null
  delivery_person_id?: string | null
  scheduled_at?: string | null
  /** Present on list_delivery_notes only. */
  delivery_person_name?: string | null
  delivery_route_name?: string | null
}

export type DeliveryNoteLine = {
  id: string
  product_id: string
  requested_cases: number
  sku: string
  product_name: string
  created_at: string
  billing_unit?: string | null
  billed_units_per_case?: number | string | null
  /** Catalog price per billed unit, when a shop or default price is active. */
  unit_amount?: number | string | null
  /** Case rate = billed units per case × unit price. */
  case_rate?: number | string | null
  /** Requested cases × case rate. Null when the product has no price. */
  line_amount?: number | string | null
  hsn_sac_code?: string | null
  /** Combined GST percent from a verified schedule. Null when none is approved. */
  gst_rate?: number | string | null
}

export type DeliveryNoteEvent = {
  id: string
  delivery_note_id: string
  event_type: string
  from_status: string | null
  to_status: string
  actor_id: string
  note: string | null
  version: number
  line_snapshot: unknown
  created_at: string
}

export type DeliveryNoteDetail = {
  delivery_note: DeliveryNoteRow
  order: {
    id: string
    order_number: string
    status: string
    shop_id: string
    branch_id: string
  }
  shop: {
    id: string
    name: string
    phone: string | null
    address: string | null
  }
  godown: {
    id: string
    code: string
    name: string
  }
  lines: DeliveryNoteLine[]
  /** Sum of line amounts. Null when any line has no catalog price. */
  total_amount?: number | string | null
  events: DeliveryNoteEvent[]
}

export type CompanyPrintIdentity = {
  ready: boolean
  legal_name: string | null
  registered_address: string | null
  tax_id: string | null
}

export type DeliveryNotePrintPayload = {
  print_ready: boolean
  company: CompanyPrintIdentity
  delivery_note: DeliveryNoteRow
  order: DeliveryNoteDetail["order"]
  shop: DeliveryNoteDetail["shop"]
  godown: DeliveryNoteDetail["godown"]
  lines: DeliveryNoteLine[]
  total_cases: number
  total_amount?: number | string | null
  created_by_name: string | null
  generated_by_name: string | null
}

export type VerifiedOrderWithoutDn = {
  id: string
  order_number: string
  shop_id: string
  /** Present after OM issue migration; older payloads omit it. */
  shop_name?: string | null
  /** Null when fulfilment godown is resolved later from stock at DN create. */
  branch_id: string | null
  status: string
  verified_at: string | null
  created_at: string
  created_by?: string | null
  salesperson_id?: string | null
  salesperson_name?: string | null
  route_id?: string | null
  route_name?: string | null
  route_weekday?: string | null
  /** Shop route weekday matches tomorrow (IST). */
  due_tomorrow?: boolean
}

/**
 * Keys must match app_private.clean_idempotency_key: 8–80 of [A-Za-z0-9_-].
 * Colons and other punctuation fail closed on the server.
 */
export function deliveryNoteIdempotencyKey(prefix: string) {
  const cleaned = `${prefix}-${crypto.randomUUID()}`.replace(/[^A-Za-z0-9_-]/g, "-")
  return cleaned.slice(0, 80)
}

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  return supabase
}

async function callDnRpc<T>(name: string, args: Record<string, unknown> = {}) {
  const result = await client().rpc(name, args)
  if (result.error) {
    throw new Error(toUserRpcMessage(result.error))
  }
  return result.data as T
}

export async function listDeliveryNotes(input?: {
  status?: string | null
  shopId?: string | null
  branchId?: string | null
}) {
  const raw = await callRpc<DeliveryNoteRow[] | null>("list_delivery_notes", {
    status_filter: input?.status && input.status !== "all" ? input.status : null,
    shop_filter: input?.shopId && input.shopId !== "all" ? input.shopId : null,
    branch_filter: input?.branchId && input.branchId !== "all" ? input.branchId : null,
  })
  // RPC returns jsonb; keep callers on a real array even if the payload is odd.
  return Array.isArray(raw) ? raw : []
}

export function getDeliveryNote(noteId: string) {
  return callRpc<DeliveryNoteDetail>("get_delivery_note", { target_note: noteId })
}

/** Load several delivery notes in one RPC for route-day review. */
export async function getDeliveryNotes(noteIds: string[]) {
  const ids = [...new Set(noteIds.filter(Boolean))]
  if (ids.length === 0) return [] as DeliveryNoteDetail[]
  try {
    const raw = await callDnRpc<unknown>("get_delivery_notes", { target_notes: ids })
    return Array.isArray(raw) ? (raw as DeliveryNoteDetail[]) : []
  } catch (error) {
    if (error instanceof Error && /not available on the connected database/i.test(error.message)) {
      return Promise.all(ids.map((id) => getDeliveryNote(id)))
    }
    throw error
  }
}

export function listVerifiedOrdersWithoutDn() {
  return callRpc<VerifiedOrderWithoutDn[]>("list_verified_orders_without_dn", {})
}

/** Packing ATP for a verified order. Office Manager uses this before Create delivery note. */
export async function checkPlanOrderAvailability(orderId: string) {
  const raw = await callDnRpc<unknown>("check_plan_order_availability", {
    target_order: orderId,
  })
  return parsePlanOrderAvailability(raw)
}

/** Packing ATP for many verified orders in one round trip. */
export async function checkPlanOrdersAvailability(orderIds: string[]) {
  const ids = [...new Set(orderIds.filter(Boolean))]
  if (ids.length === 0) return [] as PlanOrderAvailability[]
  try {
    const raw = await callDnRpc<unknown>("check_plan_orders_availability", {
      target_orders: ids,
    })
    const rows = Array.isArray(raw) ? raw : []
    return rows.map((row) => parsePlanOrderAvailability(row))
  } catch (error) {
    if (error instanceof Error && /not available on the connected database/i.test(error.message)) {
      return Promise.all(ids.map((id) => checkPlanOrderAvailability(id)))
    }
    throw error
  }
}

export function getCompanyPrintIdentity() {
  return callRpc<CompanyPrintIdentity>("get_company_print_identity", {})
}

export function getDeliveryNotePrint(noteId: string) {
  return callDnRpc<DeliveryNotePrintPayload>("get_delivery_note_print", {
    target_note: noteId,
  })
}

/**
 * One-step create for Office Manager: insert the note, then generate so the
 * issuer lands on a usable document (not a separate draft → Generate step).
 * Generate key must stay in the clean_idempotency_key alphabet (no colon).
 */
export async function createDeliveryNote(orderId: string, idempotencyKey: string) {
  const created = await callDnRpc<DeliveryNoteDetail>("create_delivery_note", {
    target_order: orderId,
    idempotency_key: idempotencyKey,
  })
  if (created.delivery_note.status !== "draft") {
    return created
  }
  // Hyphen only — `${key}:generate` was rejected by clean_idempotency_key.
  const generateKey = `${idempotencyKey}-generate`.slice(0, 80)
  return generateDeliveryNote(
    created.delivery_note.id,
    created.delivery_note.version,
    generateKey,
  )
}

/**
 * Prior-day plan: create + generate + send so the note auto-buckets onto
 * tomorrow's draft run sheet for the Store Keeper.
 */
export async function createAndSendDeliveryNote(orderId: string, idempotencyKey: string) {
  const ready = await createDeliveryNote(orderId, idempotencyKey)
  const note = ready.delivery_note
  if (note.status === "sent" || note.status === "acknowledged") {
    return ready
  }
  if (note.status !== "generated") {
    return ready
  }
  const sendKey = `${idempotencyKey}-send`.slice(0, 80)
  return sendDeliveryNote(note.id, note.version, sendKey)
}

export function generateDeliveryNote(
  noteId: string,
  expectedVersion: number,
  idempotencyKey: string,
) {
  return callDnRpc<DeliveryNoteDetail>("generate_delivery_note", {
    target_note: noteId,
    expected_version: expectedVersion,
    idempotency_key: idempotencyKey,
  })
}

export function voidDeliveryNote(
  noteId: string,
  expectedVersion: number,
  voidReason: string,
  idempotencyKey: string,
) {
  return callDnRpc<DeliveryNoteDetail>("void_delivery_note", {
    target_note: noteId,
    expected_version: expectedVersion,
    void_reason: voidReason,
    idempotency_key: idempotencyKey,
  })
}

export function sendDeliveryNote(
  noteId: string,
  expectedVersion: number,
  idempotencyKey: string,
) {
  return callDnRpc<DeliveryNoteDetail>("send_delivery_note", {
    target_note: noteId,
    expected_version: expectedVersion,
    idempotency_key: idempotencyKey,
  })
}

// Acknowledgement is no longer done note by note: the Store Keeper accepts a whole run sheet
// (see src/lib/delivery-schedule/api.ts), which acknowledges every note on it.

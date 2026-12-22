import { callRpc, loadRows, loadRowsIfPresent } from "@/lib/masters/api"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import {
  parseAvailabilitySnapshot,
  shortageLinesFromErrorDetails,
  type AvailabilityLine,
  type AvailabilitySnapshot,
  type OpenDeliveryNoteSummary,
} from "@/lib/orders/availability"
import {
  parsePickingFulfilment,
  type PickingFulfilment,
  type PickingRequestStatus,
} from "@/lib/picking/rules"
import type { OrderDeliveryProgress } from "@/lib/orders/delivery-procedure"
import {
  parseShipmentSummary,
  type ShipmentSummary,
} from "@/lib/shipments/rules"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

export type {
  AvailabilityLine,
  AvailabilitySnapshot,
  OpenDeliveryNoteSummary,
} from "@/lib/orders/availability"

/** @deprecated Use AvailabilityLine. Kept for existing shortage-row call sites. */
export type AvailabilityRow = AvailabilityLine

export type OrderStatus = "draft" | "submitted" | "held" | "verified" | "cancelled"

export type OrderSource = "salesperson" | "accounts" | "telecalling" | "enquiry" | "backorder"

export type OrderFulfilmentStatus = "open" | "partially_fulfilled" | "fulfilled"

export type OrderLineInput = {
  product_id: string
  requested_cases: number
}

export type OrderRow = {
  id: string
  order_number: string
  shop_id: string
  /** Present on get_order; catalog may still be empty for some roles. */
  shop_name?: string | null
  branch_id: string | null
  source: OrderSource
  source_reference: string | null
  notes: string | null
  /** Private object path in order-voice-notes; null when no recording. */
  voice_note_path?: string | null
  created_by: string
  /** Profile full name for the creator; null when the profile has no name. */
  created_by_name?: string | null
  submitted_by?: string | null
  submitted_by_name?: string | null
  verified_by?: string | null
  verified_by_name?: string | null
  held_by?: string | null
  held_by_name?: string | null
  cancelled_by?: string | null
  cancelled_by_name?: string | null
  status: OrderStatus
  fulfilment_status?: OrderFulfilmentStatus
  parent_order_id?: string | null
  originating_shipment_id?: string | null
  version: number
  submitted_at: string | null
  verified_at: string | null
  held_at: string | null
  cancelled_at: string | null
  cancellation_reason: string | null
  /** Spoken cancellation reason under {orderId}/cancellation/… */
  cancellation_voice_note_path?: string | null
  created_at: string
  updated_at: string
}

/** Prefer catalog label; fall back to get_order line join fields. */
export function orderLineProductLabel(
  line: Pick<OrderLine, "product_id" | "sku" | "product_name">,
  catalogLabel?: string | null,
) {
  if (catalogLabel) return catalogLabel
  const sku = (line.sku ?? "").trim()
  const name = (line.product_name ?? "").trim()
  if (sku && name) return `${sku} · ${name}`
  if (name) return name
  if (sku) return sku
  return line.product_id
}

/** Private bucket for order-taker voice notes. */
export const ORDER_VOICE_NOTE_BUCKET = "order-voice-notes"

const VOICE_MIME_EXTENSION: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
}

function voiceExtension(mime: string) {
  const base = mime.split(";")[0]?.trim().toLowerCase() ?? ""
  return VOICE_MIME_EXTENSION[base] ?? "webm"
}

export type OrderLine = {
  id: string
  order_id: string
  product_id: string
  requested_cases: number
  created_at: string
  /** Present on get_order after product join; catalog may still be empty for some roles. */
  sku?: string | null
  product_name?: string | null
}

export type OrderEvent = {
  id: string
  order_id: string
  event_type: string
  from_status: string | null
  to_status: string
  actor_id: string
  note: string | null
  version: number
  line_snapshot: OrderLineInput[]
  availability_snapshot: AvailabilitySnapshot | AvailabilityLine[] | null
  created_at: string
}

export type OpenPickingSummary = {
  id: string
  request_number: string
  status: PickingRequestStatus
  version: number
  fulfilment: PickingFulfilment
}

export type OrderPickingCutover = {
  dual_write_enabled: boolean
  aggregate_only_blocked: boolean
  blockers: string[]
}

export type LinkedBackorderSummary = {
  id: string
  order_number: string
  status: OrderStatus
  fulfilment_status: OrderFulfilmentStatus
  source: OrderSource
}

export type OrderDetail = {
  order: OrderRow
  lines: OrderLine[]
  events: OrderEvent[]
  open_delivery_note: OpenDeliveryNoteSummary | null
  open_picking_request: OpenPickingSummary | null
  open_shipment: ShipmentSummary | null
  /** Null until a dispatch exists. Used by the delivery procedure on the order. */
  delivery_progress: OrderDeliveryProgress | null
  linked_backorder: LinkedBackorderSummary | null
  picking_cutover: OrderPickingCutover | null
}

export type OrderCatalogShop = {
  id: string
  name: string
  is_active: boolean
}

/** Geographic sales-visit route used to narrow the shop list on order capture. */
export type OrderCatalogRoute = {
  id: string
  code: string
  name: string
  sort_order: number
  is_active: boolean
  route_list?: string | null
}

export type OrderShopRouteMembership = {
  shop_id: string
  route_id: string
  visit_sequence: number
}

export type OrderCatalogBranch = {
  id: string
  code: string
  name: string
  is_active: boolean
}

export type OrderCatalogProduct = {
  id: string
  sku: string
  name: string
  is_active: boolean
}

/** Supplier company used to narrow the product picker on order capture. */
export type OrderProductCompany = {
  id: string
  name: string
  product_count: number
}

export class InsufficientStockError extends Error {
  shortages: AvailabilityLine[]

  constructor(shortages: AvailabilityLine[]) {
    super("Verification cannot be completed because the following products have insufficient packing-eligible stock.")
    this.name = "InsufficientStockError"
    this.shortages = shortages
  }
}

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  return supabase
}

async function callOrderRpc<T>(name: string, args: Record<string, unknown>) {
  const result = await client().rpc(name, args)
  if (result.error) {
    if (
      result.error.message === "insufficient stock" ||
      result.error.message.toLowerCase().includes("insufficient stock")
    ) {
      throw new InsufficientStockError(shortageLinesFromErrorDetails(result.error.details))
    }
    throw new Error(toUserRpcMessage(result.error))
  }
  return result.data as T
}

export function listOrders(statusFilter?: string | null) {
  // Actor display names (*_by_name) come from list_orders enrichment.
  return callRpc<OrderRow[]>("list_orders", {
    status_filter: statusFilter && statusFilter !== "all" ? statusFilter : null,
  })
}

function parseOpenPicking(raw: OrderDetail["open_picking_request"]): OrderDetail["open_picking_request"] {
  if (!raw) return null
  return {
    ...raw,
    fulfilment: parsePickingFulfilment(raw.fulfilment),
  }
}

function parsePickingCutover(raw: OrderDetail["picking_cutover"]): OrderDetail["picking_cutover"] {
  if (!raw || typeof raw !== "object") return null
  const blockers = Array.isArray(raw.blockers) ? raw.blockers.map((item) => String(item)) : []
  return {
    dual_write_enabled: raw.dual_write_enabled === true,
    aggregate_only_blocked: raw.aggregate_only_blocked === true,
    blockers,
  }
}

export function getOrder(orderId: string) {
  return callRpc<OrderDetail>("get_order", { target_order: orderId }).then((detail) => ({
    ...detail,
    open_delivery_note: detail.open_delivery_note ?? null,
    open_picking_request: parseOpenPicking(detail.open_picking_request),
    open_shipment: parseShipmentSummary(detail.open_shipment),
    delivery_progress: detail.delivery_progress ?? null,
    linked_backorder: detail.linked_backorder ?? null,
    picking_cutover: parsePickingCutover(detail.picking_cutover),
  }))
}

export async function checkOrderAvailability(orderId: string) {
  const raw = await callRpc<unknown>("check_order_availability", {
    target_order: orderId,
  })
  return parseAvailabilitySnapshot(raw)
}

export function createOrder(input: {
  shopId: string
  source: OrderSource
  notes?: string
  lines: OrderLineInput[]
  idempotencyKey: string
}) {
  return callOrderRpc<OrderDetail>("create_order", {
    target_shop: input.shopId,
    target_branch: null,
    order_source: input.source,
    source_reference: null,
    order_notes: input.notes?.trim() || null,
    order_lines: input.lines,
    idempotency_key: input.idempotencyKey,
  })
}

export function setOrder(input: {
  orderId: string
  expectedVersion: number
  shopId: string
  source: OrderSource
  notes?: string
  lines: OrderLineInput[]
  idempotencyKey: string
}) {
  return callOrderRpc<OrderDetail>("set_order", {
    target_order: input.orderId,
    expected_version: input.expectedVersion,
    target_shop: input.shopId,
    target_branch: null,
    order_source: input.source,
    source_reference: null,
    order_notes: input.notes?.trim() || null,
    order_lines: input.lines,
    idempotency_key: input.idempotencyKey,
  })
}

/** Signed URL so warehouse/accounts can play the order-taker voice note. */
export async function resolveOrderVoiceNoteUrl(path: string | null | undefined) {
  if (!path?.trim()) return null
  const signed = await client()
    .storage.from(ORDER_VOICE_NOTE_BUCKET)
    .createSignedUrl(path, 60 * 60)
  if (signed.error) {
    throw new Error(signed.error.message)
  }
  return signed.data.signedUrl
}

/**
 * Upload a recorded blob under {orderId}/… then attach the path on the order.
 * Only the order creator may call this (enforced by storage RLS + RPC).
 */
export async function uploadOrderVoiceNote(orderId: string, blob: Blob) {
  const mime = blob.type || "audio/webm"
  const objectPath = `${orderId}/${crypto.randomUUID()}.${voiceExtension(mime)}`
  const uploaded = await client()
    .storage.from(ORDER_VOICE_NOTE_BUCKET)
    .upload(objectPath, blob, { contentType: mime, upsert: false })
  if (uploaded.error) {
    throw new Error(uploaded.error.message)
  }
  return callOrderRpc<OrderDetail>("set_order_voice_note", {
    target_order: orderId,
    object_path: objectPath,
  })
}

/** Remove the attached voice note from a draft/held order owned by the caller. */
export function clearOrderVoiceNote(orderId: string) {
  return callOrderRpc<OrderDetail>("clear_order_voice_note", {
    target_order: orderId,
  })
}

/**
 * Upload a cancellation recording under {orderId}/cancellation/…
 * Attach happens inside cancel_order — this only puts the file in storage.
 */
export async function uploadOrderCancellationVoiceNote(orderId: string, blob: Blob) {
  const mime = blob.type || "audio/webm"
  const objectPath = `${orderId}/cancellation/${crypto.randomUUID()}.${voiceExtension(mime)}`
  const uploaded = await client()
    .storage.from(ORDER_VOICE_NOTE_BUCKET)
    .upload(objectPath, blob, { contentType: mime, upsert: false })
  if (uploaded.error) {
    throw new Error(uploaded.error.message)
  }
  return objectPath
}

export function submitOrder(orderId: string, expectedVersion: number, idempotencyKey: string) {
  return callOrderRpc<OrderDetail>("submit_order", {
    target_order: orderId,
    expected_version: expectedVersion,
    idempotency_key: idempotencyKey,
  })
}

export function holdOrder(
  orderId: string,
  expectedVersion: number,
  holdNote: string,
  idempotencyKey: string,
) {
  return callOrderRpc<OrderDetail>("hold_order", {
    target_order: orderId,
    expected_version: expectedVersion,
    hold_note: holdNote,
    idempotency_key: idempotencyKey,
  })
}

export function verifyOrder(orderId: string, expectedVersion: number, idempotencyKey: string) {
  return callOrderRpc<OrderDetail>("verify_order", {
    target_order: orderId,
    expected_version: expectedVersion,
    idempotency_key: idempotencyKey,
  })
}

/** Total containment weight from product piece weights × pack size × cases.
 * Readable by order viewers and by warehouse/delivery roles on the related dispatch. */
export function getOrderLoadWeight(orderId: string) {
  return callRpc<{
    order_id: string
    line_count: number
    total_weight_grams: number | string
    total_weight_kg: number | string
    complete: boolean
    missing_product_weights: boolean
  }>("get_order_load_weight", { p_order_id: orderId })
}

export function getDeliveryNoteLoadWeight(noteId: string) {
  return callRpc<{
    order_id: string
    line_count: number
    total_weight_grams: number | string
    total_weight_kg: number | string
    complete: boolean
    missing_product_weights: boolean
  }>("get_delivery_note_load_weight", { p_note_id: noteId })
}

type LoadWeightRow = {
  order_id: string
  line_count: number
  total_weight_grams: number | string
  total_weight_kg: number | string
  complete: boolean
  missing_product_weights: boolean
  delivery_note_id?: string
}

async function batchOrFallback<T>(
  runBatch: () => Promise<T[]>,
  fallback: () => Promise<T[]>,
) {
  try {
    return await runBatch()
  } catch (error) {
    if (error instanceof Error && /not available on the connected database/i.test(error.message)) {
      return fallback()
    }
    throw error
  }
}

/** Containment weights for many orders in one RPC. */
export function getOrdersLoadWeight(orderIds: string[]) {
  const ids = [...new Set(orderIds.filter(Boolean))]
  if (ids.length === 0) return Promise.resolve([] as LoadWeightRow[])
  return batchOrFallback(
    async () => {
      const raw = await callRpc<unknown>("get_orders_load_weight", { p_order_ids: ids })
      return (Array.isArray(raw) ? raw : []) as LoadWeightRow[]
    },
    () => Promise.all(ids.map((id) => getOrderLoadWeight(id))),
  )
}

/** Containment weights for many delivery notes in one RPC. */
export function getDeliveryNotesLoadWeight(noteIds: string[]) {
  const ids = [...new Set(noteIds.filter(Boolean))]
  if (ids.length === 0) return Promise.resolve([] as LoadWeightRow[])
  return batchOrFallback(
    async () => {
      const raw = await callRpc<unknown>("get_delivery_notes_load_weight", { p_note_ids: ids })
      return (Array.isArray(raw) ? raw : []) as LoadWeightRow[]
    },
    async () => {
      const rows = await Promise.all(ids.map((id) => getDeliveryNoteLoadWeight(id)))
      return rows.map((row, index) => ({ ...row, delivery_note_id: ids[index] }))
    },
  )
}

export function cancelOrder(
  orderId: string,
  expectedVersion: number,
  cancellationReason: string,
  idempotencyKey: string,
  cancellationVoicePath?: string | null,
) {
  // Backend rejects blank/whitespace; trim here so UI and RPC stay aligned.
  return callOrderRpc<OrderDetail>("cancel_order", {
    target_order: orderId,
    expected_version: expectedVersion,
    cancellation_reason: cancellationReason.trim(),
    idempotency_key: idempotencyKey,
    cancellation_voice_path: cancellationVoicePath?.trim() || null,
  })
}

export function loadOrderShops() {
  return loadRows<OrderCatalogShop>("shops", "id, name, is_active", "name")
}

/** Soft-fail when sales-route tables are not migrated yet. */
export function loadOrderRoutes() {
  return loadRowsIfPresent<OrderCatalogRoute>(
    "sales_routes",
    "id, code, name, sort_order, is_active, route_list",
    "sort_order",
  )
}

export function loadOrderShopRouteMemberships() {
  return loadRowsIfPresent<OrderShopRouteMembership>(
    "shop_sales_route_memberships",
    "shop_id, route_id, visit_sequence",
    "visit_sequence",
  )
}

export function loadOrderBranches() {
  return loadRows<OrderCatalogBranch>("branches", "id, code, name, is_active", "name")
}

export function loadOrderProducts() {
  return loadRows<OrderCatalogProduct>("products", "id, sku, name, is_active", "name")
}

/** Companies (suppliers) that still have active SKUs — for company → product pickers. */
export function loadOrderProductCompanies() {
  return callRpc<OrderProductCompany[]>("list_order_product_companies", {})
}

/** RLS on order_lines already uses can_view_order, so hidden orders stay hidden. */
export async function loadOrderLineRows(orderIds: string[]) {
  if (orderIds.length === 0) return [] as { order_id: string; requested_cases: number }[]
  const supabase = client()
  return fetchAllRows<{ order_id: string; requested_cases: number }>((from, to) =>
    supabase
      .from("order_lines")
      .select("order_id, requested_cases")
      .in("order_id", orderIds)
      .order("id")
      .range(from, to),
  )
}

export async function loadOrderCaseTotals(orderIds: string[]) {
  const totals = new Map<string, number>()
  const rows = await loadOrderLineRows(orderIds)
  for (const row of rows) {
    totals.set(row.order_id, (totals.get(row.order_id) ?? 0) + Number(row.requested_cases ?? 0))
  }
  return totals
}

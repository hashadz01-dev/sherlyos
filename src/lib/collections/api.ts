/**
 * Collection board reads and cash recording.
 * Amounts come from delivered orders and posted shop receipts. Clients never
 * write the shop ledger tables directly.
 */
import { callRpc } from "@/lib/masters/api"
import type { CollectionPaymentMethod, CollectionView } from "@/lib/collections/rules"

export const collectionKeys = {
  list: (search: string, routeId: string, view: CollectionView) =>
    ["shop-collections", search, routeId, view] as const,
  shop: (shopId: string) => ["shop-collection", shopId] as const,
  routes: ["collection-routes"] as const,
}

export type CollectionOrderRow = {
  dispatch_id: string
  order_id: string
  order_number: string
  delivered_at: string | null
  delivery_date: string | null
  invoice_note_id: string | null
  invoice_note_number: string | null
  invoice_status: string | null
  amount: number | string | null
  amount_available: boolean
  on_ledger: boolean
}

export type CollectionShopRow = {
  shop_id: string
  shop_name: string
  phone: string | null
  is_active: boolean
  route_id: string | null
  route_name: string | null
  route_list: string | null
  visit_sequence: number | null
  salesperson_names: string | null
  delivered_amount: number | string | null
  delivered_amount_available: boolean
  delivered_count: number
  missing_amount_count: number
  collected_amount: number | string
  tab_balance: number | string
  yet_to_collect: number | string
  tab_cleared: boolean
  orders: CollectionOrderRow[]
}

export type CollectionListPayload = {
  can_record: boolean
  scoped_to_assigned_shops?: boolean
  shops: CollectionShopRow[]
}

export type CollectionRoute = {
  id: string
  name: string
  route_list: string | null
  weekday: number | null
}

export type CollectionReceiptRow = {
  id: string
  receipt_number: string
  payment_method: CollectionPaymentMethod | string
  amount: number | string
  received_on: string
  reference_text: string | null
  notes: string | null
  posted_at: string
  posted_by_name: string | null
}

export type CollectionSummary = {
  delivered_amount: number | string | null
  delivered_amount_available: boolean
  delivered_count: number
  missing_amount_count: number
  unposted_delivered_amount: number | string
  collected_amount: number | string
  ledger_balance: number | string
  tab_balance: number | string
  yet_to_collect: number | string
  tab_cleared: boolean
}

export type ShopCollectionDetail = {
  can_record: boolean
  shop: {
    id: string
    name: string
    phone: string | null
    address: string | null
    is_active: boolean
    route_name: string | null
    route_list: string | null
  }
  summary: CollectionSummary
  orders: CollectionOrderRow[]
  receipts: CollectionReceiptRow[]
}

export type RecordedCollection = {
  id: string
  shop_id: string
  receipt_number: string
  payment_method: string
  amount: number | string
  received_on: string
  replayed?: boolean
  summary: CollectionSummary
}

export function listShopCollections(options: {
  search?: string
  routeId?: string
  view?: CollectionView
}) {
  return callRpc<CollectionListPayload>("list_shop_collections", {
    p_search: options.search?.trim() || null,
    p_route_id: options.routeId && options.routeId !== "all" ? options.routeId : null,
    p_view: options.view ?? "due",
  })
}

export function getShopCollection(shopId: string) {
  return callRpc<ShopCollectionDetail>("get_shop_collection", {
    p_shop_id: shopId,
  })
}

export function listCollectionRoutes() {
  return callRpc<CollectionRoute[]>("list_collection_routes", {})
}

/** Salesperson/Accounts posts collected cash; the shop tab updates from the ledger. */
export function recordShopCollection(input: {
  shopId: string
  amount: number
  paymentMethod: CollectionPaymentMethod
  receivedOn: string
  referenceText?: string
  notes?: string
  idempotencyKey?: string
}) {
  return callRpc<RecordedCollection>("record_shop_collection", {
    p_shop_id: input.shopId,
    p_amount: input.amount,
    p_payment_method: input.paymentMethod,
    p_received_on: input.receivedOn,
    p_reference_text: input.referenceText?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_idempotency_key: input.idempotencyKey?.trim() || null,
  })
}

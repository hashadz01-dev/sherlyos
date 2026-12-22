/**
 * Shop collection display rules.
 * Delivered order amounts, cash collected, and the shop tab come from the
 * collection RPCs. Missing prices stay unavailable rather than ₹0.00.
 */

import { formatInr } from "@/lib/invoices/rules"

export const COLLECTIONS_READ_PERMISSION = "collections.read"
export const COLLECTIONS_RECORD_PERMISSION = "collections.record"

export const collectionNavPermissions = [
  COLLECTIONS_READ_PERMISSION,
  COLLECTIONS_RECORD_PERMISSION,
] as const

export const collectionViews = ["all", "due", "collected", "cleared"] as const
export type CollectionView = (typeof collectionViews)[number]

/** Collection tables show ten shops or ten delivered orders on each page. */
export const COLLECTION_PAGE_SIZE = 10

export type CollectionPaymentMethod = "cash" | "bank" | "upi"

export function isCollectionView(value: string): value is CollectionView {
  return (collectionViews as readonly string[]).includes(value)
}

/** Format a collectible amount. Null/unavailable stays an em dash, never zero. */
export function formatCollectionMoney(
  amount: number | string | null | undefined,
  available = true,
) {
  if (!available || amount === null || amount === undefined || amount === "") {
    return "—"
  }
  const parsed = typeof amount === "number" ? amount : Number(amount)
  if (!Number.isFinite(parsed)) return "—"
  return formatInr(parsed)
}

export function collectionViewLabel(view: CollectionView) {
  if (view === "due") return "Yet to collect"
  if (view === "collected") return "Collected"
  if (view === "cleared") return "Tab cleared"
  return "All shops"
}

/** Table filter only. Headline totals stay on every fully delivered shop. */
export function shopMatchesCollectionView(
  view: CollectionView,
  shop: { collected_amount: number | string; yet_to_collect: number | string; tab_cleared: boolean },
) {
  const collected = Number(shop.collected_amount ?? 0)
  const yet = Number(shop.yet_to_collect ?? 0)
  if (view === "due") return yet > 0
  if (view === "collected") return collected > 0
  if (view === "cleared") return shop.tab_cleared
  return true
}

export function paymentMethodLabel(method: string) {
  if (method === "cash") return "Cash"
  if (method === "bank") return "Bank"
  if (method === "upi") return "UPI"
  return method
}

/** UPI collections need the transfer code. Cash and bank do not take a reference. */
export function collectionNeedsUpiCode(method: string) {
  return method === "upi"
}

/** Today as yyyy-mm-dd in Asia/Kolkata so collection dates match the shop visit. */
export function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

export function tabStatusLabel(yetToCollect: number, tabCleared: boolean) {
  if (tabCleared) return "Tab cleared"
  if (yetToCollect > 0) return "Yet to collect"
  return "No open tab"
}

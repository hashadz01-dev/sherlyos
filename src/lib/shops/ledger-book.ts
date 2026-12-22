/**
 * Shop ledger rows for delivered orders and cash collections.
 * Each fully delivered order writes the delivered date, bill amount, and the
 * pending tab. Collection rows write Amount Collected with the payment method,
 * then the pending tab after that receipt.
 */
import type { CollectionOrderRow, CollectionReceiptRow, ShopCollectionDetail } from "@/lib/collections/api"
import { paymentMethodLabel } from "@/lib/collections/rules"
import { formatIstDate } from "@/lib/datetime/ist"
import { formatInr } from "@/lib/invoices/rules"

export type ShopLedgerBookRow = {
  id: string
  deliveredDate: string
  particulars: string
  billNo: string
  billAmount: string
  amountCollected: string
  amountPending: string
}

function asAmount(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Paper cells stay blank when a date or amount is missing. */
function ledgerDay(value: string | null | undefined) {
  if (!value) return ""
  const formatted = formatIstDate(value)
  return formatted === "—" ? "" : formatted
}

function ledgerAmount(value: number | null) {
  return value === null ? "" : formatInr(value)
}

type LedgerEvent =
  | { kind: "delivery"; sortDate: string; sortKey: string; order: CollectionOrderRow }
  | { kind: "receipt"; sortDate: string; sortKey: string; receipt: CollectionReceiptRow }

/**
 * Build the shop ledger from fully delivered orders and posted collections.
 * Amount pending is the shop tab after each row, oldest row first.
 */
export function buildShopLedgerRows(detail: Pick<ShopCollectionDetail, "orders" | "receipts">) {
  const events: LedgerEvent[] = [
    ...detail.orders.map((order) => ({
      kind: "delivery" as const,
      sortDate: ledgerDay(order.delivered_at) || "9999-99-99",
      sortKey: order.order_number,
      order,
    })),
    ...detail.receipts.map((receipt) => ({
      kind: "receipt" as const,
      sortDate: receipt.received_on || "9999-99-99",
      sortKey: receipt.receipt_number,
      receipt,
    })),
  ].sort((left, right) => {
    const date = left.sortDate.localeCompare(right.sortDate)
    if (date !== 0) return date
    // A delivery on the same day is written before the cash collected that day.
    if (left.kind !== right.kind) return left.kind === "delivery" ? -1 : 1
    return left.sortKey.localeCompare(right.sortKey)
  })

  let pending = 0
  const rows: ShopLedgerBookRow[] = []

  for (const event of events) {
    if (event.kind === "delivery") {
      const amount = event.order.amount_available ? asAmount(event.order.amount) : null
      if (amount !== null) pending += amount
      rows.push({
        id: `delivery:${event.order.dispatch_id}`,
        deliveredDate: ledgerDay(event.order.delivered_at),
        particulars: `Delivered order ${event.order.order_number}`,
        billNo: event.order.invoice_note_number || event.order.order_number,
        billAmount: ledgerAmount(amount),
        amountCollected: "",
        amountPending: amount === null ? "" : ledgerAmount(pending),
      })
      continue
    }

    const collected = asAmount(event.receipt.amount)
    if (collected !== null) pending -= collected
    rows.push({
      id: `receipt:${event.receipt.id}`,
      deliveredDate: "",
      // Receipt rows name the collected amount and the payment method.
      particulars: `Amount Collected (${paymentMethodLabel(event.receipt.payment_method)})`,
      billNo: event.receipt.receipt_number,
      billAmount: "",
      amountCollected: ledgerAmount(collected),
      amountPending: collected === null ? "" : ledgerAmount(pending),
    })
  }

  return rows
}

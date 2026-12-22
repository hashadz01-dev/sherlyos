/**
 * Shop ledger reads and payment posting.
 * Statement rows come from the append-only shop financial events plus
 * pending operational drafts. Does not allocate statutory GST numbers.
 */
import { callRpc } from "@/lib/masters/api"
import type { ShopListRow } from "@/lib/masters/shop-routes"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import {
  PAYMENT_LEDGER_REASON,
  SHOP_STATEMENT_WATERMARK,
  billedMoney,
  creditAdjustmentParticulars,
  creditAdjustmentStatusLabel,
  debitNoteParticulars,
  debitNoteStatusLabel,
  dedupeStatementEntries,
  deliveredOrderParticulars,
  deliveryNoteParticulars,
  invoiceNoteParticulars,
  invoiceNoteStatusLabel,
  moneyFromPayload,
  paymentParticulars,
  paymentStatusLabel,
  summarizeStatement,
  unavailableMoney,
  type ShopStatementEntry,
  type ShopStatementSummary,
  type StatementSourceType,
} from "@/lib/shops/rules"

export const shopKeys = {
  list: ["shops"] as const,
  detail: (id: string) => ["shop", id] as const,
  statement: (id: string, from: string, to: string, search: string) =>
    ["shop-statement", id, from, to, search] as const,
}

export type ShopStatementPayload = {
  shop: ShopListRow
  watermark: string
  payment_accounting: {
    available: boolean
    received_available: boolean
    outstanding_available: boolean
    reason: string
  }
  entries: Array<{
    source_type: StatementSourceType
    source_id: string
    transaction_date: string
    particulars: string
    reference_number: string
    bill_amount: number | string | null
    bill_amount_available: boolean
    amount_received: number | string | null
    amount_received_available: boolean
    running_balance: number | string | null
    running_balance_available: boolean
    acknowledgement: string | null
    remarks: string | null
    status: string
    status_label: string
    href: string | null
    on_ledger?: boolean
  }>
  summary: {
    invoice_note_count: number
    delivery_note_count: number
    credit_adjustment_count: number
    debit_note_count?: number
    payment_receipt_count?: number
    reviewed_note_total: number | string | null
    submitted_note_total: number | string | null
    draft_note_total: number | string | null
    credit_adjustment_preview_total: number | string | null
    debit_note_total?: number | string | null
    amount_received_total?: number | string | null
    outstanding_total?: number | string | null
  }
}

export type ShopStatementView = {
  shop: ShopListRow
  watermark: string
  paymentReason: string
  paymentsAvailable: boolean
  entries: ShopStatementEntry[]
  summary: ShopStatementSummary
}

export type ShopPaymentMethod = "cash" | "bank" | "upi"

export type ShopPaymentReceipt = {
  id: string
  shop_id: string
  receipt_number: string
  payment_method: ShopPaymentMethod
  amount: number | string
  received_on: string
  reference_text: string | null
  notes: string | null
  posted_at: string
  replayed?: boolean
}

function defaultParticulars(sourceType: StatementSourceType) {
  if (sourceType === "invoice_note") return invoiceNoteParticulars()
  if (sourceType === "credit_adjustment") return creditAdjustmentParticulars()
  if (sourceType === "debit_note") return debitNoteParticulars()
  if (sourceType === "payment_receipt") return paymentParticulars()
  if (sourceType === "delivered_order") return deliveredOrderParticulars()
  return deliveryNoteParticulars()
}

function defaultStatusLabel(sourceType: StatementSourceType, status: string) {
  if (sourceType === "invoice_note") return invoiceNoteStatusLabel(status)
  if (sourceType === "credit_adjustment") return creditAdjustmentStatusLabel(status)
  if (sourceType === "debit_note") return debitNoteStatusLabel(status)
  if (sourceType === "payment_receipt") return paymentStatusLabel()
  return status
}

/** Map the RPC payload. Ledger money is shown when the server marks it available. */
export function parseShopStatement(payload: ShopStatementPayload): ShopStatementView {
  const paymentsAvailable = payload.payment_accounting?.available === true

  const entries = dedupeStatementEntries(
    (payload.entries ?? []).map((row) => ({
      id: `${row.source_type}:${row.source_id}`,
      sourceType: row.source_type,
      sourceId: row.source_id,
      transactionDate: row.transaction_date,
      particulars: row.particulars || defaultParticulars(row.source_type),
      referenceNumber: row.reference_number,
      billAmount:
        row.bill_amount_available === false
          ? billedMoney(null)
          : billedMoney(row.bill_amount),
      amountReceived: moneyFromPayload(
        row.amount_received,
        row.amount_received_available,
      ),
      runningBalance: moneyFromPayload(
        row.running_balance,
        row.running_balance_available,
      ),
      acknowledgement: row.acknowledgement,
      remarks: row.remarks,
      status: row.status,
      statusLabel: row.status_label || defaultStatusLabel(row.source_type, row.status),
      href: row.href,
      onLedger: row.on_ledger === true,
    })),
  )

  const fallbackSummary = summarizeStatement(entries)
  const summary: ShopStatementSummary = {
    ...fallbackSummary,
    amountReceived: paymentsAvailable
      ? billedMoney(payload.summary?.amount_received_total ?? fallbackSummary.amountReceived.amount)
      : unavailableMoney(),
    outstanding: paymentsAvailable
      ? billedMoney(payload.summary?.outstanding_total ?? fallbackSummary.outstanding.amount)
      : unavailableMoney(),
    paymentReceiptCount:
      payload.summary?.payment_receipt_count ?? fallbackSummary.paymentReceiptCount,
  }

  return {
    shop: payload.shop,
    watermark: payload.watermark || SHOP_STATEMENT_WATERMARK,
    paymentReason: payload.payment_accounting?.reason || PAYMENT_LEDGER_REASON,
    paymentsAvailable,
    entries,
    summary,
  }
}

export async function getShop(shopId: string): Promise<ShopListRow | null> {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  const result = await supabase
    .from("shops")
    .select(
      "id, name, phone, address, email, preferred_channel, whatsapp_phone, is_active",
    )
    .eq("id", shopId)
    .maybeSingle()
  if (result.error) throw new Error(result.error.message)
  return result.data
}

export function getShopSalesStatement(options: {
  shopId: string
  from?: string
  to?: string
  search?: string
}) {
  return callRpc<ShopStatementPayload>("get_shop_sales_statement", {
    p_shop_id: options.shopId,
    p_from: options.from || null,
    p_to: options.to || null,
    p_search: options.search?.trim() || null,
  }).then(parseShopStatement)
}

/** Accounts/Admin posts cash/bank/UPI against the shop ledger. */
export function postShopPaymentReceipt(input: {
  shopId: string
  amount: number
  paymentMethod: ShopPaymentMethod
  receivedOn: string
  referenceText?: string
  notes?: string
  idempotencyKey?: string
}) {
  return callRpc<ShopPaymentReceipt>("post_shop_payment_receipt", {
    p_shop_id: input.shopId,
    p_amount: input.amount,
    p_payment_method: input.paymentMethod,
    p_received_on: input.receivedOn,
    p_reference_text: input.referenceText?.trim() || null,
    p_notes: input.notes?.trim() || null,
    p_idempotency_key: input.idempotencyKey?.trim() || null,
  })
}

/**
 * Shop sales ledger rules (paper Sales Statement style).
 * Posted bills, credits, debit notes, and receipts live on the auditable
 * shop ledger. GST tax issuance stays blocked; cutover flags stay off.
 */

import { formatInr } from "@/lib/invoices/rules"
import { SHORT_SHIPMENT_OPERATIONAL } from "@/lib/picking/rules"

export const SHOP_STATEMENT_PERMISSION = "shops.statement.read"
export const SHOP_PAYMENTS_POST_PERMISSION = "shops.payments.post"

export const shopStatementNavPermissions = [SHOP_STATEMENT_PERMISSION] as const

export const SHOP_STATEMENT_WATERMARK =
  "SHOP SALES LEDGER — AUDIT COPY — NOT A TAX LEDGER"

export const PAYMENT_LEDGER_REASON =
  "Operational shop ledger with posted bills, credits, debit notes, and receipts. Not a statutory GST tax ledger."

/** @deprecated Prefer PAYMENT_LEDGER_REASON once the ledger migration is live. */
export const PAYMENT_UNAVAILABLE_REASON = PAYMENT_LEDGER_REASON

export const shopDetailTabs = [
  "overview",
  "orders",
  "deliveries",
  "statement",
  "payments",
] as const

export type ShopDetailTab = (typeof shopDetailTabs)[number]

export type StatementSourceType =
  | "invoice_note"
  | "delivery_note"
  | "credit_adjustment"
  | "debit_note"
  | "payment_receipt"
  | "delivered_order"

export type StatementMoney = {
  available: boolean
  amount: number | string | null
  display: string
}

export type ShopStatementEntry = {
  id: string
  sourceType: StatementSourceType
  sourceId: string
  transactionDate: string
  particulars: string
  referenceNumber: string
  billAmount: StatementMoney
  amountReceived: StatementMoney
  runningBalance: StatementMoney
  acknowledgement: string | null
  remarks: string | null
  status: string
  statusLabel: string
  href: string | null
  /** True when the row is posted on shop_financial_events. */
  onLedger: boolean
}

export type ShopStatementSummary = {
  invoiceNoteCount: number
  deliveryNoteCount: number
  creditAdjustmentCount: number
  debitNoteCount: number
  paymentReceiptCount: number
  reviewedNoteTotal: StatementMoney
  submittedNoteTotal: StatementMoney
  draftNoteTotal: StatementMoney
  creditAdjustmentPreviewTotal: StatementMoney
  debitNoteTotal: StatementMoney
  amountReceived: StatementMoney
  outstanding: StatementMoney
}

/** Missing money stays unavailable — never coerce to ₹0.00. */
export function unavailableMoney(): StatementMoney {
  return { available: false, amount: null, display: "Unavailable" }
}

function asNumber(value: number | string | null | undefined) {
  if (value == null || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Billed / cash / balance cells. Empty available cells are an em dash, never ₹0.00. */
export function billedMoney(amount: number | string | null | undefined): StatementMoney {
  const parsed = asNumber(amount)
  if (parsed == null) {
    return { available: true, amount: null, display: "—" }
  }
  return { available: true, amount: parsed, display: formatInr(parsed) }
}

/** Respect the RPC availability flags so pending rows do not invent balances. */
export function moneyFromPayload(
  amount: number | string | null | undefined,
  available: boolean | undefined,
): StatementMoney {
  if (available === false) return unavailableMoney()
  return billedMoney(amount)
}

export function isShopDetailTab(value: string): value is ShopDetailTab {
  return (shopDetailTabs as readonly string[]).includes(value)
}

export function statementEntryKey(sourceType: StatementSourceType, sourceId: string) {
  return `${sourceType}:${sourceId}`
}

/**
 * One row per source document. Ledger money fields are preserved when present.
 */
export function dedupeStatementEntries(entries: ShopStatementEntry[]) {
  const seen = new Set<string>()
  const rows: ShopStatementEntry[] = []
  for (const entry of entries) {
    const key = statementEntryKey(entry.sourceType, entry.sourceId)
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({
      ...entry,
      id: key,
    })
  }
  return rows.sort((left, right) => {
    const date = left.transactionDate.localeCompare(right.transactionDate)
    if (date !== 0) return date
    // Posted ledger rows first so the paper-style balance reads cleanly.
    if (left.onLedger !== right.onLedger) return left.onLedger ? -1 : 1
    const type = left.sourceType.localeCompare(right.sourceType)
    if (type !== 0) return type
    return left.sourceId.localeCompare(right.sourceId)
  })
}

export function summarizeStatement(entries: ShopStatementEntry[]): ShopStatementSummary {
  const sumBill = (predicate: (row: ShopStatementEntry) => boolean) =>
    entries
      .filter(predicate)
      .reduce((total, row) => total + (asNumber(row.billAmount.amount) ?? 0), 0)

  const sumReceived = (predicate: (row: ShopStatementEntry) => boolean) =>
    entries
      .filter(predicate)
      .reduce((total, row) => total + (asNumber(row.amountReceived.amount) ?? 0), 0)

  const invoiceRows = entries.filter((row) => row.sourceType === "invoice_note")
  const creditRows = entries.filter((row) => row.sourceType === "credit_adjustment")
  const debitRows = entries.filter((row) => row.sourceType === "debit_note")
  const paymentRows = entries.filter((row) => row.sourceType === "payment_receipt")

  const postedInvoices = invoiceRows.filter(
    (row) => row.onLedger || row.status === "reviewed" || row.status === "invoice_note_reviewed",
  )
  const submittedRows = invoiceRows.filter((row) => row.status === "submitted")
  const draftRows = invoiceRows.filter((row) => row.status === "draft")

  const lastLedgerBalance = [...entries]
    .reverse()
    .find((row) => row.onLedger && row.runningBalance.available)

  return {
    invoiceNoteCount: invoiceRows.length,
    deliveryNoteCount: entries.filter((row) => row.sourceType === "delivery_note").length,
    creditAdjustmentCount: creditRows.length,
    debitNoteCount: debitRows.length,
    paymentReceiptCount: paymentRows.length,
    reviewedNoteTotal: billedMoney(
      postedInvoices.length ? sumBill((row) => postedInvoices.includes(row)) : null,
    ),
    submittedNoteTotal: billedMoney(
      submittedRows.length ? sumBill((row) => row.status === "submitted") : null,
    ),
    draftNoteTotal: billedMoney(
      draftRows.length ? sumBill((row) => row.status === "draft") : null,
    ),
    creditAdjustmentPreviewTotal: billedMoney(
      creditRows.length
        ? creditRows.reduce(
            (total, row) => total + Math.abs(asNumber(row.billAmount.amount) ?? 0),
            0,
          )
        : null,
    ),
    debitNoteTotal: billedMoney(
      debitRows.length
        ? debitRows.reduce((total, row) => total + (asNumber(row.billAmount.amount) ?? 0), 0)
        : null,
    ),
    amountReceived: billedMoney(
      paymentRows.length ? sumReceived((row) => row.sourceType === "payment_receipt") : null,
    ),
    outstanding: lastLedgerBalance?.runningBalance ?? unavailableMoney(),
  }
}

export function invoiceNoteParticulars() {
  return "Invoice note (not a tax invoice)"
}

export function creditAdjustmentParticulars() {
  return "Credit adjustment preview (not a GST credit note)"
}

export function debitNoteParticulars() {
  return "Debit note (shop return)"
}

export function deliveryNoteParticulars() {
  return "Delivery note"
}

export function deliveredOrderParticulars() {
  return "Delivered order"
}

export function paymentParticulars(method?: string | null) {
  const cleaned = method?.trim()
  return cleaned ? `Cash received (${cleaned})` : "Cash received"
}

export function invoiceNoteStatusLabel(status: string) {
  if (status === "draft") return "Draft — not yet on ledger"
  if (status === "submitted") return "Submitted — not yet on ledger"
  if (status === "reviewed" || status === "invoice_note_reviewed") {
    return "Posted to shop ledger"
  }
  if (status === "cancelled") return "Cancelled"
  return status
}

/** Credit-adjustment rows stay labelled as previews, never GST credit notes. */
export function creditAdjustmentStatusLabel(status: string) {
  if (status === "preview") return "Prepared — not yet on ledger"
  if (status === "blocked") return "Blocked — not yet on ledger"
  if (status === "approved" || status === "credit_adjustment_approved") {
    return "Posted credit adjustment (not GST CN)"
  }
  if (status === "rejected") return "Rejected"
  return status
}

export function debitNoteStatusLabel(status: string) {
  if (status === "draft") return "Draft debit note — not yet on ledger"
  if (status === "issued" || status === "debit_note_issued") return "Posted debit note"
  if (status === "cancelled") return "Cancelled"
  return status
}

export function paymentStatusLabel() {
  return "Cash received"
}

/** Cutover flags stay off. This module must not flip them. */
export function shopStatementFlagsUnchanged() {
  return SHORT_SHIPMENT_OPERATIONAL === false
}

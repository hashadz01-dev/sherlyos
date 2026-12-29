/**
 * Invoice-note workflow rules.
 * The printed bill is the tax invoice. The official number comes from Tally.
 */

export const invoiceNoteStatuses = [
  "draft",
  "submitted",
  "reviewed",
  "cancelled",
] as const

export type InvoiceNoteStatus = (typeof invoiceNoteStatuses)[number]

export const invoiceNoteStatusLabel: Record<InvoiceNoteStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  reviewed: "Reviewed",
  cancelled: "Cancelled",
}

export const invoiceNoteStatusTone: Record<
  InvoiceNoteStatus,
  "neutral" | "info" | "success" | "warning" | "danger"
> = {
  draft: "neutral",
  submitted: "warning",
  reviewed: "info",
  cancelled: "danger",
}

export const invoiceNavPermissions = [
  "invoice_notes.prepare",
  "invoices.review",
  "operations.monitor",
] as const

export const invoicePreparePermissions = ["invoice_notes.prepare"] as const
export const invoiceReviewPermissions = ["invoices.review"] as const

/** Queue of posted dispatches that still need a tax invoice. */
export const INVOICE_AWAITING_QUEUE_TITLE = "Confirmed dispatches awaiting invoice note"

export const invoiceEligibleDispatchStatusLabel: Record<string, string> = {
  dispatched: "Dispatched",
  in_transit: "In transit",
  delivered: "Delivered",
  exception: "Exception",
}

/**
 * Accounts reviews drafts; Store Keeper prepares them. Both roles need to
 * see the confirmed order here or Invoice notes looks empty after delivery.
 */
export function invoiceAwaitingQueueCopy(canPrepare: boolean) {
  if (canPrepare) {
    return {
      title: "Prepare from confirmed dispatch",
      description:
        "Quantity is the posted DISPATCH consume, not the delivery-note ordered quantity.",
    }
  }
  return {
    title: INVOICE_AWAITING_QUEUE_TITLE,
    description:
      "These confirmed orders are waiting for a Store Keeper to prepare the tax invoice.",
  }
}

/**
 * Awaiting dispatches have no invoice-note status yet. Draft / Submitted /
 * Reviewed / Cancelled must not keep listing SO rows that are only waiting.
 */
/**
 * Stable send key for one invoice note. The ledger rejects keys longer than 80
 * characters, so the note id is not combined with a second UUID.
 */
export function driverCopyIdempotencyKey(noteId: string) {
  return `driver-copy-${noteId}`
}

/** Operator text when a confirmed dispatch cannot be invoiced without a catalog price. */
export function missingSellingPriceMessage(products: string[] | null | undefined) {
  if (!products || products.length === 0) return null
  return `Selling price is missing for ${products.join(", ")}. Accounts must add the piece price before Prepare invoice.`
}

export function shouldShowInvoiceAwaitingQueue(statusFilter: string) {
  return statusFilter === "all"
}

/** Empty drafts list. Keep the awaiting queue visible only on All statuses. */
export function invoiceNotesEmptyCopy(
  hasAwaitingDispatch: boolean,
  statusFilter = "all",
) {
  if (hasAwaitingDispatch && shouldShowInvoiceAwaitingQueue(statusFilter)) {
    return {
      title: "No invoices yet",
      description:
        "The confirmed order is listed above. The tax invoice appears here after a Store Keeper prepares it.",
    }
  }
  if (isInvoiceNoteStatus(statusFilter)) {
    return {
      title: "No invoice notes",
      description: `No ${invoiceNoteStatusLabel[statusFilter].toLowerCase()} invoice notes.`,
    }
  }
  return {
    title: "No invoice notes",
    description:
      "Invoices appear here after a Store Keeper prepares one from a confirmed dispatch.",
  }
}
export const creditAdjustmentNavPermissions = ["invoices.review"] as const
/** Accounts Debit Notes for verified shop returns (same permission as invoice review). */
export const debitNoteNavPermissions = ["invoices.review"] as const

export const debitNoteStatuses = ["draft", "issued", "cancelled"] as const
export type DebitNoteStatusLabel = (typeof debitNoteStatuses)[number]

export const debitNoteStatusLabel: Record<DebitNoteStatusLabel, string> = {
  draft: "Draft",
  issued: "Issued",
  cancelled: "Cancelled",
}

export const debitNoteStatusTone: Record<
  DebitNoteStatusLabel,
  "info" | "success" | "neutral" | "warning" | "danger"
> = {
  draft: "info",
  issued: "success",
  cancelled: "neutral",
}

export function isDebitNoteStatus(value: string): value is DebitNoteStatusLabel {
  return (debitNoteStatuses as readonly string[]).includes(value)
}
export const priceNavPermissions = [
  "products.price.manage",
  "products.price.read",
] as const

export const INVOICE_DRAFT_WATERMARK = "DRAFT INVOICE NOTE — NOT A TAX INVOICE"
/** Our copy lacks the signed government QR, so it must not pass as the e-invoice. */
export const TALLY_E_INVOICE_WATERMARK = "REFERENCE COPY — USE THE TALLY E-INVOICE"
export const INVOICE_PREVIEW_WATERMARK = "DRAFT INVOICE PREVIEW — NOT A TAX INVOICE"
export const INVOICE_NO_LEGAL_SEAL = "NO LEGAL SEAL — DRAFT ONLY"
export const TAX_PREVIEW_WATERMARK = "TAX CALCULATION PREVIEW — NOT A TAX INVOICE"
export const CREDIT_ADJUSTMENT_WATERMARK =
  "CREDIT ADJUSTMENT PREVIEW — NOT A GST CREDIT NOTE"

export const creditAdjustmentStatuses = [
  "preview",
  "blocked",
  "approved",
  "rejected",
] as const

export type CreditAdjustmentStatus = (typeof creditAdjustmentStatuses)[number]

export const creditAdjustmentStatusLabel: Record<CreditAdjustmentStatus, string> = {
  preview: "Prepared",
  blocked: "Blocked",
  approved: "Approved (internal)",
  rejected: "Rejected",
}

export const creditAdjustmentStatusTone: Record<
  CreditAdjustmentStatus,
  "neutral" | "info" | "success" | "warning" | "danger"
> = {
  preview: "info",
  blocked: "warning",
  approved: "success",
  rejected: "danger",
}

export function isCreditAdjustmentStatus(value: string): value is CreditAdjustmentStatus {
  return (creditAdjustmentStatuses as readonly string[]).includes(value)
}

/** Accounts review reason. Backend still enforces 1–500 trimmed characters. */
export function isValidCreditAdjustmentReviewReason(value: string) {
  const cleaned = value.trim()
  return cleaned.length >= 1 && cleaned.length <= 500
}

/**
 * Hard D.2 blockers. Completing configuration or reserving a foundation
 * snapshot cannot remove these until a later owner-approved issuance phase.
 */
export const STATUTORY_ISSUANCE_HARD_BLOCKERS = [
  "finalize_rpc_disabled",
  "statutory_issuance_disabled",
  "legal_numbering_allocation_disabled",
  "tax_preview_is_not_a_tax_invoice",
] as const

/** Printable handover copies. RPC still accepts recipient/transporter as driver aliases. */
export const invoiceHandoverCopies = ["driver", "accounts"] as const
export type InvoiceHandoverCopy = (typeof invoiceHandoverCopies)[number]

export const invoicePreviewCopies = [
  "driver",
  "accounts",
  "recipient",
  "transporter",
] as const
export type InvoicePreviewCopy = (typeof invoicePreviewCopies)[number]

export const invoicePreviewCopyLabel: Record<InvoicePreviewCopy, string> = {
  driver: "Driver / delivery handover",
  accounts: "Accounts / financial preview",
  recipient: "Recipient copy",
  transporter: "Transporter / driver copy",
}

export const invoiceAccountsPreviewPermissions = [
  "invoice_notes.prepare",
  "invoices.review",
] as const

export function isInvoiceHandoverCopy(value: string): value is InvoiceHandoverCopy {
  return (invoiceHandoverCopies as readonly string[]).includes(value)
}

export function isDriverHandoverCopy(copy: InvoicePreviewCopy) {
  return copy === "driver" || copy === "recipient" || copy === "transporter"
}

export function isInvoiceNoteStatus(value: string): value is InvoiceNoteStatus {
  return (invoiceNoteStatuses as readonly string[]).includes(value)
}

/** INR display. Amounts stay NUMERIC on the server; this is presentation only. */
export function formatInr(amount: number | string | null | undefined) {
  const value = typeof amount === "number" ? amount : Number(amount ?? 0)
  if (!Number.isFinite(value)) return "—"
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function invoiceEventLabel(eventType: string) {
  if (eventType === "prepared") return "Draft prepared"
  if (eventType === "submitted") return "Submitted for review"
  if (eventType === "reviewed") return "Reviewed by Accounts"
  if (eventType === "cancelled") return "Cancelled"
  if (eventType === "approved") return "Approved for internal reconciliation"
  if (eventType === "rejected") return "Rejected"
  if (eventType === "previewed") return "Preview opened"
  return eventType
}

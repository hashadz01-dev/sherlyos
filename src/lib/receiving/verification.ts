import type { ReceiptSummary } from "@/lib/receiving/api"

/**
 * Stock receiving is one sidebar window with two in-page sections:
 * verification inbox and received-order details.
 * Daily crate counts stay on /stock-verification.
 */
export type ReceivingPanel = "verification" | "details"

export function isAwaitingReceiptVerification(status: string) {
  return status === "submitted" || status === "held"
}

export function awaitingReceiptVerification(rows: ReceiptSummary[]) {
  return rows.filter((row) => isAwaitingReceiptVerification(row.status))
}

/** Verification lists submitted, held, posted, and cancelled — not drafts. */
export function isReceivingVerificationRecord(status: string) {
  return status !== "draft"
}

export function receivingVerificationRows(
  rows: ReceiptSummary[],
  status: string,
) {
  return rows.filter((row) => {
    if (!isReceivingVerificationRecord(row.status)) return false
    if (status !== "all" && row.status !== status) return false
    return true
  })
}

export function receivingVerificationEmptyCopy(status: string) {
  if (status === "submitted") {
    return {
      title: "No submitted receipts",
      description:
        "Store Keeper submissions appear here for Godown Manager review. Verifying posts accepted cartons.",
    }
  }
  if (status === "held") {
    return {
      title: "No held receipts",
      description:
        "Receipts returned for correction appear here until the store keeper resubmits.",
    }
  }
  if (status === "posted") {
    return {
      title: "No posted receipts",
      description: "Verified receipts stay here after accepted cartons are posted.",
    }
  }
  return {
    title: "No receipts awaiting verification",
    description:
      "Submitted, held, and previously verified receipts appear here. Drafts stay under Received order details.",
  }
}

/** One receipt detail path for both Receiving sections. */
export function receiptRecordPath(receiptId: string) {
  return `/receiving/${receiptId}`
}

export const receiptStatuses = [
  "draft",
  "submitted",
  "held",
  "posted",
  "cancelled",
] as const

export type ReceiptStatus = (typeof receiptStatuses)[number]

/** Private bucket limits for stock-receipt-receiving-proofs. */
export const receiptReceivingProofMaxBytes = 10 * 1024 * 1024
export const receiptReceivingProofMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const
export const receiptReceivingProofMaxCount = 5

export function isSupportedReceiptReceivingProofMime(mime: string) {
  return (receiptReceivingProofMimeTypes as readonly string[]).includes(mime)
}

/** Proofs can change while the receipt is still open for receiving work. */
export function canEditReceiptReceivingProofs(status: ReceiptStatus) {
  return status === "draft" || status === "submitted" || status === "held"
}

/** Submit and verify require at least one finalized receiving proof image. */
export function receiptHasRequiredReceivingProof(
  proofs: Array<{ finalized: boolean }> | null | undefined,
) {
  return (proofs ?? []).some((row) => row.finalized)
}

export type ReceiptLineInput = {
  documentCases: number
  countedCases: number
  damagedCases: number
}

export function normalizeDocumentReference(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase()
}

export function acceptedCases(countedCases: number, damagedCases: number) {
  return countedCases - damagedCases
}

export function receiptTotals(lines: ReceiptLineInput[]) {
  return lines.reduce<ReceiptLineInput & { acceptedCases: number }>(
    (totals, line) => ({
      documentCases: totals.documentCases + line.documentCases,
      countedCases: totals.countedCases + line.countedCases,
      damagedCases: totals.damagedCases + line.damagedCases,
      acceptedCases:
        totals.acceptedCases + acceptedCases(line.countedCases, line.damagedCases),
    }),
    { documentCases: 0, countedCases: 0, damagedCases: 0, acceptedCases: 0 },
  )
}

export function receiptActions(input: {
  status: ReceiptStatus
  isCreator: boolean
  canExecute: boolean
  canVerify: boolean
}) {
  const open = input.status === "draft" || input.status === "submitted" || input.status === "held"
  return {
    canEdit: input.canExecute && input.isCreator && input.status === "draft",
    canSubmit: input.canExecute && input.isCreator && input.status === "draft",
    canCancelOwn: input.canExecute && input.isCreator && input.status === "draft",
    canHold: input.canVerify && (input.status === "draft" || input.status === "submitted"),
    canRelease:
      input.status === "held" &&
      (input.canVerify || (input.canExecute && input.isCreator)),
    canVerify: input.canVerify && input.status === "submitted",
    canCancelAsManager: input.canVerify && open,
  }
}

/**
 * Dual-write lot save fail-closes until the SKU is expiry_controlled or
 * non_expiring. Zero-accepted lines do not need a policy.
 */
export function receiptLineNeedsExpiryClassification(
  expiryPolicy: string | null | undefined,
  acceptedCases: number,
) {
  return (
    acceptedCases > 0 &&
    expiryPolicy !== "expiry_controlled" &&
    expiryPolicy !== "non_expiring"
  )
}

export function receivingErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    if (error.message.includes("product expiry policy is unclassified")) {
      return "Classify this product as expiry-controlled or non-expiring before saving lots."
    }
    if (error.message.includes("receiving proof is required")) {
      return "Attach at least one receiving proof photo before continuing."
    }
    return error.message
  }
  return "The receipt could not be saved."
}

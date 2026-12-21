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

/** Store Keeper attaches proofs on a draft, or after Accounts rejects it. */
export function canEditReceiptReceivingProofs(status: ReceiptStatus) {
  return status === "draft" || status === "held"
}

/** Lot cases are entered by the creating Store Keeper before submit. */
export function canEditReceiptLotAttributions(input: {
  dualWrite: boolean
  status: ReceiptStatus
  isCreator: boolean
  canExecute: boolean
}) {
  return (
    input.dualWrite &&
    input.status === "draft" &&
    input.isCreator &&
    input.canExecute
  )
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
    // Accounts posts accepted cases. The Store Keeper who created the receipt cannot verify it.
    canVerify: input.canVerify && input.status === "submitted" && !input.isCreator,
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
    if (error.message.includes("product does not belong to this supplier")) {
      return "Choose products from the selected supplier."
    }
    if (error.message.includes("receipt creator cannot verify")) {
      return "The person who entered this receipt cannot verify it. Accounts must post accepted cases."
    }
    if (error.message.includes("requires lot attributions")) {
      return "Save lot attributions totaling accepted cases before continuing."
    }
    return error.message
  }
  return "The receipt could not be saved."
}

/**
 * Receipt product pickers show only the chosen supplier's SKUs.
 * Linked refill receipts also stay inside the approved request lines.
 */
export function productsForReceivingSupplier<
  T extends { id: string; supplier_id?: string | null },
>(
  products: T[],
  supplierId: string,
  linkedProductIds?: Set<string>,
) {
  if (!supplierId) return []
  return products.filter((product) => {
    if (product.supplier_id !== supplierId) return false
    if (linkedProductIds && !linkedProductIds.has(product.id)) return false
    return true
  })
}

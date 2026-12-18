export type ReceiptLineDraft = {
  key: string
  productId: string
  zoneId: string
  crateId: string
  documentCases: string
  countedCases: string
  damagedCases: string
  /** INR purchase cost of one billed piece for this receive. */
  buyingPricePerPiece: string
  /** INR sell price of one billed piece for this receive. */
  sellingPricePerPiece: string
}

export type ReceiptDraft = {
  godownId: string
  supplierId: string
  /** Optional approved refill request. Empty string means unlinked receiving. */
  refillRequestId: string
  documentReference: string
  receivedDate: string
  notes: string
  lines: ReceiptLineDraft[]
}

export function emptyReceiptLine(): ReceiptLineDraft {
  return {
    key: crypto.randomUUID(),
    productId: "",
    zoneId: "",
    crateId: "",
    documentCases: "0",
    countedCases: "0",
    damagedCases: "0",
    buyingPricePerPiece: "",
    sellingPricePerPiece: "",
  }
}

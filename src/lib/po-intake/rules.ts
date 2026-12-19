/** Labels and permission for the purchase-order intake screens. */

export const PO_INTAKE_REVIEW_PERMISSION = "po_intake.review"

export const poIntakeNavPermissions = ["emails.inbox.read"] as const

export function poStatusLabel(status: string) {
  switch (status) {
    case "extracting":
      return "Reading"
    case "extracted":
      return "Needs review"
    case "failed":
      return "Failed"
    case "not_po":
      return "Not a PO"
    case "unreadable":
      return "Unreadable"
    case "converted":
      return "Converted"
    case "rejected":
      return "Rejected"
    default:
      return status
  }
}

export function poStatusTone(status: string) {
  if (status === "converted") return "success" as const
  if (status === "extracted") return "warning" as const
  if (status === "failed" || status === "unreadable" || status === "rejected") return "danger" as const
  if (status === "not_po") return "neutral" as const
  return "info" as const
}

/**
 * Gemini returns Google's billing paragraph when the AI Studio prepay wallet is empty.
 * The inbox shows the action to take instead of that paragraph.
 */
export function poExtractErrorMessage(message: string) {
  if (/prepayment credits are depleted/i.test(message)) {
    return "Gemini could not read the purchase order because the AI Studio prepay credits are used up. Add credits at https://aistudio.google.com/billing, then refresh Purchase orders."
  }
  return message
}

/** PDF, photo, spreadsheet, Word, and text files can be read without a paid model. */
export function canExtractAttachment(mimeType: string, filename: string) {
  const mime = mimeType.toLowerCase()
  if (
    [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
      "text/plain",
      "text/csv",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ].includes(mime)
  ) {
    return true
  }
  return /\.(pdf|jpe?g|png|webp|txt|csv|xlsx?|docx)$/i.test(filename)
}

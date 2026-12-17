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

/** PDF, JPEG, PNG, and WebP can be sent to Gemini. */
export function canExtractAttachment(mimeType: string, filename: string) {
  const mime = mimeType.toLowerCase()
  if (["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)) return true
  return /\.(pdf|jpe?g|png|webp)$/i.test(filename)
}

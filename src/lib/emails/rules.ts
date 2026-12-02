/** Ops inbox permission + review statuses for inbound company email. */

export const EMAIL_INBOX_READ_PERMISSION = "emails.inbox.read"

export const emailInboxNavPermissions = [EMAIL_INBOX_READ_PERMISSION] as const

export const inboundEmailReviewStatuses = ["new", "reviewed", "ignored"] as const
export type InboundEmailReviewStatus = (typeof inboundEmailReviewStatuses)[number]

export const inboundEmailReviewLabels: Record<InboundEmailReviewStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  ignored: "Ignored",
}

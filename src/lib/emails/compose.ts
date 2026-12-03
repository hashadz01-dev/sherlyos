/**
 * Draft rules for the Email inbox compose window.
 * Pure helpers (no React, no network) so the prefill and validation rules are unit tested.
 */
import { parseRecipients } from "@/lib/emails/format"

export type ComposeDraft = {
  to: string
  cc: string
  subject: string
  text: string
}

/** A supplier as the Restock view needs it. Email is optional in the supplier master. */
export type RestockSupplier = {
  id: string
  name: string
  email: string | null
  is_active: boolean
}

export const EMPTY_DRAFT: ComposeDraft = { to: "", cc: "", subject: "", text: "" }

/** Mirrors the Edge Function limits, so a too-large mail is refused before anything uploads. */
export const MAX_ATTACHMENT_BYTES = 10_000_000
export const MAX_ATTACHMENTS = 10
export const MAX_RECIPIENTS = 20

/**
 * Draft for writing to a supplier. The address comes only from the supplier record:
 * when the supplier has no email, To stays empty and nothing is guessed.
 */
export function draftForSupplier(supplier: Pick<RestockSupplier, "email">): ComposeDraft {
  return { ...EMPTY_DRAFT, to: supplier.email?.trim() ?? "" }
}

/** True when the user has typed or attached something beyond the starting draft. */
export function isDraftDirty(initial: ComposeDraft, current: ComposeDraft, attachmentCount: number) {
  return (
    attachmentCount > 0 ||
    initial.to !== current.to ||
    initial.cc !== current.cc ||
    initial.subject !== current.subject ||
    initial.text !== current.text
  )
}

/** The first problem that stops the draft from being sent, or null when it can go. */
export function validateDraft(
  draft: ComposeDraft,
  attachments: { size: number }[],
): string | null {
  const to = parseRecipients(draft.to)
  const cc = parseRecipients(draft.cc)
  if (to.invalid.length > 0 || cc.invalid.length > 0) {
    return `These addresses are not valid: ${[...to.invalid, ...cc.invalid].slice(0, 3).join(", ")}`
  }
  if (to.valid.length === 0) return "Add at least one recipient in To."
  if (to.valid.length + cc.valid.length > MAX_RECIPIENTS) {
    return `A message can have at most ${MAX_RECIPIENTS} recipients.`
  }
  if (!draft.subject.trim() && !draft.text.trim()) {
    return "Write a subject or a message before sending."
  }
  if (attachments.length > MAX_ATTACHMENTS) return `Attach at most ${MAX_ATTACHMENTS} files.`
  const total = attachments.reduce((sum, file) => sum + file.size, 0)
  if (total > MAX_ATTACHMENT_BYTES) {
    return `Attachments are too large. Keep the total under ${Math.floor(MAX_ATTACHMENT_BYTES / 1_000_000)} MB.`
  }
  return null
}

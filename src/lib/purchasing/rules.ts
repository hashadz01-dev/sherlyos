/**
 * Purchasing & Cost (M9.1) rules shared by navigation, routes and screens.
 * Permission codes, statuses and priorities must match
 * `supabase/migrations/20261203120000_m9_1_purchasing_foundation.sql`.
 * The database enforces every rule here again. These helpers only shape the screens.
 */

/** Sidebar group name. Recurring Costs is implemented but hidden from the sidebar for now. */
export const PURCHASING_GROUP = "Purchasing & Cost" as const

/** Permission codes granted by the M9.1 migration. */
export const purchasingPermissions = {
  access: "purchasing.access",
  ticketCreate: "purchasing.ticket.create",
  ticketReadAll: "purchasing.ticket.read_all",
  ticketFulfil: "purchasing.ticket.fulfil",
  scopeOffice: "purchasing.scope.office",
  approve: "purchasing.approve",
  expenseRecord: "purchasing.expense.record",
  paymentRecord: "purchasing.payment.record",
  expenseVerify: "purchasing.expense.verify",
  pettyCashRequest: "purchasing.pettycash.request",
  pettyCashManage: "purchasing.pettycash.manage",
  pettyCashReview: "purchasing.pettycash.review",
  recurringRead: "purchasing.recurring.read",
  recurringManage: "purchasing.recurring.manage",
  categoryManage: "purchasing.category.manage",
  reportRead: "purchasing.report.read",
  reportGodown: "purchasing.report.godown",
} as const

/** Overview and Tickets open for anyone with module access. */
export const purchasingNavPermissions = [purchasingPermissions.access] as const

/** Approvals queue is for people who can decide requests. */
export const purchasingApprovalPermissions = [purchasingPermissions.approve] as const

/** Petty Cash opens for requesters, managers and reviewers. */
export const pettyCashNavPermissions = [
  purchasingPermissions.pettyCashRequest,
  purchasingPermissions.pettyCashManage,
  purchasingPermissions.pettyCashReview,
] as const

/** Recurring Costs opens for readers and managers. */
export const recurringNavPermissions = [
  purchasingPermissions.recurringRead,
  purchasingPermissions.recurringManage,
] as const

/** Ticket lifecycle. M9.1 moves tickets only through draft, submitted and cancelled. */
export const ticketStatuses = [
  "draft",
  "submitted",
  "under_review",
  "on_hold",
  "approved",
  "rejected",
  "in_progress",
  "expense_pending",
  "financial_verification_pending",
  "closed",
  "cancelled",
] as const

export type TicketStatus = (typeof ticketStatuses)[number]

export const ticketPriorities = ["low", "medium", "high", "critical"] as const

export type TicketPriority = (typeof ticketPriorities)[number]

export type TicketScope = "godown" | "office"

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger"

export const ticketStatusLabels: Record<TicketStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  on_hold: "On hold",
  approved: "Approved",
  rejected: "Rejected",
  in_progress: "In progress",
  expense_pending: "Expense pending",
  financial_verification_pending: "Verification pending",
  closed: "Closed",
  cancelled: "Cancelled",
}

export const ticketStatusTones: Record<TicketStatus, StatusTone> = {
  draft: "neutral",
  submitted: "info",
  under_review: "info",
  on_hold: "warning",
  approved: "success",
  rejected: "danger",
  in_progress: "info",
  expense_pending: "warning",
  financial_verification_pending: "warning",
  closed: "success",
  cancelled: "neutral",
}

export const ticketPriorityLabels: Record<TicketPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
}

export const ticketPriorityTones: Record<TicketPriority, StatusTone> = {
  low: "neutral",
  medium: "info",
  high: "warning",
  critical: "danger",
}

/** Board columns. Cancelled tickets stay in the list view only. */
export const kanbanColumns: { id: string; label: string; statuses: TicketStatus[] }[] = [
  { id: "draft", label: "Draft", statuses: ["draft"] },
  { id: "review", label: "Awaiting Admin", statuses: ["submitted", "under_review"] },
  { id: "hold", label: "On hold", statuses: ["on_hold"] },
  { id: "approved", label: "Approved", statuses: ["approved", "in_progress"] },
  {
    id: "money",
    label: "Expense and payment",
    statuses: ["expense_pending", "financial_verification_pending"],
  },
  { id: "done", label: "Closed or rejected", statuses: ["closed", "rejected"] },
]

/** Past-tense labels for timeline events written by the database. */
export const ticketEventLabels: Record<string, string> = {
  created: "Draft created",
  updated: "Draft edited",
  submitted: "Submitted for review",
  cancelled: "Cancelled",
  commented: "Comment added",
  attachment_added: "File attached",
  "decision.approve": "Approved",
  "decision.reject": "Rejected",
  "decision.hold": "Put on hold",
  "decision.unhold": "Taken off hold",
}

export function isTicketStatus(value: string): value is TicketStatus {
  return (ticketStatuses as readonly string[]).includes(value)
}

export function isTicketPriority(value: string): value is TicketPriority {
  return (ticketPriorities as readonly string[]).includes(value)
}

/** Unknown future statuses still render instead of breaking the screen. */
export function formatTicketStatus(status: string) {
  return isTicketStatus(status) ? ticketStatusLabels[status] : status
}

export function ticketStatusTone(status: string): StatusTone {
  return isTicketStatus(status) ? ticketStatusTones[status] : "neutral"
}

export function formatTicketPriority(priority: string) {
  return isTicketPriority(priority) ? ticketPriorityLabels[priority] : priority
}

export function ticketPriorityTone(priority: string): StatusTone {
  return isTicketPriority(priority) ? ticketPriorityTones[priority] : "neutral"
}

export function formatTicketEvent(action: string) {
  return ticketEventLabels[action] ?? action
}

/** Allowed attachment types and size. The private bucket and the RPC enforce the same limits. */
export const ATTACHMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const

export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024

/** Returns a message when the file cannot be attached, otherwise null. */
export function validateAttachmentFile(file: { type: string; size: number }) {
  if (!(ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
    return "Attach a PDF, JPEG, PNG or WebP file."
  }
  if (file.size < 1) return "That file is empty."
  if (file.size > ATTACHMENT_MAX_BYTES) return "A file must be 10 MB or smaller."
  return null
}

/** Draft values the ticket form edits. Amounts stay as text until they are checked. */
export type TicketDraftItem = {
  description: string
  quantity: string
  unit: string
  estimatedUnitCost: string
}

export type TicketDraft = {
  title: string
  description: string
  categoryId: string
  subcategory: string
  scopeKind: TicketScope | ""
  branchId: string
  priority: TicketPriority
  isFinancial: boolean
  estimatedAmount: string
  justification: string
  requiredBy: string
  suggestedPayee: string
  items: TicketDraftItem[]
}

/** Field problems keyed by field so the form can place each message. */
export type TicketDraftErrors = Partial<Record<string, string>>

/**
 * Checks a draft before it is saved. The save RPC repeats these checks.
 * `forSubmit` adds the stricter checks the submit RPC applies.
 */
export function validateTicketDraft(
  draft: TicketDraft,
  forSubmit: boolean,
  parse: {
    amount: (value: string) => bigint | null
    quantity: (value: string) => bigint | null
  },
): TicketDraftErrors {
  const errors: TicketDraftErrors = {}

  if (draft.title.trim().length < 3) errors.title = "Enter a title of at least 3 characters."
  if (!draft.categoryId) errors.categoryId = "Choose a category."
  if (!draft.scopeKind) errors.scopeKind = "Choose where this is needed."
  if (draft.scopeKind === "godown" && !draft.branchId) errors.branchId = "Choose a godown."

  if (draft.isFinancial) {
    if (draft.estimatedAmount.trim() !== "") {
      const amount = parse.amount(draft.estimatedAmount)
      if (amount === null || amount < 0n) errors.estimatedAmount = "Enter an amount such as 1500.00."
    }
  } else if (draft.estimatedAmount.trim() !== "") {
    errors.estimatedAmount = "A non-financial ticket has no estimated expenditure."
  }

  draft.items.forEach((item, index) => {
    const key = (field: string) => `items.${index}.${field}`
    if (item.description.trim() === "") errors[key("description")] = "Describe the item."
    if (item.unit.trim() === "") errors[key("unit")] = "Enter a unit."
    const quantity = parse.quantity(item.quantity)
    if (quantity === null || quantity <= 0n) errors[key("quantity")] = "Quantity must be more than zero."
    if (item.estimatedUnitCost.trim() !== "") {
      if (!draft.isFinancial) {
        errors[key("estimatedUnitCost")] = "A non-financial ticket cannot carry item costs."
      } else {
        const cost = parse.amount(item.estimatedUnitCost)
        if (cost === null || cost < 0n) errors[key("estimatedUnitCost")] = "Enter a cost such as 100.00."
      }
    }
  })

  if (forSubmit) {
    // One Notes field now covers what used to be description plus justification.
    // Submit still needs at least 5 characters so the existing justification check can pass.
    if (ticketNotesText(draft.description, draft.justification).length < 5) {
      errors.description = "Add notes before submitting (at least 5 characters)."
    }
    if (draft.isFinancial) {
      const amount = parse.amount(draft.estimatedAmount)
      const hasCostedItems = draft.items.length > 0 && draft.items.every((i) => i.estimatedUnitCost.trim() !== "")
      if (!hasCostedItems && (amount === null || amount <= 0n)) {
        errors.estimatedAmount = "Enter an estimated expenditure above zero."
      }
    }
  }

  return errors
}

/** Joins older split request text into the single Notes field without dropping either part. */
export function ticketNotesText(description: string | null | undefined, justification: string | null | undefined) {
  const what = (description ?? "").trim()
  const why = (justification ?? "").trim()
  if (!what) return why
  if (!why || why === what) return what
  return `${what}\n\n${why}`
}

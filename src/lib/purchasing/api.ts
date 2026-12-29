import { callRpc } from "@/lib/masters/api"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { ticketNotesText, type TicketDraft } from "@/lib/purchasing/rules"

/** Private bucket created by the M9.1 migration. */
export const PURCHASING_BUCKET = "purchasing-cost-documents"

export type TicketCategory = {
  id: string
  code: string
  name: string
  is_active: boolean
}

export type TicketGodown = { id: string; code: string; name: string }

/** What the ticket form and filters need. */
export type TicketFormContext = {
  categories: TicketCategory[]
  godowns: TicketGodown[]
  can_create: boolean
  can_office: boolean
  can_manage_categories: boolean
  role_code: string | null
}

/** One row of the ticket list. Amounts are exact text, never numbers. */
export type TicketListItem = {
  id: string
  ticket_no: string
  title: string
  status: string
  priority: string
  category_id: string
  category_name: string
  subcategory: string | null
  scope_kind: "godown" | "office"
  branch_id: string | null
  branch_name: string | null
  branch_code: string | null
  requester_id: string
  requester_name: string | null
  requester_role_code: string
  assignee_id: string | null
  assignee_name: string | null
  is_financial: boolean
  estimated_amount: string | null
  approved_amount: string | null
  required_by: string | null
  submitted_at: string | null
  created_at: string
  updated_at: string
  version: number
  attachment_count: number
  comment_count: number
}

export type TicketList = {
  items: TicketListItem[]
  total: number
  page: number
  page_size: number
}

export type TicketView = "all" | "mine"

export type TicketFilters = {
  view: TicketView
  status: string
  priority: string
  categoryId: string
  branchId: string
  search: string
  createdFrom: string
  createdTo: string
  page: number
  pageSize: number
}

export const emptyTicketFilters: TicketFilters = {
  view: "all",
  status: "",
  priority: "",
  categoryId: "",
  branchId: "",
  search: "",
  createdFrom: "",
  createdTo: "",
  page: 1,
  pageSize: 25,
}

export type TicketDetailItem = {
  id: string
  line_no: number
  description: string
  quantity: string
  unit: string
  estimated_unit_cost: string | null
  estimated_total: string | null
}

export type TicketComment = {
  id: string
  body: string
  author_id: string
  author_name: string | null
  created_at: string
}

export type TicketAttachment = {
  id: string
  file_name: string
  mime_type: string
  size_bytes: number
  label: string | null
  storage_path: string
  uploaded_by: string
  uploader_name: string | null
  created_at: string
}

export type TicketEvent = {
  id: string
  action: string
  previous_status: string | null
  next_status: string | null
  reason: string | null
  version: number
  actor_id: string | null
  actor_name: string | null
  created_at: string
}

export type TicketHeader = Omit<TicketListItem, "attachment_count" | "comment_count"> & {
  description: string | null
  justification: string | null
  suggested_payee: string | null
  kind: string
  decision_notes?: string | null
  decided_at?: string | null
}

export type TicketCapabilities = {
  can_edit: boolean
  can_submit: boolean
  can_cancel: boolean
  can_comment: boolean
  can_attach: boolean
  can_approve?: boolean
  can_reject?: boolean
  can_hold?: boolean
  can_unhold?: boolean
}

export type TicketDetail = {
  ticket: TicketHeader
  items: TicketDetailItem[]
  comments: TicketComment[]
  attachments: TicketAttachment[]
  events: TicketEvent[]
  capabilities: TicketCapabilities
}

/** Result of saving a draft. */
export type SavedTicket = {
  id: string
  ticket_no: string
  status: string
  version: number
}

export function getTicketFormContext() {
  return callRpc<TicketFormContext>("pc_get_form_context", {})
}

/** Turns screen filters into the JSON the list RPC reads. Empty filters are left out. */
export function buildTicketFilterPayload(filters: TicketFilters) {
  const payload: Record<string, unknown> = {
    view: filters.view,
    page: filters.page,
    page_size: filters.pageSize,
  }
  if (filters.status) payload.status = filters.status
  if (filters.priority) payload.priority = filters.priority
  if (filters.categoryId) payload.category_id = filters.categoryId
  if (filters.branchId) payload.branch_id = filters.branchId
  if (filters.search.trim()) payload.search = filters.search.trim()
  if (filters.createdFrom) payload.created_from = filters.createdFrom
  if (filters.createdTo) payload.created_to = filters.createdTo
  return payload
}

export function listTickets(filters: TicketFilters) {
  return callRpc<TicketList>("pc_list_tickets", {
    p_filters: buildTicketFilterPayload(filters),
  })
}

export function getTicket(ticketId: string) {
  return callRpc<TicketDetail>("pc_get_ticket", { p_ticket_id: ticketId })
}

/** Turns the form draft into the payload `pc_save_ticket` reads. Blank optional fields become null. */
export function buildTicketPayload(draft: TicketDraft) {
  const blank = (value: string) => (value.trim() === "" ? null : value.trim())
  // Notes is stored on both columns: description holds the full text, and justification
  // still has to be at least 5 characters when the ticket is submitted. The justification
  // column tops out at 2000, so a longer note is copied only as far as that limit.
  const notes = blank(ticketNotesText(draft.description, draft.justification))
  const justification = notes && notes.length > 2000 ? notes.slice(0, 2000) : notes
  return {
    title: draft.title.trim(),
    description: notes,
    category_id: draft.categoryId,
    subcategory: blank(draft.subcategory),
    scope_kind: draft.scopeKind,
    branch_id: draft.scopeKind === "godown" ? draft.branchId : null,
    priority: draft.priority,
    is_financial: draft.isFinancial,
    estimated_amount: draft.isFinancial ? blank(draft.estimatedAmount) : null,
    justification,
    required_by: blank(draft.requiredBy),
    suggested_payee: blank(draft.suggestedPayee),
    items: draft.items.map((item) => ({
      description: item.description.trim(),
      quantity: item.quantity.trim(),
      unit: item.unit.trim(),
      estimated_unit_cost: draft.isFinancial ? blank(item.estimatedUnitCost) : null,
    })),
  }
}

/**
 * Creates a draft when `ticketId` is null, otherwise edits it.
 * The idempotency key makes a repeated create return the first ticket instead of a duplicate.
 */
export function saveTicket(input: {
  ticketId: string | null
  expectedVersion: number | null
  idempotencyKey: string | null
  draft: TicketDraft
}) {
  return callRpc<SavedTicket>("pc_save_ticket", {
    p_ticket_id: input.ticketId,
    p_expected_version: input.expectedVersion,
    p_idempotency_key: input.idempotencyKey,
    p_payload: buildTicketPayload(input.draft),
  })
}

export function submitTicket(ticketId: string, expectedVersion: number) {
  return callRpc<SavedTicket>("pc_submit_ticket", {
    p_ticket_id: ticketId,
    p_expected_version: expectedVersion,
  })
}

export function cancelTicket(ticketId: string, expectedVersion: number, reason: string) {
  return callRpc<SavedTicket>("pc_cancel_ticket", {
    p_ticket_id: ticketId,
    p_expected_version: expectedVersion,
    p_reason: reason,
  })
}

/** Admin approve / reject / hold / unhold. Never used on the requester's own request. */
export function decideTicket(input: {
  ticketId: string
  expectedVersion: number
  decision: "approve" | "reject" | "hold" | "unhold"
  approvedAmount?: string | null
  reason?: string | null
}) {
  return callRpc<SavedTicket & { approved_amount?: string | number | null }>("pc_decide_ticket", {
    p_ticket_id: input.ticketId,
    p_expected_version: input.expectedVersion,
    p_decision: input.decision,
    p_approved_amount: input.approvedAmount ?? null,
    p_reason: input.reason ?? null,
  })
}

export function addTicketComment(ticketId: string, body: string) {
  return callRpc<{ id: string }>("pc_add_ticket_comment", {
    p_ticket_id: ticketId,
    p_body: body,
  })
}

/** Add, rename or deactivate a category. Admin only. */
export function saveCategory(input: {
  categoryId: string | null
  name: string
  isActive: boolean
}) {
  return callRpc<TicketCategory>("pc_save_category", {
    p_category_id: input.categoryId,
    p_name: input.name,
    p_is_active: input.isActive,
  })
}

function storageClient() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  return supabase
}

/**
 * Attaches a file in three steps: reserve a server-chosen path, upload the bytes to the
 * private bucket, then finalize so the server confirms the object exists before listing it.
 */
export async function uploadTicketAttachment(input: {
  ticketId: string
  file: File
  label: string
}) {
  const reserved = await callRpc<{ id: string; bucket: string; path: string }>(
    "pc_create_ticket_attachment_upload",
    {
      p_ticket_id: input.ticketId,
      p_file_name: input.file.name,
      p_mime_type: input.file.type,
      p_size_bytes: input.file.size,
      p_label: input.label.trim() === "" ? null : input.label.trim(),
    },
  )
  const uploaded = await storageClient()
    .storage.from(reserved.bucket)
    .upload(reserved.path, input.file, { contentType: input.file.type, upsert: false })
  if (uploaded.error) {
    throw new Error(toUserRpcMessage(uploaded.error))
  }
  await callRpc<{ id: string }>("pc_finalize_ticket_attachment", {
    p_attachment_id: reserved.id,
  })
  return reserved.id
}

/** Short-lived link for viewing an attachment from the private bucket. */
export async function getAttachmentUrl(storagePath: string) {
  const signed = await storageClient()
    .storage.from(PURCHASING_BUCKET)
    .createSignedUrl(storagePath, 60)
  if (signed.error || !signed.data?.signedUrl) {
    throw new Error(signed.error?.message ?? "The file preview is unavailable.")
  }
  return signed.data.signedUrl
}

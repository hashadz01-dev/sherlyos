/**
 * Purchase-order intake client.
 * Extraction runs in the po-intake Edge Function. Review and order creation use RPCs.
 */
import { callRpc } from "@/lib/masters/api"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { getGmailAttachmentBlob, GmailInboxError } from "@/lib/emails/api"
import type { GmailAttachment } from "@/lib/emails/api"
import { readPurchaseOrderImage } from "@/lib/po-intake/ocr"

export type PoStatus =
  | "extracting"
  | "extracted"
  | "failed"
  | "not_po"
  | "unreadable"
  | "converted"
  | "rejected"

/** One analyzed line shown on the purchase-order queue. */
export type PoQueueLine = {
  line_no: number
  description: string
  quantity: number | null
  uom_raw: string | null
  rate: number | null
  amount: number | null
  product_name: string | null
}

export type PoQueueRow = {
  id: string
  filename: string
  status: PoStatus
  buyer_name: string | null
  buyer_gstin?: string | null
  shop_id: string | null
  shop_name: string | null
  po_number: string | null
  po_date: string | null
  delivery_date: string | null
  grand_total: number | null
  line_count: number
  matched_count: number
  flag_count: number
  order_id: string | null
  gmail_message_id: string
  created_at: string
  /** Present after get_po_queue returns the analyzed lines. */
  lines?: PoQueueLine[]
}

export type PoLine = {
  id: string
  line_no: number
  buyer_item_code: string | null
  ean: string | null
  hsn: string | null
  description: string
  quantity: number | null
  uom_raw: string | null
  units_per_pack: number | null
  rate: number | null
  amount: number | null
  product_id: string | null
  product_name: string | null
  match_method: string | null
  match_score: number | null
  requested_cases: number | null
  skip_reason: string | null
  suggestions: Array<{ id: string; name: string; score: number }>
}

export type PoFlag = {
  id: string
  line_id: string | null
  rule_code: string
  severity: "blocking" | "warning"
  message: string
}

export type PoDocument = {
  id: string
  filename: string
  mime_type: string
  storage_path: string
  status: PoStatus
  rejection_reason: string | null
  is_purchase_order: boolean | null
  legibility: string | null
  po_number: string | null
  po_date: string | null
  delivery_date: string | null
  expiry_date: string | null
  buyer_name: string | null
  buyer_gstin: string | null
  buyer_email: string | null
  shipping_address: string | null
  supplier_gstin: string | null
  grand_total: number | null
  shop_id: string | null
  shop_match_method: string | null
  gmail_message_id: string
  order_id: string | null
  version: number
  created_at: string
}

export type PoDetail = {
  document: PoDocument
  lines: PoLine[]
  flags: PoFlag[]
}

export type PoMessageLink = {
  id: string
  status: PoStatus
  filename: string
  gmail_attachment_id: string
  po_number: string | null
  buyer_name?: string | null
  order_id: string | null
}

async function invokePoIntake<T>(body: Record<string, unknown>): Promise<T> {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new GmailInboxError("Supabase is not configured.", "not_configured")
  const result = await supabase.functions.invoke("po-intake", { body })
  if (result.error) {
    let message = result.error.message || "Could not extract this purchase order."
    let code = "extract_error"
    const context = (result.error as { context?: Response }).context
    if (context) {
      const payload = (await context.json().catch(() => null)) as {
        error?: string
        code?: string
      } | null
      if (payload?.error) message = payload.error
      if (payload?.code) code = payload.code
    }
    throw new GmailInboxError(message, code)
  }
  const payload = result.data as ({ error?: string; code?: string } & T) | null
  if (!payload) throw new GmailInboxError("The extractor returned nothing.", "extract_error")
  if (payload.error) throw new GmailInboxError(payload.error, payload.code ?? "extract_error")
  return payload
}

export async function extractPoAttachment(input: {
  messageId: string
  attachment: GmailAttachment
  threadId?: string
  senderEmail?: string
  subject?: string
}) {
  const started = await invokePoIntake<PoDetail & { needsClientOcr?: boolean; documentId?: string }>({
    action: "extract",
    messageId: input.messageId,
    attachmentId: input.attachment.attachmentId,
    threadId: input.threadId ?? "",
    senderEmail: input.senderEmail ?? "",
    subject: input.subject ?? "",
    filename: input.attachment.filename,
    mimeType: input.attachment.mimeType,
  })
  // Photos are read on this computer. PDF and document text is already stored by the server.
  if (!started.needsClientOcr || !started.documentId) return started
  const image = await getGmailAttachmentBlob(input.messageId, input.attachment)
  const text = await readPurchaseOrderImage(image)
  return invokePoIntake<PoDetail>({
    action: "finish",
    documentId: started.documentId,
    text,
  })
}

export function listPoQueue(status: "open" | "rejected" | "converted" | "all" = "open") {
  return callRpc<PoQueueRow[]>("get_po_queue", { p_status: status })
}

export function listPoDocumentsForMessage(messageId: string) {
  return callRpc<PoMessageLink[]>("list_po_documents_for_message", { p_message_id: messageId })
}

/** Stored PO links for many inbox messages in one RPC. */
export async function listPoDocumentsForMessages(messageIds: string[]) {
  const ids = [...new Set(messageIds.filter(Boolean))]
  if (ids.length === 0) return {} as Record<string, PoMessageLink[]>
  try {
    return await callRpc<Record<string, PoMessageLink[]>>("list_po_documents_for_messages", {
      p_message_ids: ids,
    })
  } catch (error) {
    if (error instanceof Error && /not available on the connected database/i.test(error.message)) {
      const entries = await Promise.all(
        ids.map(async (id) => [id, await listPoDocumentsForMessage(id)] as const),
      )
      return Object.fromEntries(entries)
    }
    throw error
  }
}

export function getPoDocument(documentId: string) {
  return callRpc<PoDetail>("get_po_document", { p_document_id: documentId })
}

export function updatePoReview(input: {
  documentId: string
  expectedVersion: number
  shopId: string
  poNumber: string
  poDate: string
  deliveryDate: string
  expiryDate: string
  lines: Array<{
    id: string
    product_id: string
    requested_cases: number | null
    skip_reason: string | null
  }>
}) {
  return callRpc<PoDetail>("update_po_review", {
    p_document_id: input.documentId,
    p_expected_version: input.expectedVersion,
    p_header: {
      shop_id: input.shopId,
      po_number: input.poNumber,
      po_date: input.poDate,
      delivery_date: input.deliveryDate,
      expiry_date: input.expiryDate,
    },
    p_lines: input.lines,
  })
}

export function createOrderFromPo(documentId: string, expectedVersion: number) {
  return callRpc<{ order: { id: string } }>("create_order_from_po", {
    p_document_id: documentId,
    p_expected_version: expectedVersion,
  })
}

export function rejectPoDocument(documentId: string, reason: string) {
  return callRpc<PoDetail>("reject_po_document", {
    p_document_id: documentId,
    p_reason: reason,
  })
}

/** Short-lived preview link for the stored PO file. */
export async function getPoFileUrl(storagePath: string) {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")
  const signed = await supabase.storage.from("po-documents").createSignedUrl(storagePath, 120)
  if (signed.error || !signed.data?.signedUrl) {
    throw new Error(signed.error?.message ?? "The purchase order preview is unavailable.")
  }
  return signed.data.signedUrl
}

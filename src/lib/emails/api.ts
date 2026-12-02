/**
 * Inbound company email helpers for the ops inbox module.
 */
import { callRpc } from "@/lib/masters/api"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import type { InboundEmailReviewStatus } from "@/lib/emails/rules"

export type InboundEmailExtracted = {
  from?: string
  phones?: string[]
  looks_like_order_enquiry?: boolean
  subject_preview?: string
  keyword_hits?: string[]
}

export type InboundEmailRow = {
  id: string
  provider: string
  provider_email_id: string
  message_id: string | null
  direction: string
  from_address: string
  to_addresses: string[]
  cc_addresses: string[]
  subject: string | null
  text_body: string | null
  html_body: string | null
  received_at: string
  attachment_count: number
  attachments: unknown
  extracted: InboundEmailExtracted | null
  review_status: InboundEmailReviewStatus
  reviewed_by: string | null
  reviewed_at: string | null
  review_notes: string | null
}

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  return supabase
}

const INBOUND_EMAIL_COLUMNS =
  "id, provider, provider_email_id, message_id, direction, from_address, to_addresses, cc_addresses, subject, text_body, html_body, received_at, attachment_count, attachments, extracted, review_status, reviewed_by, reviewed_at, review_notes"

export async function listInboundEmails() {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("inbound_emails")
        .select(INBOUND_EMAIL_COLUMNS)
        .order("received_at", { ascending: false })
        .order("id")
        .range(from, to),
    )
    return rows as InboundEmailRow[]
  } catch (error) {
    throw new Error(
      toUserRpcMessage(error instanceof Error ? error : { message: String(error) }),
    )
  }
}

export async function getInboundEmail(id: string) {
  const result = await client()
    .from("inbound_emails")
    .select(INBOUND_EMAIL_COLUMNS)
    .eq("id", id)
    .maybeSingle()
  if (result.error) {
    throw new Error(toUserRpcMessage(result.error))
  }
  return result.data as InboundEmailRow | null
}

export async function reviewInboundEmail(input: {
  emailId: string
  reviewStatus: InboundEmailReviewStatus
  reviewNotes?: string
}) {
  return callRpc<InboundEmailRow>("review_inbound_email", {
    p_email_id: input.emailId,
    p_review_status: input.reviewStatus,
    p_review_notes: input.reviewNotes?.trim() || null,
  })
}

/**
 * Shop ledger document send helpers.
 * Manual email via Edge Function + Resend. WhatsApp is reserved for later.
 */
import { callRpc } from "@/lib/masters/api"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import type { StatementSourceType } from "@/lib/shops/rules"

export const SHOP_DOCUMENT_SEND_PERMISSION = "shops.document_send"

export const shopPreferredChannels = ["email", "whatsapp", "both"] as const
export type ShopPreferredChannel = (typeof shopPreferredChannels)[number]

export type ShopDocumentDispatchStatus =
  | "queued"
  | "sending"
  | "sent"
  | "failed"

export type ShopDocumentDispatch = {
  id: string
  shop_id: string
  source_type: "invoice_note" | "debit_note"
  source_id: string
  channel: "email" | "whatsapp"
  status: ShopDocumentDispatchStatus
  recipient: string | null
  subject: string | null
  reference_number: string | null
  error_message: string | null
  provider_message_id: string | null
  sent_at: string | null
  created_at: string
}

export type RequestShopDocumentSendResult = {
  id: string
  shop_id: string
  source_type: string
  source_id: string
  channel: string
  status: string
  recipient: string
  subject: string
  reference_number: string | null
  shop_name: string
}

/** Only reviewed invoice notes and issued debit notes are shopkeeper-sendable. */
export function canSendStatementDocument(
  sourceType: StatementSourceType,
  status: string,
) {
  if (sourceType === "invoice_note") return status === "reviewed"
  if (sourceType === "debit_note") return status === "issued"
  return false
}

export function dispatchStatusLabel(status: string) {
  if (status === "queued") return "Queued"
  if (status === "sending") return "Sending"
  if (status === "sent") return "Sent"
  if (status === "failed") return "Failed"
  return status
}

/** Latest attempt per source document for the ledger Send column. */
export function latestDispatchBySource(
  rows: ShopDocumentDispatch[],
): Map<string, ShopDocumentDispatch> {
  const map = new Map<string, ShopDocumentDispatch>()
  for (const row of rows) {
    const key = `${row.source_type}:${row.source_id}`
    if (!map.has(key)) map.set(key, row)
  }
  return map
}

export function requestShopDocumentSend(input: {
  shopId: string
  sourceType: "invoice_note" | "debit_note"
  sourceId: string
  channel?: "email"
}) {
  return callRpc<RequestShopDocumentSendResult>("request_shop_document_send", {
    p_shop_id: input.shopId,
    p_source_type: input.sourceType,
    p_source_id: input.sourceId,
    p_channel: input.channel ?? "email",
  })
}

export function listShopDocumentDispatches(shopId: string, limit = 100) {
  return callRpc<ShopDocumentDispatch[]>("list_shop_document_dispatches", {
    p_shop_id: shopId,
    p_limit: limit,
  })
}

/**
 * Queue then invoke the Resend Edge Function with an optional PDF attachment.
 */
export async function sendShopDocumentEmail(input: {
  shopId: string
  sourceType: "invoice_note" | "debit_note"
  sourceId: string
  pdfBase64?: string
  filename?: string
  htmlBody?: string
}) {
  const queued = await requestShopDocumentSend({
    shopId: input.shopId,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
  })

  const supabase = getSupabaseBrowserClient()
  if (!supabase) throw new Error("Supabase is not configured.")

  const result = await supabase.functions.invoke("send-shop-document", {
    body: {
      dispatchId: queued.id,
      pdfBase64: input.pdfBase64 ?? null,
      filename: input.filename ?? null,
      htmlBody: input.htmlBody ?? null,
    },
  })

  if (result.error) {
    const message =
      typeof result.error.message === "string" && result.error.message.trim()
        ? result.error.message
        : "Could not send the document email."
    throw new Error(message)
  }

  const payload = result.data as { error?: string; ok?: boolean } | null
  if (payload?.error) {
    throw new Error(payload.error)
  }

  return { queued, result: payload }
}

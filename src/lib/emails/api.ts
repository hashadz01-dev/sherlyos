/**
 * Gmail inbox client for the Operations email screen.
 * Reads and sends as jeffin@hashadz.com through the gmail-inbox Edge Function.
 * The Google credentials stay on the server.
 */
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { base64UrlToBytes } from "@/lib/emails/format"

/**
 * The server's decision on whether a message is an order request: a catalogue product with a quantity.
 * The rules live in supabase/functions/_shared/order-match.ts.
 */
export type OrderCheck = {
  isOrder: boolean
  products: Array<{
    id: string
    name: string
    sku: string
    /** Null when the product is named but no quantity sits next to it. */
    quantity: number | null
    unit: string | null
  }>
  /** The shop found in the mail, if any. Not required for a Yes. */
  shop: { id: string | null; name: string; inCatalogue: boolean } | null
  /** One short sentence saying why the answer is Yes or No. */
  reason: string
}

export type GmailInboxItem = {
  id: string
  threadId: string
  from: string
  to: string
  subject: string
  date: string | null
  snippet: string
  unread: boolean
  hasAttachments: boolean
  /** Null until the message has been checked; the screen then asks for the check separately. */
  orderCheck: OrderCheck | null
}

export type GmailInboxPage = {
  messages: GmailInboxItem[]
  nextPageToken: string | null
  resultSizeEstimate: number
}

export type GmailAttachment = {
  attachmentId: string
  filename: string
  mimeType: string
  size: number
  inline: boolean
}

export type GmailMessageDetail = {
  id: string
  threadId: string
  from: string
  to: string
  cc: string
  replyTo: string
  subject: string
  date: string | null
  unread: boolean
  snippet: string
  text: string
  html: string
  attachments: GmailAttachment[]
  /** Null only if the order check itself failed; the message still opens. */
  orderCheck: OrderCheck | null
}

/** Carries the Edge Function's stable error code so the screen can explain it. */
export class GmailInboxError extends Error {
  code: string
  constructor(message: string, code: string) {
    super(message)
    this.name = "GmailInboxError"
    this.code = code
  }
}

async function invokeGmail<T>(body: Record<string, unknown>): Promise<T> {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new GmailInboxError("Supabase is not configured.", "not_configured")
  }
  const result = await supabase.functions.invoke("gmail-inbox", { body })

  if (result.error) {
    let message = result.error.message || "Could not read the inbox."
    let code = "gmail_error"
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
  if (!payload) throw new GmailInboxError("The inbox returned nothing.", "gmail_error")
  if (payload.error) throw new GmailInboxError(payload.error, payload.code ?? "gmail_error")
  return payload
}

/**
 * One page of a mailbox label, newest first. `query` uses Gmail search syntax.
 * `label` is INBOX (default) for received mail or SENT for mail the company sent.
 */
export function listGmailInbox(input: {
  query?: string
  pageToken?: string
  label?: "INBOX" | "SENT"
}) {
  return invokeGmail<GmailInboxPage>({
    action: "list",
    query: input.query?.trim() || "",
    pageToken: input.pageToken || "",
    label: input.label ?? "INBOX",
  })
}

/**
 * Check messages for orders by reading their full text on the server (up to 12 per call).
 * It is separate from the list so the list can show first; results are cached on the server.
 */
export function classifyGmailMessages(messageIds: string[]) {
  return invokeGmail<{ checks: Record<string, OrderCheck> }>({
    action: "classify",
    messageIds,
  })
}

/** Every message in a conversation, sent and received, oldest first. Metadata only. */
export function getGmailThread(threadId: string) {
  return invokeGmail<{ messages: Array<Omit<GmailInboxItem, "orderCheck">> }>({
    action: "thread",
    threadId,
  })
}

export function getGmailMessage(messageId: string) {
  return invokeGmail<GmailMessageDetail>({ action: "message", messageId })
}

/** A file chosen in the compose window, already encoded for the Edge Function. */
export type ComposeAttachmentPayload = {
  filename: string
  mimeType: string
  /** Standard base64 of the file bytes. */
  data: string
}

export type SendGmailInput = {
  /** Comma, semicolon or new-line separated addresses; the server validates them again. */
  to: string
  cc?: string
  subject: string
  text: string
  attachments?: ComposeAttachmentPayload[]
}

/**
 * Send a plain-text mail from the company mailbox through Gmail.
 * Rejects with GmailInboxError; code "reauthorize_send" means sending was never approved on the token.
 */
export function sendGmailMessage(input: SendGmailInput) {
  return invokeGmail<{ sent: boolean; id: string; threadId: string }>({
    action: "send",
    to: input.to,
    cc: input.cc ?? "",
    subject: input.subject,
    text: input.text,
    attachments: input.attachments ?? [],
  })
}

/** Attachment bytes, used to read a purchase-order photo in the browser. */
export async function getGmailAttachmentBlob(messageId: string, attachment: GmailAttachment) {
  const result = await invokeGmail<{ data: string }>({
    action: "attachment",
    messageId,
    attachmentId: attachment.attachmentId,
  })
  return new Blob([base64UrlToBytes(result.data)], {
    type: attachment.mimeType || "application/octet-stream",
  })
}

/** Fetch an attachment and hand it to the browser as a file download. */
export async function downloadGmailAttachment(
  messageId: string,
  attachment: GmailAttachment,
) {
  const blob = await getGmailAttachmentBlob(messageId, attachment)
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = attachment.filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

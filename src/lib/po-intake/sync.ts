/**
 * Sync customer purchase-order mail into the PO queue.
 * The inbox list is live Gmail. Extraction stays in the po-intake Edge Function, which
 * stores the file and reads buyer, PO number, dates, lines, and totals.
 */
import { getGmailMessage, type GmailInboxItem } from "@/lib/emails/api"
import { parseSender } from "@/lib/emails/format"
import { looksLikePurchaseOrderMail } from "@/lib/po-intake/classify"
import {
  extractPoAttachment,
  listPoDocumentsForMessages,
  type PoMessageLink,
  type PoStatus,
} from "@/lib/po-intake/api"
import { canExtractAttachment } from "@/lib/po-intake/rules"

/** Statuses that already have a stored analysis. Failed files are retried. */
const SETTLED: ReadonlySet<PoStatus> = new Set([
  "extracted",
  "converted",
  "not_po",
  "unreadable",
  "rejected",
])

export type PoSyncResult = {
  /** Purchase-order messages found in the mail that was passed in. */
  candidates: number
  /** Attachments read during this run. */
  extracted: number
  /** Attachments already stored, so they were left alone. */
  skipped: number
  errors: string[]
}

/**
 * Open each purchase-order message, read its PDF or photo, and extract any file that is not stored yet.
 * Runs one attachment at a time so a burst of mail does not start several OCR reads together.
 */
export async function syncPurchaseOrdersFromMail(
  messages: Array<Pick<GmailInboxItem, "id" | "subject" | "snippet" | "hasAttachments" | "threadId" | "from">>,
): Promise<PoSyncResult> {
  const result: PoSyncResult = { candidates: 0, extracted: 0, skipped: 0, errors: [] }

  // Open Gmail once per candidate, then load every stored PO link in one RPC.
  const opened: Array<{
    item: (typeof messages)[number]
    message: Awaited<ReturnType<typeof getGmailMessage>>
  }> = []
  for (const item of messages) {
    const hinted = looksLikePurchaseOrderMail({
      subject: item.subject,
      snippet: item.snippet,
      hasAttachments: item.hasAttachments,
    })
    if (!hinted && !item.hasAttachments) continue
    try {
      opened.push({ item, message: await getGmailMessage(item.id) })
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : "Could not open a purchase-order email.")
    }
  }

  let linksByMessage: Record<string, PoMessageLink[]> = {}
  try {
    linksByMessage = await listPoDocumentsForMessages(opened.map((row) => row.item.id))
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : "Could not read stored purchase orders.")
  }

  for (const { item, message } of opened) {
    const attachmentNames = message.attachments.map((attachment) => attachment.filename)
    const isPo = looksLikePurchaseOrderMail({
      subject: message.subject,
      snippet: message.snippet,
      text: message.text,
      hasAttachments: message.attachments.length > 0,
      attachmentNames,
    })
    if (!isPo) continue
    result.candidates += 1

    const links = linksByMessage[item.id] ?? []

    const files = message.attachments.filter(
      (attachment) => !attachment.inline && canExtractAttachment(attachment.mimeType, attachment.filename),
    )
    if (files.length === 0) {
      result.errors.push(`${message.subject.trim() || "A purchase-order email"} has no PDF or photo to read.`)
      continue
    }

    for (const attachment of files) {
      const linked = links.find((link) => link.gmail_attachment_id === attachment.attachmentId)
      // A sideways photo can be stored as extracted with no buyer and no PO number. Read that file again.
      const unreadPhoto = linked?.status === "extracted" && !linked.po_number && !linked.buyer_name
      if (linked && SETTLED.has(linked.status) && !unreadPhoto) {
        result.skipped += 1
        continue
      }
      try {
        await extractPoAttachment({
          messageId: message.id,
          attachment,
          threadId: message.threadId,
          senderEmail: parseSender(message.from).address,
          subject: message.subject,
        })
        result.extracted += 1
      } catch (error) {
        result.errors.push(
          error instanceof Error ? error.message : `Could not read ${attachment.filename}.`,
        )
      }
    }
  }

  return result
}

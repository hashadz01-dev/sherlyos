/**
 * One Gmail message, laid out like Gmail's reading view.
 * The body appears as it was sent: HTML inside a sandboxed frame, or plain text with its line breaks.
 * Read-only. Nothing here changes the message in Gmail.
 */
import { useMemo } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, Download, ExternalLink, Paperclip, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  downloadGmailAttachment,
  getGmailMessage,
  getGmailThread,
  type GmailAttachment,
} from "@/lib/emails/api"
import {
  buildMailFrameDocument,
  escapeHtml,
  formatFileSize,
  formatFullDate,
  formatRecipients,
  parseSender,
} from "@/lib/emails/format"
import { notify } from "@/lib/utilities/notify"
import { MailFrame } from "@/features/emails/MailFrame"
import { ConversationStack } from "@/features/emails/ConversationStack"
import { extractPoAttachment, listPoDocumentsForMessage } from "@/lib/po-intake/api"
import { looksLikePurchaseOrderMail } from "@/lib/po-intake/classify"
import { canExtractAttachment, poExtractErrorMessage, poStatusLabel } from "@/lib/po-intake/rules"
import { syncPurchaseOrdersFromMail } from "@/lib/po-intake/sync"

export function EmailDetailPage() {
  const { emailId = "" } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const message = useQuery({
    queryKey: ["gmail-message", emailId],
    queryFn: () => getGmailMessage(emailId),
    enabled: Boolean(emailId),
    staleTime: 5 * 60_000,
    retry: false,
  })

  useDocumentTitle(message.data?.subject?.trim() || "Email")

  const download = useMutation({
    mutationFn: (attachment: GmailAttachment) =>
      downloadGmailAttachment(emailId, attachment),
    onError: (error: Error) => notify.error(error.message),
  })

  const extracts = useQuery({
    queryKey: ["po-message", emailId],
    queryFn: () => listPoDocumentsForMessage(emailId),
    enabled: Boolean(emailId),
  })

  const extract = useMutation({
    mutationFn: (attachment: GmailAttachment) =>
      extractPoAttachment({
        messageId: emailId,
        attachment,
        threadId: message.data?.threadId,
        senderEmail: message.data ? parseSender(message.data.from).address : "",
        subject: message.data?.subject,
      }),
    onSuccess: async (detail) => {
      await queryClient.invalidateQueries({ queryKey: ["po-message", emailId] })
      await queryClient.invalidateQueries({ queryKey: ["po-queue"] })
      navigate(`/po-intake/${detail.document.id}`)
    },
    onError: (error: Error) => notify.error(poExtractErrorMessage(error.message)),
  })

  const row = message.data

  // A purchase-order email is analyzed as soon as it is opened, so the purchase info is ready
  // without a separate Extract PO click. Other mail is left alone.
  const poMail = row
    ? looksLikePurchaseOrderMail({
        subject: row.subject,
        snippet: row.snippet,
        text: row.text,
        hasAttachments: row.attachments.length > 0,
        attachmentNames: row.attachments.map((attachment) => attachment.filename),
      })
    : false
  const autoExtract = useQuery({
    queryKey: ["po-auto-extract", emailId],
    enabled: Boolean(row) && extracts.isSuccess && poMail,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      if (!row) return null
      const synced = await syncPurchaseOrdersFromMail([
        {
          id: row.id,
          subject: row.subject,
          snippet: row.snippet,
          hasAttachments: row.attachments.some((attachment) => !attachment.inline),
          threadId: row.threadId,
          from: row.from,
        },
      ])
      await queryClient.invalidateQueries({ queryKey: ["po-message", emailId] })
      await queryClient.invalidateQueries({ queryKey: ["po-queue"] })
      return synced
    },
  })

  // Like Gmail, a message opens together with its whole conversation (replies included). The thread
  // is read once the message itself has loaded; until then, and when it fails, the message shows alone.
  const thread = useQuery({
    queryKey: ["gmail-thread", row?.threadId ?? ""],
    queryFn: () => getGmailThread(row?.threadId ?? ""),
    enabled: Boolean(row?.threadId),
    staleTime: 60_000,
    retry: false,
  })
  // A conversation of one message keeps the normal single-message layout.
  const conversation =
    (thread.data?.messages.length ?? 0) > 1 ? thread.data!.messages : null

  // HTML is shown as sent. Plain text is escaped and wrapped so its line breaks survive.
  const frameDocument = useMemo(() => {
    if (!row) return ""
    const body = row.html
      ? row.html
      : `<pre style="white-space:pre-wrap;margin:0;font-family:inherit">${escapeHtml(row.text)}</pre>`
    return buildMailFrameDocument(body)
  }, [row])

  if (message.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading message…</p>
  }

  if (message.isError || !row) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-destructive">
          {message.error?.message || "Could not load this message."}
        </p>
        <Link to="/emails" className="text-sm underline">
          Back to inbox
        </Link>
      </div>
    )
  }

  const sender = parseSender(row.from)
  const gmailUrl = `https://mail.google.com/mail/?authuser=jeffin@hashadz.com#inbox/${row.threadId}`

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {/* Actions as buttons: navigation stays on the router links, and the shop order is the primary action. */}
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <Link to="/emails">
            <ArrowLeft aria-hidden="true" />
            Back to inbox
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={gmailUrl} target="_blank" rel="noreferrer">
            Open in Gmail
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
        <Button asChild size="sm" className="sm:ml-auto">
          <Link to="/orders/new">
            <Plus aria-hidden="true" />
            Create shop order
          </Link>
        </Button>
      </div>

      <header className="space-y-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {row.subject.trim() || "(no subject)"}
          </h1>
        </div>
        {/* In a conversation each message card carries its own sender, recipients and date. */}
        {conversation ? (
          <p className="text-sm text-muted-foreground">{conversation.length} messages in this conversation</p>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
              <p className="break-all text-foreground">
                <span className="font-medium">{sender.name}</span>{" "}
                <span className="text-muted-foreground">&lt;{sender.address}&gt;</span>
              </p>
              <time className="whitespace-nowrap text-muted-foreground" dateTime={row.date ?? undefined}>
                {formatFullDate(row.date)}
              </time>
            </div>
            {/* Bare addresses only: the recipient's display name is not shown, as the sender line already is. */}
            <p className="break-all text-sm text-muted-foreground">
              to {formatRecipients(row.to) || "—"}
              {row.cc ? `, cc ${formatRecipients(row.cc)}` : ""}
            </p>
          </>
        )}
        {/* What the check found, so ops can see why the answer is Yes or No before creating the order. */}
        {row.orderCheck && (row.orderCheck.products.length > 0 || row.orderCheck.shop) ? (
          <div className="space-y-1 rounded-md bg-muted/40 px-3 py-2 text-sm">
            <p className="font-medium text-foreground">{row.orderCheck.reason}</p>
            {row.orderCheck.products.length > 0 ? (
              <ul className="space-y-0.5 text-muted-foreground">
                {row.orderCheck.products.map((product) => (
                  <li key={product.id}>
                    {product.name}
                    {" — "}
                    {product.quantity !== null
                      ? `${product.quantity}${product.unit ? ` ${product.unit}` : ""}`
                      : "quantity not found"}
                  </li>
                ))}
              </ul>
            ) : null}
            {row.orderCheck.shop ? (
              <p className="text-muted-foreground">
                Shop: {row.orderCheck.shop.name}
                {row.orderCheck.shop.inCatalogue ? "" : " (not in the shop list)"}
              </p>
            ) : null}
          </div>
        ) : null}
      </header>

      {autoExtract.isFetching ? (
        <p className="text-sm text-muted-foreground">Reading the purchase order attachment…</p>
      ) : null}
      {autoExtract.data?.errors[0] ? (
        <p role="alert" className="text-sm text-destructive">
          {poExtractErrorMessage(autoExtract.data.errors[0])}
        </p>
      ) : null}

      {row.attachments.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {row.attachments.map((attachment) => {
            const linked = extracts.data?.find(
              (item) => item.gmail_attachment_id === attachment.attachmentId,
            )
            return (
              <li key={attachment.attachmentId} className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={download.isPending}
                  onClick={() => download.mutate(attachment)}
                >
                  <Paperclip aria-hidden="true" />
                  <span className="break-all">{attachment.filename}</span>
                  <span className="text-muted-foreground">
                    {formatFileSize(attachment.size)}
                  </span>
                  <Download aria-hidden="true" />
                </Button>
                {canExtractAttachment(attachment.mimeType, attachment.filename) ? (
                  <>
                    {linked ? (
                      <Button asChild size="sm" variant="outline">
                        <Link to={`/po-intake/${linked.id}`}>
                          {poStatusLabel(linked.status)}
                          {linked.po_number ? ` · ${linked.po_number}` : ""}
                        </Link>
                      </Button>
                    ) : null}
                    {!linked || linked.status === "failed" ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={extract.isPending}
                        onClick={() => extract.mutate(attachment)}
                      >
                        {extract.isPending
                          ? "Reading PO…"
                          : linked?.status === "failed"
                            ? "Retry extract"
                            : "Extract PO"}
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}

      {/* Mail HTML runs no scripts here. Images and styles load from https, as in Gmail. */}
      {conversation ? (
        <ConversationStack messages={conversation} />
      ) : (
        <MailFrame title={row.subject.trim() || "Message"} srcDoc={frameDocument} />
      )}
    </div>
  )
}

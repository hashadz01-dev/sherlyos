/**
 * One Gmail message, laid out like Gmail's reading view.
 * The body appears as it was sent: HTML inside a sandboxed frame, or plain text with its line breaks.
 * Read-only. Nothing here changes the message in Gmail.
 */
import { useMemo } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ArrowLeft, Download, ExternalLink, Paperclip, Plus } from "lucide-react"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  downloadGmailAttachment,
  getGmailMessage,
  type GmailAttachment,
} from "@/lib/emails/api"
import {
  buildMailFrameDocument,
  escapeHtml,
  formatFileSize,
  formatFullDate,
  parseSender,
} from "@/lib/emails/format"
import { notify } from "@/lib/utilities/notify"
import { MailFrame } from "@/features/emails/MailFrame"

export function EmailDetailPage() {
  const { emailId = "" } = useParams()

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

  const row = message.data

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
          {/* The server's answer, the same one the inbox list shows for this message. */}
          {row.orderCheck ? (
            <StatusBadge tone={row.orderCheck.isOrder ? "warning" : "neutral"}>
              Order: {row.orderCheck.isOrder ? "Yes" : "No"}
            </StatusBadge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
          <p className="break-all text-foreground">
            <span className="font-medium">{sender.name}</span>{" "}
            <span className="text-muted-foreground">&lt;{sender.address}&gt;</span>
          </p>
          <time className="whitespace-nowrap text-muted-foreground" dateTime={row.date ?? undefined}>
            {formatFullDate(row.date)}
          </time>
        </div>
        <p className="break-all text-sm text-muted-foreground">
          to {row.to || "—"}
          {row.cc ? `, cc ${row.cc}` : ""}
        </p>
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

      {row.attachments.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {row.attachments.map((attachment) => (
            <li key={attachment.attachmentId}>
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
            </li>
          ))}
        </ul>
      ) : null}

      {/* Mail HTML runs no scripts here. Images and styles load from https, as in Gmail. */}
      <MailFrame title={row.subject.trim() || "Message"} srcDoc={frameDocument} />
    </div>
  )
}

/**
 * A Gmail conversation as a stack of messages, oldest first, each shown with its full body.
 * Used by the message page for any message that has replies, so the thread reads
 * one below the other like Gmail's thread view. Read-only; bodies come from the `message` action.
 */
import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { getGmailMessage, type GmailInboxItem } from "@/lib/emails/api"
import {
  buildMailFrameDocument,
  escapeHtml,
  formatFullDate,
  formatRecipients,
  parseSender,
} from "@/lib/emails/format"
import { MailFrame } from "@/features/emails/MailFrame"

/** A message as the thread endpoint returns it (no order check). */
export type ThreadMessage = Omit<GmailInboxItem, "orderCheck">

/** One message card: sender, recipients, date, and the body. The body loads when the card mounts. */
function ConversationMessage({ message }: { message: ThreadMessage }) {
  const body = useQuery({
    queryKey: ["gmail-message", message.id],
    queryFn: () => getGmailMessage(message.id),
    staleTime: 5 * 60_000,
    retry: false,
  })
  const sender = parseSender(message.from)

  // HTML is shown as sent; plain text is escaped so its line breaks survive, as on the message page.
  const frameDocument = useMemo(() => {
    if (!body.data) return ""
    const content = body.data.html
      ? body.data.html
      : `<pre style="white-space:pre-wrap;margin:0;font-family:inherit">${escapeHtml(body.data.text)}</pre>`
    return buildMailFrameDocument(content)
  }, [body.data])

  return (
    <article className="rounded-lg border border-border bg-background">
      <header className="flex items-start gap-3 border-b border-border px-4 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{sender.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            to {formatRecipients(message.to) || "—"}
          </p>
        </div>
        <time
          className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
          dateTime={message.date ?? undefined}
        >
          {formatFullDate(message.date)}
        </time>
      </header>

      <div className="p-4">
        {body.isLoading ? <p className="text-sm text-muted-foreground">Loading message…</p> : null}
        {body.isError ? (
          <p role="alert" className="text-sm break-words text-destructive">
            {body.error.message || "Could not load this message."}
          </p>
        ) : null}
        {body.data ? (
          <MailFrame title={message.subject.trim() || "Message"} srcDoc={frameDocument} />
        ) : null}
      </div>
    </article>
  )
}

/** Messages stacked one below the other, in the order given (the server sends oldest first). */
export function ConversationStack({ messages }: { messages: ThreadMessage[] }) {
  return (
    <section aria-label="Conversation" className="space-y-3">
      {messages.map((message) => (
        <ConversationMessage key={message.id} message={message} />
      ))}
    </section>
  )
}

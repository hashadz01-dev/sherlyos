/**
 * Send view of the Email inbox: the mail the company sent, in the same table layout as All inbox
 * (recipient, subject with a snippet, date). Messages are grouped by conversation, so a sent mail
 * and its replies are one row. Opening a row goes to the message page, which shows the whole
 * thread, one message below the other.
 * Everything is read live from Gmail; nothing is copied into the database.
 */
import { useMemo } from "react"
import { Link } from "react-router"
import { Paperclip } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { GmailInboxItem } from "@/lib/emails/api"
import { formatMailDate, formatRecipients } from "@/lib/emails/format"

/**
 * Group the newest-first sent rows by conversation. Each conversation keeps the position of its
 * newest message, so the list stays newest-first.
 */
function groupByThread(rows: GmailInboxItem[]) {
  const threads = new Map<string, GmailInboxItem>()
  for (const row of rows) {
    // Rows arrive newest first, so the first row seen for a thread is its latest message.
    if (!threads.has(row.threadId)) threads.set(row.threadId, row)
  }
  return [...threads.values()]
}

export function SentThreads({
  rows,
  hasNextPage,
  isFetchingNextPage,
  onLoadOlder,
  onPrefetch,
}: {
  /** Sent messages, newest first. */
  rows: GmailInboxItem[]
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadOlder: () => void
  /** Warms the message cache while the pointer is over a row, as the inbox table does. */
  onPrefetch?: (id: string) => void
}) {
  const threads = useMemo(() => groupByThread(rows), [rows])

  if (threads.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
        <p className="text-sm font-medium text-foreground">Nothing has been sent yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Mail the company sends from the compose window appears here.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">To</th>
              <th className="px-4 py-3 font-medium">Subject</th>
              <th className="px-4 py-3 text-right font-medium">Sent</th>
            </tr>
          </thead>
          <tbody>
            {threads.map((row) => {
              // The message page shows the whole thread, replies included.
              const href = `/emails/${row.id}`
              const recipients = formatRecipients(row.to) || "(no recipient)"
              return (
                <tr
                  key={row.threadId}
                  onMouseEnter={() => onPrefetch?.(row.id)}
                  onFocus={() => onPrefetch?.(row.id)}
                  className="border-t border-border align-top hover:bg-muted/30"
                >
                  <td className="max-w-[14rem] truncate px-4 py-3 text-foreground">
                    <Link to={href} title={recipients} className="underline-offset-2 hover:underline">
                      {recipients}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <Link to={href} className="text-foreground underline-offset-2 hover:underline">
                      {row.subject.trim() || "(no subject)"}
                    </Link>
                    {row.hasAttachments ? (
                      <Paperclip
                        className="ml-2 inline size-3.5 text-muted-foreground"
                        aria-label="Has attachments"
                      />
                    ) : null}
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{row.snippet}</p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-muted-foreground">
                    {formatMailDate(row.date)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>Showing {threads.length} conversations</span>
        {hasNextPage ? (
          <Button type="button" variant="outline" disabled={isFetchingNextPage} onClick={onLoadOlder}>
            {isFetchingNextPage ? "Loading…" : "Load older mail"}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

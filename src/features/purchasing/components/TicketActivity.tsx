import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  addTicketComment,
  type TicketComment,
  type TicketEvent,
} from "@/lib/purchasing/api"
import { formatTicketEvent, formatTicketStatus } from "@/lib/purchasing/rules"
import { textareaClass } from "@/features/purchasing/components/styles"

function formatStamp(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/** Comments on the ticket. Comments cannot be edited or deleted once posted. */
export function TicketComments({
  ticketId,
  comments,
  canComment,
}: {
  ticketId: string
  comments: TicketComment[]
  canComment: boolean
}) {
  const queryClient = useQueryClient()
  const [body, setBody] = useState("")
  const post = useMutation({
    retry: false,
    mutationFn: (text: string) => addTicketComment(ticketId, text),
    onSuccess: async () => {
      setBody("")
      await queryClient.invalidateQueries({ queryKey: ["purchasing-ticket", ticketId] })
    },
  })

  return (
    <section aria-label="Comments" className="grid gap-3">
      <h2 className="text-base font-semibold">Comments</h2>
      {comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="grid gap-2">
          {comments.map((comment) => (
            <li key={comment.id} className="rounded-xl p-3 text-sm ring-1 ring-border">
              <p className="text-xs text-muted-foreground">
                {comment.author_name ?? "Unknown"} · {formatStamp(comment.created_at)}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words">{comment.body}</p>
            </li>
          ))}
        </ul>
      )}
      {canComment ? (
        <form
          className="grid gap-2 sm:max-w-xl"
          onSubmit={(event) => {
            event.preventDefault()
            if (body.trim() === "") return
            post.mutate(body.trim())
          }}
        >
          <textarea
            className={textareaClass}
            value={body}
            maxLength={2000}
            onChange={(event) => setBody(event.target.value)}
            aria-label="Add a comment"
            placeholder="Add a comment"
          />
          {post.error ? (
            <p role="alert" className="text-sm text-destructive">
              {post.error.message}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="outline" disabled={post.isPending || body.trim() === ""}>
              {post.isPending ? "Posting…" : "Post comment"}
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  )
}

/** Append-only history: who did what, and when. */
export function TicketTimeline({ events }: { events: TicketEvent[] }) {
  return (
    <section aria-label="History" className="grid gap-3">
      <h2 className="text-base font-semibold">History</h2>
      <ol className="grid gap-2">
        {events.map((event) => (
          <li key={event.id} className="rounded-xl p-3 text-sm ring-1 ring-border">
            <p className="font-medium">
              {formatTicketEvent(event.action)}
              {event.next_status && event.previous_status !== event.next_status
                ? ` · ${formatTicketStatus(event.next_status)}`
                : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              {event.actor_name ?? "System"} · {formatStamp(event.created_at)}
            </p>
            {event.reason ? <p className="mt-1 break-words">{event.reason}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

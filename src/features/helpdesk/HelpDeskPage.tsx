/**
 * Help desk. Every role except Developer can send a change or recommendation.
 * Developer reviews the full inbox and marks each request.
 */
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmailLink, PhoneLink } from "@/components/shared/ContactLinks"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  helpdeskKeys,
  listHelpdeskInbox,
  listMyHelpdeskRequests,
  submitHelpdeskRequest,
  updateHelpdeskRequest,
  type HelpdeskRequest,
} from "@/lib/helpdesk/api"
import {
  HELPDESK_GMAIL,
  HELPDESK_MANAGE,
  HELPDESK_PHONE,
  formatHelpdeskRoles,
  formatHelpdeskWhen,
  helpdeskKindLabel,
  helpdeskKinds,
  helpdeskNoteError,
  helpdeskStatusLabel,
  helpdeskStatuses,
  helpdeskStatusTone,
  helpdeskSubmitError,
  type HelpdeskKind,
  type HelpdeskStatus,
} from "@/lib/helpdesk/rules"
import { notify } from "@/lib/utilities/notify"

const fieldClass =
  "h-10 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
const areaClass =
  "min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm"

export function HelpDeskPage() {
  const access = useAccess()
  const canManage = access.can(HELPDESK_MANAGE)
  // Wait for access so Developer does not briefly see the send form.
  const canSend = !access.loading && !canManage
  useDocumentTitle(
    "Help",
    canManage
      ? "Review changes and recommendations sent by every role."
      : "Send a change or recommendation to the developing team.",
  )
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<HelpdeskKind>("change")
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  const [formError, setFormError] = useState<string | null>(null)

  const mine = useQuery({
    queryKey: helpdeskKeys.mine,
    queryFn: listMyHelpdeskRequests,
    enabled: canSend,
  })
  const inbox = useQuery({
    queryKey: helpdeskKeys.inbox,
    queryFn: listHelpdeskInbox,
    enabled: canManage,
  })

  const submit = useMutation({
    mutationFn: submitHelpdeskRequest,
    onSuccess: async () => {
      setSubject("")
      setBody("")
      setFormError(null)
      notify.success("Sent to the developing team.")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: helpdeskKeys.mine }),
        queryClient.invalidateQueries({ queryKey: helpdeskKeys.inbox }),
        queryClient.invalidateQueries({ queryKey: helpdeskKeys.openCount }),
      ])
    },
    onError: (error: Error) => {
      setFormError(error.message)
    },
  })

  function send() {
    const problem = helpdeskSubmitError(kind, subject, body)
    if (problem) {
      setFormError(problem)
      return
    }
    submit.mutate({ kind, subject, body })
  }

  if (access.loading) {
    return <LoadingBlock label="Loading Help" />
  }

  return (
    <section className="space-y-6">
      <PageHeader
        title="Help"
        description={
          canManage
            ? "Review changes and recommendations sent by every role."
            : "Send a change or a recommendation to the developing team. Your earlier messages stay on this page."
        }
      />

      {canSend ? (
        <form
          className="grid gap-3 rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5"
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="helpdesk-kind">Type</Label>
            <select
              id="helpdesk-kind"
              className={fieldClass}
              value={kind}
              onChange={(event) => setKind(event.target.value as HelpdeskKind)}
            >
              {helpdeskKinds.map((value) => (
                <option key={value} value={value}>
                  {helpdeskKindLabel(value)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="helpdesk-subject">Subject</Label>
            <Input
              id="helpdesk-subject"
              value={subject}
              maxLength={160}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="helpdesk-body">Details</Label>
            <textarea
              id="helpdesk-body"
              className={areaClass}
              value={body}
              maxLength={4000}
              onChange={(event) => setBody(event.target.value)}
            />
          </div>
          {formError ? (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}
          <div>
            <Button type="submit" disabled={submit.isPending}>
              {submit.isPending ? "Sending…" : "Send to developer"}
            </Button>
          </div>
        </form>
      ) : null}

      {canSend ? (
        <section className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
          <h2 className="text-base font-semibold">Contact</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            You can also reach the developing team directly.
          </p>
          <dl className="mt-3 grid gap-2 text-sm">
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-medium">Gmail -</dt>
              <dd>
                <EmailLink value={HELPDESK_GMAIL} />
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-medium">Number -</dt>
              <dd>
                <PhoneLink value={HELPDESK_PHONE} />
              </dd>
            </div>
          </dl>
        </section>
      ) : null}

      {canManage ? (
        <InboxSection
          loading={inbox.isLoading}
          error={inbox.error}
          rows={inbox.data ?? []}
        />
      ) : null}

      {canSend ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">Your messages</h2>
          {mine.isLoading ? <LoadingBlock label="Loading your messages" /> : null}
          {mine.error ? (
            <p role="alert" className="text-sm text-destructive">
              {mine.error.message}
            </p>
          ) : null}
          {!mine.isLoading && !mine.error && (mine.data?.length ?? 0) === 0 ? (
            <EmptyState
              title="No messages yet"
              description="Changes and recommendations you send will show here with their status."
            />
          ) : null}
          <div className="grid gap-3">
            {(mine.data ?? []).map((row) => (
              <RequestCard key={row.id} row={row} />
            ))}
          </div>
        </section>
      ) : null}
    </section>
  )
}

function InboxSection({
  loading,
  error,
  rows,
}: {
  loading: boolean
  error: Error | null
  rows: HelpdeskRequest[]
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">Developer inbox</h2>
      <p className="text-sm text-muted-foreground">
        Every change and recommendation sent by any role.
      </p>
      {loading ? <LoadingBlock label="Loading the developer inbox" /> : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      ) : null}
      {!loading && !error && rows.length === 0 ? (
        <EmptyState
          title="Inbox is empty"
          description="Requests from every role will appear here."
        />
      ) : null}
      <div className="grid gap-3">
        {rows.map((row) => (
          <InboxCard key={row.id} row={row} />
        ))}
      </div>
    </section>
  )
}

function RequestCard({ row }: { row: HelpdeskRequest }) {
  return (
    <article className="rounded-2xl bg-card p-4 ring-1 ring-border">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={helpdeskStatusTone(row.status)}>
          {helpdeskStatusLabel(row.status)}
        </StatusBadge>
        <span className="text-xs text-muted-foreground">{helpdeskKindLabel(row.kind)}</span>
        <span className="text-xs text-muted-foreground">{formatHelpdeskWhen(row.created_at)}</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold">{row.subject}</h3>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{row.body}</p>
      {row.developer_note ? (
        <p className="mt-2 text-sm leading-6">
          <span className="font-medium">Developer note: </span>
          {row.developer_note}
        </p>
      ) : null}
    </article>
  )
}

function InboxCard({ row }: { row: HelpdeskRequest }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<HelpdeskStatus>(row.status)
  const [note, setNote] = useState(row.developer_note ?? "")
  const [error, setError] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: updateHelpdeskRequest,
    onSuccess: async () => {
      setError(null)
      notify.success("Help desk request updated.")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: helpdeskKeys.inbox }),
        queryClient.invalidateQueries({ queryKey: helpdeskKeys.mine }),
        queryClient.invalidateQueries({ queryKey: helpdeskKeys.openCount }),
      ])
    },
    onError: (saveError: Error) => setError(saveError.message),
  })

  return (
    <article className="rounded-2xl bg-card p-4 ring-1 ring-border">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={helpdeskStatusTone(row.status)}>
          {helpdeskStatusLabel(row.status)}
        </StatusBadge>
        <span className="text-xs text-muted-foreground">{helpdeskKindLabel(row.kind)}</span>
        <span className="text-xs text-muted-foreground">{formatHelpdeskWhen(row.created_at)}</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold">{row.subject}</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {row.sender_name}
        {row.sender_email ? ` · ${row.sender_email}` : ""}
        {` · ${formatHelpdeskRoles(row.sender_roles)}`}
      </p>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{row.body}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor={`helpdesk-status-${row.id}`}>Status</Label>
          <select
            id={`helpdesk-status-${row.id}`}
            className={fieldClass}
            value={status}
            onChange={(event) => setStatus(event.target.value as HelpdeskStatus)}
          >
            {helpdeskStatuses.map((value) => (
              <option key={value} value={value}>
                {helpdeskStatusLabel(value)}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`helpdesk-note-${row.id}`}>Developer note</Label>
          <Input
            id={`helpdesk-note-${row.id}`}
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <Button
          type="button"
          disabled={save.isPending}
          onClick={() => {
            const problem = helpdeskNoteError(note)
            if (problem) {
              setError(problem)
              return
            }
            save.mutate({ id: row.id, status, note })
          }}
        >
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </article>
  )
}

import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useParams } from "react-router"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { TicketForm } from "@/features/purchasing/components/TicketForm"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  getTicket,
  getTicketFormContext,
  saveTicket,
  submitTicket,
  type TicketDetail,
  type TicketFormContext,
} from "@/lib/purchasing/api"
import { newTicketDraft } from "@/lib/purchasing/draft"
import { formatQuantity } from "@/lib/purchasing/money"
import { isTicketPriority, ticketNotesText, type TicketDraft } from "@/lib/purchasing/rules"

/** Turns a loaded ticket back into editable form text. */
function draftFromDetail(detail: TicketDetail): TicketDraft {
  const t = detail.ticket
  // Older drafts stored the request as two fields. Load both into Notes so nothing is lost on edit.
  const notes = ticketNotesText(t.description, t.justification)
  return {
    title: t.title,
    description: notes,
    categoryId: t.category_id,
    subcategory: t.subcategory ?? "",
    scopeKind: t.scope_kind,
    branchId: t.branch_id ?? "",
    priority: isTicketPriority(t.priority) ? t.priority : "medium",
    isFinancial: t.is_financial,
    estimatedAmount: t.estimated_amount ?? "",
    justification: notes,
    requiredBy: t.required_by ?? "",
    suggestedPayee: t.suggested_payee ?? "",
    items: detail.items.map((item) => ({
      description: item.description,
      quantity: formatQuantity(item.quantity),
      unit: item.unit,
      estimatedUnitCost: item.estimated_unit_cost ?? "",
    })),
  }
}

/**
 * Shared save flow for new and edit pages.
 * The idempotency key is created once per page visit, so a double click or a retry after a
 * dropped connection returns the first ticket instead of creating a second.
 * If saving works but submitting fails, the page keeps the saved id and version so the next
 * attempt edits that draft rather than creating another.
 */
function TicketEditor({
  context,
  initial,
  existing,
}: {
  context: TicketFormContext
  initial: TicketDraft
  existing: { id: string; version: number } | null
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [idempotencyKey] = useState(() => `pc-ticket-${crypto.randomUUID()}`)
  const saved = useRef<{ id: string; version: number } | null>(existing)
  const inFlight = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSave(draft: TicketDraft, submitAfterSave: boolean) {
    // A second click while the first request is running must not start another save.
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const current = saved.current
      const result = await saveTicket({
        ticketId: current?.id ?? null,
        expectedVersion: current?.version ?? null,
        idempotencyKey: current ? null : idempotencyKey,
        draft,
      })
      saved.current = { id: result.id, version: result.version }
      if (submitAfterSave) {
        try {
          const submitted = await submitTicket(result.id, result.version)
          saved.current = { id: result.id, version: submitted.version }
        } catch (submitError) {
          throw new Error(
            `Your draft was saved, but it was not submitted: ${
              submitError instanceof Error ? submitError.message : "try again"
            }`,
          )
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["purchasing-tickets"] })
      await queryClient.invalidateQueries({ queryKey: ["purchasing-ticket", result.id] })
      navigate(`/purchasing/tickets/${result.id}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The ticket could not be saved.")
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    <TicketForm
      context={context}
      initial={initial}
      pending={pending}
      error={error}
      onSave={(draft, submitAfterSave) => void handleSave(draft, submitAfterSave)}
    />
  )
}

export function NewTicketPage() {
  useDocumentTitle("New procurement request")
  const context = useQuery({
    queryKey: ["purchasing-form-context"],
    queryFn: getTicketFormContext,
  })

  return (
    <section className="min-w-0">
      <PageHeader
        title="New procurement request"
        description="Raise a request for Admin review. Saving a draft does not send it. Nothing is paid or approved from here."
        action={
          <Link
            className="inline-flex h-10 items-center rounded-lg border border-input px-4 text-sm"
            to="/purchasing/tickets"
          >
            Back to procurement
          </Link>
        }
      />
      {context.isLoading ? <LoadingBlock label="Loading ticket form" /> : null}
      {context.error ? (
        <p role="alert" className="text-sm text-destructive">
          {context.error.message}
        </p>
      ) : null}
      {context.data && !context.data.can_create ? (
        <p role="alert" className="text-sm text-destructive">
          Your role cannot raise procurement requests.
        </p>
      ) : null}
      {context.data?.can_create && context.data.godowns.length === 0 && !context.data.can_office ? (
        <p role="alert" className="text-sm text-destructive">
          You are not assigned to a godown, so there is nowhere to raise a ticket for. Ask Admin to
          assign you.
        </p>
      ) : null}
      {context.data?.can_create && (context.data.godowns.length > 0 || context.data.can_office) ? (
        <TicketEditor
          context={context.data}
          initial={newTicketDraft(context.data)}
          existing={null}
        />
      ) : null}
    </section>
  )
}

export function EditTicketPage() {
  const { ticketId = "" } = useParams()
  useDocumentTitle("Edit procurement request")
  const navigate = useNavigate()
  const context = useQuery({
    queryKey: ["purchasing-form-context"],
    queryFn: getTicketFormContext,
  })
  const detail = useQuery({
    queryKey: ["purchasing-ticket", ticketId],
    queryFn: () => getTicket(ticketId),
    enabled: ticketId.length > 0,
  })
  const canEdit = detail.data?.capabilities.can_edit ?? false

  // Only the requester can edit, and only while the ticket is a draft.
  useEffect(() => {
    if (detail.data && !canEdit) {
      navigate(`/purchasing/tickets/${ticketId}`, { replace: true })
    }
  }, [canEdit, detail.data, navigate, ticketId])

  return (
    <section className="min-w-0">
      <PageHeader
        title={detail.data ? `Edit ${detail.data.ticket.ticket_no}` : "Edit procurement request"}
        description="Only a draft can be edited. Submit it when it is ready for Admin."
        action={
          <Link
            className="inline-flex h-10 items-center rounded-lg border border-input px-4 text-sm"
            to={`/purchasing/tickets/${ticketId}`}
          >
            Back to request
          </Link>
        }
      />
      {detail.isLoading || context.isLoading ? <LoadingBlock label="Loading ticket" /> : null}
      {detail.error || context.error ? (
        <p role="alert" className="text-sm text-destructive">
          {(detail.error ?? context.error)?.message}
        </p>
      ) : null}
      {detail.data && context.data && canEdit ? (
        <TicketEditor
          key={`${detail.data.ticket.id}-${detail.data.ticket.version}`}
          context={context.data}
          initial={draftFromDetail(detail.data)}
          existing={{ id: detail.data.ticket.id, version: detail.data.ticket.version }}
        />
      ) : null}
    </section>
  )
}

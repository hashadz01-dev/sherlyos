import { useRef, useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { TicketAttachments } from "@/features/purchasing/components/TicketAttachments"
import { TicketComments, TicketTimeline } from "@/features/purchasing/components/TicketActivity"
import {
  tableShellClass,
  textareaClass,
  thClass,
} from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { cancelTicket, getTicket, submitTicket } from "@/lib/purchasing/api"
import { formatQuantity, formatRupees } from "@/lib/purchasing/money"
import {
  formatTicketPriority,
  formatTicketStatus,
  ticketPriorityTone,
  ticketStatusTone,
} from "@/lib/purchasing/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"

function formatDate(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString()
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  )
}

/**
 * One ticket: summary, items, files, comments and history. Actions come from the server's
 * `capabilities`, so the screen never offers something the database would refuse.
 */
export function TicketDetailPage() {
  const { ticketId = "" } = useParams()
  useDocumentTitle("Ticket")
  const queryClient = useQueryClient()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState("")
  // Blocks a second submit or cancel while one is in flight (double click, slow network).
  const busy = useRef(false)

  const detail = useQuery({
    queryKey: ["purchasing-ticket", ticketId],
    queryFn: () => getTicket(ticketId),
    enabled: ticketId.length > 0,
  })

  /** Refreshes this ticket and the lists after a change. */
  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["purchasing-ticket", ticketId] })
    await queryClient.invalidateQueries({ queryKey: ["purchasing-tickets"] })
  }

  const submit = useMutation({
    retry: false,
    mutationFn: async (version: number) => {
      if (busy.current) throw new Error("Please wait for the current action to finish.")
      busy.current = true
      try {
        return await submitTicket(ticketId, version)
      } finally {
        busy.current = false
      }
    },
    onSuccess: refresh,
  })

  const cancel = useMutation({
    retry: false,
    mutationFn: async (input: { version: number; reason: string }) => {
      if (busy.current) throw new Error("Please wait for the current action to finish.")
      busy.current = true
      try {
        return await cancelTicket(ticketId, input.version, input.reason)
      } finally {
        busy.current = false
      }
    },
    onSuccess: async () => {
      setCancelOpen(false)
      setReason("")
      await refresh()
    },
  })

  const data = detail.data
  const t = data?.ticket
  const caps = data?.capabilities

  return (
    <section className="min-w-0">
      <PageHeader
        title={t ? `${t.ticket_no} · ${t.title}` : "Ticket"}
        description={t ? undefined : "Loading ticket details."}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/purchasing/tickets">Back to tickets</Link>
            </Button>
            {caps?.can_edit && t ? (
              <Button asChild variant="outline">
                <Link to={`/purchasing/tickets/${t.id}/edit`}>Edit draft</Link>
              </Button>
            ) : null}
            {caps?.can_submit && t ? (
              <Button type="button" disabled={submit.isPending} onClick={() => submit.mutate(t.version)}>
                {submit.isPending ? "Submitting…" : "Submit for review"}
              </Button>
            ) : null}
            {caps?.can_cancel ? (
              <Button type="button" variant="outline" onClick={() => setCancelOpen(true)}>
                Cancel ticket
              </Button>
            ) : null}
          </div>
        }
      />

      {detail.isLoading ? <LoadingBlock label="Loading ticket" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm text-destructive">
          {detail.error.message}
        </p>
      ) : null}
      {submit.error ? (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {submit.error.message}
        </p>
      ) : null}

      {data && t && caps ? (
        <div className="grid gap-6">
          <div className="flex flex-wrap gap-2">
            <StatusBadge tone={ticketStatusTone(t.status)}>{formatTicketStatus(t.status)}</StatusBadge>
            <StatusBadge tone={ticketPriorityTone(t.priority)}>
              {formatTicketPriority(t.priority)} priority
            </StatusBadge>
            {t.is_financial ? null : <StatusBadge>No spend</StatusBadge>}
          </div>

          <dl className="grid gap-4 rounded-2xl bg-card p-4 ring-1 ring-border sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Category">
              {t.category_name}
              {t.subcategory ? ` · ${t.subcategory}` : ""}
            </Fact>
            <Fact label="Needed for">
              {t.scope_kind === "office"
                ? "Office"
                : formatGodownLabel({ code: t.branch_code, name: t.branch_name })}
            </Fact>
            <Fact label="Raised by">{t.requester_name ?? "—"}</Fact>
            <Fact label="Required by">{formatDate(t.required_by)}</Fact>
            <Fact label="Estimated expenditure">
              {t.is_financial ? formatRupees(t.estimated_amount) : "Not applicable"}
            </Fact>
            <Fact label="Approved amount">
              {/* Approval arrives in a later milestone. Until then it is unavailable, not zero. */}
              Not approved yet
            </Fact>
            <Fact label="Suggested vendor or payee">{t.suggested_payee ?? "—"}</Fact>
            <Fact label="Submitted">{formatDate(t.submitted_at)}</Fact>
          </dl>

          {t.description ? (
            <section aria-label="Description" className="grid gap-1">
              <h2 className="text-base font-semibold">What is needed</h2>
              <p className="text-sm whitespace-pre-wrap break-words">{t.description}</p>
            </section>
          ) : null}
          {t.justification ? (
            <section aria-label="Justification" className="grid gap-1">
              <h2 className="text-base font-semibold">Why it is needed</h2>
              <p className="text-sm whitespace-pre-wrap break-words">{t.justification}</p>
            </section>
          ) : null}

          {data.items.length > 0 ? (
            <section aria-label="Items" className="grid gap-2">
              <h2 className="text-base font-semibold">Items</h2>
              <div className={tableShellClass}>
                <table className="w-full min-w-[32rem] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className={thClass}>#</th>
                      <th className={thClass}>Item</th>
                      <th className={thClass}>Quantity</th>
                      <th className={thClass}>Unit cost</th>
                      <th className={thClass}>Estimate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item) => (
                      <tr key={item.id} className="border-b border-border last:border-0">
                        <td className="px-4 py-3">{item.line_no}</td>
                        <td className="px-4 py-3 break-words">{item.description}</td>
                        <td className="px-4 py-3">
                          {formatQuantity(item.quantity)} {item.unit}
                        </td>
                        <td className="px-4 py-3">{formatRupees(item.estimated_unit_cost)}</td>
                        <td className="px-4 py-3">{formatRupees(item.estimated_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <TicketAttachments ticketId={t.id} attachments={data.attachments} canAttach={caps.can_attach} />
          <TicketComments ticketId={t.id} comments={data.comments} canComment={caps.can_comment} />
          <TicketTimeline events={data.events} />
        </div>
      ) : null}

      <AppModal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel this ticket?"
        description="A cancelled draft stays in the history and cannot be reopened."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              Keep ticket
            </Button>
            <Button
              type="button"
              disabled={cancel.isPending || reason.trim().length < 3 || !t}
              onClick={() => t && cancel.mutate({ version: t.version, reason: reason.trim() })}
            >
              {cancel.isPending ? "Cancelling…" : "Cancel ticket"}
            </Button>
          </>
        }
      >
        <label className="grid gap-1 text-sm font-medium">
          Reason
          <textarea
            className={textareaClass}
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
            aria-label="Cancellation reason"
          />
        </label>
        {cancel.error ? (
          <p role="alert" className="text-sm text-destructive">
            {cancel.error.message}
          </p>
        ) : null}
      </AppModal>
    </section>
  )
}

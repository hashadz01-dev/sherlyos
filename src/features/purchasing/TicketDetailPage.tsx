import { useRef, useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { TicketAttachments } from "@/features/purchasing/components/TicketAttachments"
import { TicketComments } from "@/features/purchasing/components/TicketActivity"
import {
  inputClass,
  tableShellClass,
  textareaClass,
  thClass,
} from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  cancelTicket,
  decideTicket,
  getTicket,
  submitTicket,
} from "@/lib/purchasing/api"
import { formatQuantity, formatRupees } from "@/lib/purchasing/money"
import {
  formatTicketPriority,
  formatTicketStatus,
  ticketNotesText,
  ticketPriorityTone,
  ticketStatusTone,
} from "@/lib/purchasing/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { notify } from "@/lib/utilities/notify"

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
 * One procurement request: summary, items, files, and comments.
 * Actions come from the server's `capabilities` so the screen never offers a refused action.
 */
export function TicketDetailPage() {
  const { ticketId = "" } = useParams()
  useDocumentTitle("Procurement request")
  const queryClient = useQueryClient()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState("")
  const [approveAmount, setApproveAmount] = useState("")
  // Blocks a second submit / cancel / decide while one is in flight.
  const busy = useRef(false)

  const detail = useQuery({
    queryKey: ["purchasing-ticket", ticketId],
    queryFn: () => getTicket(ticketId),
    enabled: ticketId.length > 0,
  })

  /** Refreshes this request, lists, and the Admin approvals queue. */
  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["purchasing-ticket", ticketId] })
    await queryClient.invalidateQueries({ queryKey: ["purchasing-tickets"] })
    await queryClient.invalidateQueries({ queryKey: ["purchasing-approvals"] })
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
    onSuccess: async () => {
      notify.success("Request submitted for Admin approval")
      await refresh()
    },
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
      notify.success("Draft cancelled")
      await refresh()
    },
  })

  const decide = useMutation({
    retry: false,
    mutationFn: async (input: {
      version: number
      decision: "approve" | "reject" | "hold" | "unhold"
      approvedAmount?: string
      reason?: string
    }) => {
      if (busy.current) throw new Error("Please wait for the current action to finish.")
      busy.current = true
      try {
        return await decideTicket({
          ticketId,
          expectedVersion: input.version,
          decision: input.decision,
          approvedAmount: input.approvedAmount,
          reason: input.reason,
        })
      } finally {
        busy.current = false
      }
    },
    onSuccess: async (_data, variables) => {
      setRejectOpen(false)
      setRejectReason("")
      notify.success(
        variables.decision === "approve"
          ? "Request approved — Accounts can buy"
          : variables.decision === "reject"
            ? "Request rejected"
            : variables.decision === "unhold"
              ? "Request taken off hold"
              : "Request put on hold",
      )
      await refresh()
    },
  })

  const data = detail.data
  const t = data?.ticket
  const caps = data?.capabilities

  return (
    <section className="min-w-0">
      <PageHeader
        title={t ? `${t.ticket_no} · ${t.title}` : "Procurement request"}
        description={t ? undefined : "Loading request details."}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/purchasing/tickets">Back to procurement</Link>
            </Button>
            {caps?.can_edit && t ? (
              <Button asChild variant="outline">
                <Link to={`/purchasing/tickets/${t.id}/edit`}>Edit draft</Link>
              </Button>
            ) : null}
            {caps?.can_submit && t ? (
              <Button type="button" disabled={submit.isPending} onClick={() => submit.mutate(t.version)}>
                {submit.isPending ? "Submitting…" : "Submit for approval"}
              </Button>
            ) : null}
            {caps?.can_cancel ? (
              <Button type="button" variant="outline" onClick={() => setCancelOpen(true)}>
                Cancel draft
              </Button>
            ) : null}
            {caps?.can_hold && t ? (
              <Button
                type="button"
                variant="outline"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ version: t.version, decision: "hold" })}
              >
                Hold
              </Button>
            ) : null}
            {/* Held requests stay paused until Admin unholds them. */}
            {caps?.can_unhold && t ? (
              <Button
                type="button"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ version: t.version, decision: "unhold" })}
              >
                {decide.isPending && decide.variables?.decision === "unhold"
                  ? "Unholding…"
                  : "Unhold"}
              </Button>
            ) : null}
            {caps?.can_reject ? (
              <Button type="button" variant="outline" onClick={() => setRejectOpen(true)}>
                Reject
              </Button>
            ) : null}
            {caps?.can_approve && t ? (
              <Button
                type="button"
                disabled={decide.isPending}
                onClick={() =>
                  decide.mutate({
                    version: t.version,
                    decision: "approve",
                    approvedAmount: approveAmount.trim() || undefined,
                  })
                }
              >
                {decide.isPending && decide.variables?.decision === "approve"
                  ? "Approving…"
                  : "Approve"}
              </Button>
            ) : null}
          </div>
        }
      />

      {detail.isLoading ? <LoadingBlock label="Loading request" /> : null}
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
      {decide.error ? (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {decide.error.message}
        </p>
      ) : null}

      {data && t && caps ? (
        <div className="grid gap-6">
          {caps.can_unhold ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-medium">On hold</p>
              <p className="mt-1 text-amber-900/80">
                Unhold this request before you approve or reject it.
              </p>
            </div>
          ) : null}

          {caps.can_approve ? (
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
              <p className="font-medium">Admin decision</p>
              <p className="mt-1 text-sky-900/80">
                Approve so Accounts can buy, reject with a reason, or hold for more detail.
              </p>
              {t.is_financial ? (
                <label className="mt-3 grid max-w-xs gap-1 text-sm">
                  <span className="text-sky-900/70">Approved amount (optional)</span>
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    placeholder={t.estimated_amount ?? "0.00"}
                    value={approveAmount}
                    onChange={(event) => setApproveAmount(event.target.value)}
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          {t.status === "approved" ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
              Approved — Accounts may buy the items on this request
              {t.approved_amount
                ? ` (cleared amount ${formatRupees(t.approved_amount)})`
                : ""}
              .
            </div>
          ) : null}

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
              {t.approved_amount
                ? formatRupees(t.approved_amount)
                : t.status === "approved"
                  ? formatRupees(t.estimated_amount)
                  : "Not approved yet"}
            </Fact>
            <Fact label="Suggested vendor or payee">{t.suggested_payee ?? "—"}</Fact>
            <Fact label="Submitted">{formatDate(t.submitted_at)}</Fact>
          </dl>

          {t.decision_notes ? (
            <section aria-label="Decision notes" className="grid gap-1">
              <h2 className="text-base font-semibold">Admin notes</h2>
              <p className="text-sm whitespace-pre-wrap break-words">{t.decision_notes}</p>
            </section>
          ) : null}

          {ticketNotesText(t.description, t.justification) ? (
            <section aria-label="Notes" className="grid gap-1">
              <h2 className="text-base font-semibold">Notes</h2>
              <p className="text-sm whitespace-pre-wrap break-words">
                {ticketNotesText(t.description, t.justification)}
              </p>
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
        </div>
      ) : null}

      <AppModal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel this draft?"
        description="A cancelled draft cannot be reopened."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
              Keep draft
            </Button>
            <Button
              type="button"
              disabled={cancel.isPending || reason.trim().length < 3 || !t}
              onClick={() => t && cancel.mutate({ version: t.version, reason: reason.trim() })}
            >
              {cancel.isPending ? "Cancelling…" : "Cancel draft"}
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

      <AppModal
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject this request?"
        description="Accounts will see the request as Rejected with your reason."
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setRejectOpen(false)}>
              Keep pending
            </Button>
            <Button
              type="button"
              disabled={
                decide.isPending || rejectReason.trim().length < 3 || !t
              }
              onClick={() =>
                t &&
                decide.mutate({
                  version: t.version,
                  decision: "reject",
                  reason: rejectReason.trim(),
                })
              }
            >
              {decide.isPending && decide.variables?.decision === "reject"
                ? "Rejecting…"
                : "Reject request"}
            </Button>
          </>
        }
      >
        <label className="grid gap-1 text-sm font-medium">
          Reason
          <textarea
            className={textareaClass}
            value={rejectReason}
            maxLength={2000}
            onChange={(event) => setRejectReason(event.target.value)}
            aria-label="Rejection reason"
          />
        </label>
      </AppModal>
    </section>
  )
}

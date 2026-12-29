/**
 * Invoice-note detail keeps the workflow actions and shows one sales invoice
 * note for the driver's run. GST on that sheet comes from the server.
 */
import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DayInvoiceNote } from "@/features/invoices/DayInvoiceNote"
import { TallyInvoicePanel } from "@/features/invoices/TallyInvoicePanel"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { OperationalTimestamps } from "@/components/shared/OperationalTimestamps"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  cancelInvoiceNote,
  getInvoiceNote,
  invoiceKeys,
  prepareCreditAdjustment,
  reviewInvoiceNote,
  sendInvoiceNoteToDriver,
  submitInvoiceNote,
} from "@/lib/invoices/api"
import { driverAcknowledgementView } from "@/lib/invoices/driver-acknowledgement"
import {
  driverCopyIdempotencyKey,
  invoiceNoteStatusLabel,
  invoiceNoteStatusTone,
} from "@/lib/invoices/rules"
import { formatOperationalStamp } from "@/lib/operations/timestamps"
import { listDeliveryNotes } from "@/lib/delivery-notes/api"
import {
  getTallyInvoiceReference,
  tallyInvoiceKeys,
} from "@/lib/invoices/tally-invoice"
import {
  listStatutorySellerIdentities,
  statutoryKeys,
} from "@/lib/statutory/api"
import { notify } from "@/lib/utilities/notify"

export function InvoiceNoteDetailPage() {
  const { noteId = "" } = useParams()
  const { can } = useAccess()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [actionError, setActionError] = useState<string | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")

  const detail = useQuery({
    queryKey: invoiceKeys.detail(noteId),
    queryFn: () => getInvoiceNote(noteId),
    enabled: noteId !== "",
  })
  const note = detail.data
  const tally = useQuery({
    queryKey: tallyInvoiceKeys.reference(noteId),
    queryFn: () => getTallyInvoiceReference(noteId),
    enabled:
      noteId !== "" &&
      note?.status === "reviewed" &&
      (can("invoice_notes.prepare") || can("invoices.review")),
  })
  const tallyReference = tally.data ?? null
  // Letterhead comes from the accountant-verified seller when one exists.
  const sellers = useQuery({
    queryKey: statutoryKeys.sellers,
    queryFn: listStatutorySellerIdentities,
  })
  const deliveryNotes = useQuery({
    queryKey: ["delivery-notes", "all", "all", "all"],
    queryFn: async () => {
      try {
        return await listDeliveryNotes({ status: "all", shopId: "all", branchId: "all" })
      } catch {
        return []
      }
    },
    enabled: Boolean(note),
  })
  const sheetDay =
    note && deliveryNotes.data
      ? (deliveryNotes.data.find((row) => row.order_id === note.order_id)?.delivery_date ?? null)
      : null
  useDocumentTitle(note ? note.note_number : "Invoice note")

  // Prefer accountant-verified identity; fall back to whatever draft exists for display.
  const seller =
    sellers.data?.find((row) => row.status === "verified") ??
    sellers.data?.find((row) => row.status === "submitted") ??
    sellers.data?.[0] ??
    null

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(noteId) })
    await queryClient.invalidateQueries({ queryKey: ["invoice-notes"] })
    await queryClient.invalidateQueries({ queryKey: invoiceKeys.eligible })
  }

  const submit = useMutation({
    mutationFn: () => submitInvoiceNote(noteId, note?.version ?? 1),
    onSuccess: async () => {
      notify.success("Draft submitted for Accounts review.")
      setActionError(null)
      await refresh()
    },
    onError: (error: Error) => setActionError(error.message),
  })
  const review = useMutation({
    mutationFn: () => reviewInvoiceNote(noteId, note?.version ?? 1),
    onSuccess: async () => {
      notify.success("Draft reviewed.")
      setActionError(null)
      await refresh()
    },
    onError: (error: Error) => setActionError(error.message),
  })
  const cancel = useMutation({
    mutationFn: () => cancelInvoiceNote(noteId, note?.version ?? 1, cancelReason),
    onSuccess: async () => {
      notify.success("Draft cancelled. A replacement can be prepared from the same dispatch.")
      setActionError(null)
      setCancelReason("")
      setCancelOpen(false)
      await refresh()
    },
    onError: (error: Error) => setActionError(error.message),
  })
  const sendDriver = useMutation({
    mutationFn: () =>
      sendInvoiceNoteToDriver(noteId, driverCopyIdempotencyKey(noteId)),
    onSuccess: async () => {
      notify.success("Invoice copy sent to the driver.")
      setActionError(null)
      await refresh()
    },
    onError: (error: Error) => setActionError(error.message),
  })
  const prepareCredit = useMutation({
    mutationFn: (candidate: { return_id: string; version?: number }) =>
      prepareCreditAdjustment({
        returnId: candidate.return_id,
        idempotencyKey: `credit-adj-${candidate.return_id}`,
        expectedVersion: candidate.version ?? 1,
      }),
    onSuccess: async (adjustment) => {
      notify.success("Credit-adjustment preview prepared.")
      setActionError(null)
      await refresh()
      navigate(`/credit-adjustments/${adjustment.id}`)
    },
    onError: (error: Error) => setActionError(error.message),
  })

  const canSendDriver =
    can("invoice_notes.prepare") &&
    note != null &&
    note.status !== "cancelled" &&
    note.dispatch_status === "dispatched" &&
    !note.driver_copy_sent_at
  const canSubmit = can("invoice_notes.prepare") && note?.status === "draft"
  const canReview = can("invoices.review") && note?.status === "submitted"
  const canCancel =
    note != null &&
    note.status !== "cancelled" &&
    !note.driver_copy_sent_at &&
    !tallyReference &&
    ((can("invoice_notes.prepare") && (note.status === "draft" || note.status === "submitted")) ||
      (can("invoices.review") && (note.status === "submitted" || note.status === "reviewed")))
  const canPrepareCredit = can("invoices.review") && note?.status === "reviewed"
  // Name the driver who still has to acknowledge, then keep that name after they do.
  const driverAck = note
    ? driverAcknowledgementView({
        driverName:
          note.driver_copy_acknowledged_at && note.driver_copy_acknowledged_by_name
            ? note.driver_copy_acknowledged_by_name
            : note.driver_to_acknowledge_name,
        acknowledgedAt: note.driver_copy_acknowledged_at,
      })
    : null

  return (
    <section className="invoice-tax min-w-0">
      <div className="print:hidden">
        <PageHeader
          title={note?.note_number ?? "Invoice note"}
          description={
            note
              ? `${note.shop.name} · ${note.dispatch_number}`
              : "Invoice note"
          }
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link to="/invoices">Back</Link>
              </Button>
              {note ? (
                <>
                  <Button type="button" variant="outline" onClick={() => window.print()}>
                    Print or save as PDF
                  </Button>
                  {sheetDay ? (
                    <Button asChild variant="outline">
                      <Link to={`/invoices/day?date=${sheetDay}`}>Print day invoice note</Link>
                    </Button>
                  ) : null}
                </>
              ) : null}
            </div>
          }
        />
      </div>

      {detail.isLoading ? <LoadingBlock label="Loading invoice note" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          {detail.error.message}
        </p>
      ) : null}

      {note ? (
        <div className="grid gap-4">
          <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <StatusBadge tone={invoiceNoteStatusTone[note.status]}>
                {invoiceNoteStatusLabel[note.status]}
              </StatusBadge>
              <div className="flex flex-wrap gap-2">
                {canSendDriver ? (
                  <Button
                    type="button"
                    onClick={() => sendDriver.mutate()}
                    disabled={sendDriver.isPending}
                  >
                    {sendDriver.isPending ? "Sending" : "Send to driver"}
                  </Button>
                ) : null}
                {canSubmit ? (
                  <Button type="button" onClick={() => submit.mutate()} disabled={submit.isPending}>
                    Submit for review
                  </Button>
                ) : null}
                {canReview ? (
                  <Button type="button" onClick={() => review.mutate()} disabled={review.isPending}>
                    Review invoice
                  </Button>
                ) : null}
                {canCancel ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCancelOpen(true)}
                    disabled={cancel.isPending}
                  >
                    Cancel invoice
                  </Button>
                ) : null}
              </div>
            </div>
            {note.cancellation_reason ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Cancellation note: {note.cancellation_reason}
              </p>
            ) : null}
            {actionError ? (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {actionError}
              </p>
            ) : null}
          </div>

          <div className="print:hidden">
          <OperationalTimestamps
            title="Invoice timestamps"
            stamps={[
              { label: "Godown dispatch confirmed", at: note.dispatch_confirmed_at },
              { label: "Invoice note generated", at: note.created_at },
              { label: "Submitted for review", at: note.submitted_at },
              { label: "Reviewed", at: note.reviewed_at },
              { label: "Sent to driver", at: note.driver_copy_sent_at ?? null },
              {
                label: "Driver acknowledgement",
                at: note.driver_copy_acknowledged_at ?? null,
                content: driverAck ? (
                  <>
                    {driverAck.pendingLabel ? (
                      <dt className="text-slate-500">{driverAck.pendingLabel}</dt>
                    ) : null}
                    <dd className="font-medium text-foreground">{driverAck.driverName}</dd>
                    {driverAck.acknowledgedLabel ? (
                      <>
                        <dt className="mt-2 text-slate-500">{driverAck.acknowledgedLabel}</dt>
                        <dd
                          className={
                            driverAck.acknowledgedAt
                              ? "font-medium text-foreground"
                              : "text-muted-foreground"
                          }
                        >
                          {formatOperationalStamp(driverAck.acknowledgedAt)}
                        </dd>
                      </>
                    ) : null}
                  </>
                ) : null,
              },
              { label: "Stock onboarded", at: note.stock_onboarded_at ?? null },
            ]}
          />
          </div>

          <AppModal
            open={cancelOpen}
            onOpenChange={(open) => {
              setCancelOpen(open)
              if (!open) setCancelReason("")
            }}
            title="Cancel invoice note"
            description="A replacement can be prepared from the same dispatch after cancel. Stock is not changed."
            footer={
              <>
                <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
                  Keep invoice
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => cancel.mutate()}
                  disabled={cancel.isPending || cancelReason.trim().length < 1}
                >
                  {cancel.isPending ? "Cancelling" : "Cancel invoice"}
                </Button>
              </>
            }
          >
            <label className="grid gap-1 text-sm font-medium">
              Cancellation note
              <textarea
                className="min-h-20 rounded-lg border border-input px-3 py-2 text-sm font-normal"
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
                maxLength={500}
                required
                aria-label="Cancellation note"
              />
            </label>
          </AppModal>

          {note.status === "reviewed" && can("invoices.review") && tally.isSuccess ? (
            <TallyInvoicePanel noteId={noteId} version={note.version} reference={tallyReference} />
          ) : null}

          <DayInvoiceNote note={note} seller={seller} />

          {(note.credit_note_candidates ?? []).length > 0 ? (
            <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 print:hidden">
              <h2 className="text-sm font-semibold">Related returns</h2>
              <ul className="mt-3 space-y-3 text-sm">
                {note.credit_note_candidates.map((row) => (
                  <li
                    key={row.return_id}
                    className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span>
                      {row.return_number} · {row.status}
                    </span>
                    {row.existing_adjustment_id ? (
                      <Button asChild variant="outline" size="sm">
                        <Link to={`/credit-adjustments/${row.existing_adjustment_id}`}>
                          Open preview
                        </Link>
                      </Button>
                    ) : canPrepareCredit && row.credit_eligible ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => prepareCredit.mutate(row)}
                        disabled={prepareCredit.isPending}
                      >
                        Prepare credit adjustment
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

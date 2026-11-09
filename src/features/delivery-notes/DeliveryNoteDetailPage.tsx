/**
 * Delivery-note detail: compact workflow actions + embedded invoice-style DELIVERY NOTE.
 * Company-identity config warnings and history dumps stay off the main document view.
 */
import { useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DeliveryNoteDocument } from "@/features/delivery-notes/DeliveryNoteDocument"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  acknowledgeDeliveryNote,
  generateDeliveryNote,
  getCompanyPrintIdentity,
  getDeliveryNote,
  sendDeliveryNote,
  voidDeliveryNote,
  type DeliveryNoteStatus,
} from "@/lib/delivery-notes/api"
import {
  listShopTaxIdentities,
  listStatutorySellerIdentities,
  statutoryKeys,
} from "@/lib/statutory/api"

const tone: Record<DeliveryNoteStatus, StatusTone> = {
  draft: "neutral",
  generated: "info",
  sent: "warning",
  acknowledged: "success",
  voided: "danger",
}

export function DeliveryNoteDetailPage() {
  const { noteId = "" } = useParams()
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const [voidReason, setVoidReason] = useState("")
  const [confirmVoid, setConfirmVoid] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const [ackOpen, setAckOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  const detail = useQuery({
    queryKey: ["delivery-note", noteId],
    queryFn: () => getDeliveryNote(noteId),
    enabled: noteId !== "",
  })
  const identity = useQuery({
    queryKey: ["company-print-identity"],
    queryFn: getCompanyPrintIdentity,
    enabled:
      can("delivery_notes.issue") ||
      can("delivery_notes.acknowledge") ||
      can("operations.monitor"),
  })
  const sellers = useQuery({
    queryKey: statutoryKeys.sellers,
    queryFn: listStatutorySellerIdentities,
  })
  const shopTax = useQuery({
    queryKey: detail.data?.shop.id
      ? statutoryKeys.shops(detail.data.shop.id)
      : ["statutory-shop-tax", "none"],
    queryFn: () => listShopTaxIdentities(detail.data?.shop.id),
    enabled: Boolean(detail.data?.shop.id),
  })

  const note = detail.data?.delivery_note
  useDocumentTitle(note ? note.delivery_note_number : "Delivery note")

  const seller =
    sellers.data?.find((row) => row.status === "verified") ??
    sellers.data?.find((row) => row.status === "submitted") ??
    sellers.data?.[0] ??
    null
  const shopTaxRow =
    shopTax.data?.find((row) => row.status === "verified") ??
    shopTax.data?.find((row) => row.status === "submitted") ??
    shopTax.data?.[0] ??
    null

  const canIssue = can("delivery_notes.issue")
  const canAcknowledge = can("delivery_notes.acknowledge")
  const canGenerate = canIssue && note?.status === "draft"
  const canSend = canIssue && note?.status === "generated"
  const canAck = canAcknowledge && note?.status === "sent"
  const canVoid =
    canIssue && note != null && ["draft", "generated", "sent"].includes(note.status)
  const canPrint = note != null && ["generated", "sent", "acknowledged"].includes(note.status)

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
    await queryClient.invalidateQueries({ queryKey: ["delivery-note", noteId] })
    await queryClient.invalidateQueries({ queryKey: ["verified-orders-without-dn"] })
    await queryClient.invalidateQueries({ queryKey: ["company-print-identity"] })
  }

  const generate = useMutation({
    mutationFn: () => {
      if (!note) throw new Error("Delivery note is not loaded.")
      return generateDeliveryNote(note.id, note.version, `dn-generate-${crypto.randomUUID()}`)
    },
    onSuccess: async () => {
      setActionError(null)
      setActionSuccess("Delivery note generated.")
      await refresh()
    },
    onError: (error: Error) => {
      setActionSuccess(null)
      setActionError(error.message)
    },
  })

  const send = useMutation({
    mutationFn: () => {
      if (!note) throw new Error("Delivery note is not loaded.")
      return sendDeliveryNote(note.id, note.version, `dn-send-${crypto.randomUUID()}`)
    },
    onSuccess: async () => {
      setActionError(null)
      setActionSuccess("Delivery note sent to godown.")
      setSendOpen(false)
      await refresh()
    },
    onError: (error: Error) => {
      setActionSuccess(null)
      setActionError(error.message)
    },
  })

  const acknowledge = useMutation({
    mutationFn: () => {
      if (!note) throw new Error("Delivery note is not loaded.")
      return acknowledgeDeliveryNote(
        note.id,
        note.version,
        `dn-ack-${crypto.randomUUID()}`,
      )
    },
    onSuccess: async () => {
      setActionError(null)
      setActionSuccess("Delivery note acknowledged.")
      setAckOpen(false)
      await refresh()
    },
    onError: (error: Error) => {
      setActionSuccess(null)
      setActionError(error.message)
    },
  })

  const voidNote = useMutation({
    mutationFn: () => {
      if (!note) throw new Error("Delivery note is not loaded.")
      return voidDeliveryNote(
        note.id,
        note.version,
        voidReason,
        `dn-void-${crypto.randomUUID()}`,
      )
    },
    onSuccess: async () => {
      setActionError(null)
      setActionSuccess("Delivery note voided.")
      setVoidReason("")
      setConfirmVoid(false)
      await refresh()
    },
    onError: (error: Error) => {
      setActionSuccess(null)
      setActionError(error.message)
    },
  })

  const pending =
    generate.isPending || send.isPending || acknowledge.isPending || voidNote.isPending

  return (
    <section className="delivery-note min-w-0">
      <div className="print:hidden">
        <PageHeader
          title={note?.delivery_note_number ?? "Delivery note"}
          description={
            note && detail.data
              ? `${detail.data.shop.name} · ${detail.data.order.order_number}`
              : "Delivery note"
          }
          action={
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link to="/deliveries">Back</Link>
              </Button>
              {canPrint ? (
                <Button type="button" onClick={() => window.print()}>
                  Print
                </Button>
              ) : null}
            </div>
          }
        />
      </div>

      {detail.isLoading ? <LoadingBlock label="Loading delivery note" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm text-destructive print:hidden">
          {detail.error.message}
        </p>
      ) : null}

      {note && detail.data ? (
        <div className="grid gap-4">
          <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge tone={tone[note.status]}>{note.status}</StatusBadge>
                <p className="text-sm text-muted-foreground">Version {note.version}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canGenerate ? (
                  <Button onClick={() => generate.mutate()} disabled={pending}>
                    Generate
                  </Button>
                ) : null}
                {canSend ? (
                  <Button onClick={() => setSendOpen(true)} disabled={pending}>
                    Send to godown
                  </Button>
                ) : null}
                {canAck ? (
                  <Button onClick={() => setAckOpen(true)} disabled={pending}>
                    Acknowledge
                  </Button>
                ) : null}
              </div>
            </div>

            {actionSuccess ? (
              <p role="status" className="mt-3 text-sm text-emerald-700">
                {actionSuccess}
              </p>
            ) : null}
            {actionError ? (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {actionError}
              </p>
            ) : null}

            {canVoid ? (
              <div className="mt-4 grid gap-2 border-t border-slate-100 pt-4">
                <label className="grid gap-1 text-sm">
                  Void reason
                  <textarea
                    className="min-h-20 rounded-xl border bg-card px-3 py-2"
                    value={voidReason}
                    onChange={(event) => setVoidReason(event.target.value)}
                    maxLength={500}
                    required
                  />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={confirmVoid}
                    onChange={(event) => setConfirmVoid(event.target.checked)}
                  />
                  Confirm void
                </label>
                <Button
                  variant="destructive"
                  onClick={() => voidNote.mutate()}
                  disabled={pending || !confirmVoid || voidReason.trim().length < 1}
                  className="w-full sm:w-auto"
                >
                  Void delivery note
                </Button>
              </div>
            ) : null}
          </div>

          <DeliveryNoteDocument
            detail={detail.data}
            company={identity.data ?? null}
            seller={seller}
            shopTax={shopTaxRow}
          />
        </div>
      ) : null}

      <AppModal
        open={sendOpen}
        onOpenChange={setSendOpen}
        title="Send delivery note"
        description="Send this generated delivery note to the fulfilling godown manager."
        footer={
          <>
            <Button variant="outline" onClick={() => setSendOpen(false)} disabled={send.isPending}>
              Cancel
            </Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending}>
              Confirm send
            </Button>
          </>
        }
      />

      <AppModal
        open={ackOpen}
        onOpenChange={setAckOpen}
        title="Acknowledge receipt"
        description="Confirm that this godown has received the delivery note. This does not change stock."
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setAckOpen(false)}
              disabled={acknowledge.isPending}
            >
              Cancel
            </Button>
            <Button onClick={() => acknowledge.mutate()} disabled={acknowledge.isPending}>
              Confirm acknowledgement
            </Button>
          </>
        }
      />
    </section>
  )
}

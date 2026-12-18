/**
 * Delivery-note detail: compact workflow actions + embedded invoice-style DELIVERY NOTE.
 * Create already generates a usable note; this screen does not show draft/version/void.
 */
import { useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DeliveryNoteDocument } from "@/features/delivery-notes/DeliveryNoteDocument"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { OperationalTimestamps } from "@/components/shared/OperationalTimestamps"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  deliveryNoteIdempotencyKey,
  generateDeliveryNote,
  getCompanyPrintIdentity,
  getDeliveryNote,
  type DeliveryNoteStatus,
} from "@/lib/delivery-notes/api"
import { sendDeliveryNoteToGodownManager } from "@/lib/delivery-notes/send-to-godown"
import {
  deliveryScheduleKeys,
  listDeliverySchedule,
  scheduleIdempotencyKey,
} from "@/lib/delivery-schedule/api"
import { formatDay } from "@/lib/delivery-schedule/rules"
import { plannedVehicleLabel } from "@/lib/delivery-schedule/vehicle-plan"
import { getDeliveryNoteLoadWeight } from "@/lib/orders/api"
import { loadWeightLabel } from "@/lib/products/weight"
import {
  listShopTaxIdentities,
  listStatutorySellerIdentities,
  statutoryKeys,
} from "@/lib/statutory/api"

const tone: Record<Exclude<DeliveryNoteStatus, "draft">, StatusTone> = {
  generated: "info",
  sent: "warning",
  acknowledged: "success",
  voided: "danger",
}

/**
 * Note status "sent" only means the note was issued. The Godown Manager sees it
 * after the matching run sheet is sent.
 */
function statusLabel(
  status: Exclude<DeliveryNoteStatus, "draft">,
  deliveryDate?: string | null,
  withGodown = false,
) {
  switch (status) {
    case "generated":
      return "Ready"
    case "sent":
      if (!withGodown) return "Ready to send"
      return deliveryDate ? `With Godown Manager · ${formatDay(deliveryDate)}` : "With Godown Manager"
    case "acknowledged":
      return "Accepted by Godown Manager"
    case "voided":
      return "Voided"
  }
}

export function DeliveryNoteDetailPage() {
  const { noteId = "" } = useParams()
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const [sendOpen, setSendOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  const detail = useQuery({
    queryKey: ["delivery-note", noteId],
    queryFn: () => getDeliveryNote(noteId),
    enabled: noteId !== "",
  })
  // Sent notes stay "sent" after the run sheet goes out, so the plan row tells us
  // whether the Godown Manager already has this note.
  const schedule = useQuery({
    queryKey: deliveryScheduleKeys.schedule,
    queryFn: listDeliverySchedule,
    enabled:
      detail.data?.delivery_note.status === "sent" &&
      (can("delivery_runs.manage") || can("delivery_notes.schedule")),
  })
  const loadWeight = useQuery({
    queryKey: ["delivery-note-load-weight", noteId],
    queryFn: () => getDeliveryNoteLoadWeight(noteId),
    enabled: noteId !== "",
  })
  const identity = useQuery({
    queryKey: ["company-print-identity"],
    queryFn: getCompanyPrintIdentity,
    enabled:
      can("delivery_notes.issue") ||
      can("delivery_notes.schedule") ||
      can("delivery_runs.receive") ||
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
  const canManage = can("delivery_runs.manage")
  const canSchedule = can("delivery_notes.schedule")
  // Legacy notes created before one-step generate may still be draft.
  const canGenerate = canIssue && note?.status === "draft"
  const scheduleRow = schedule.data?.find((row) => row.delivery_note_id === note?.id)
  const runWithGodown =
    can("delivery_runs.receive") ||
    scheduleRow?.run_status === "sent" ||
    scheduleRow?.run_status === "acknowledged"
  // Generated notes, and sent notes whose run sheet never reached the Godown Manager.
  const canSend =
    canIssue &&
    canManage &&
    (note?.status === "generated" ||
      (note?.status === "sent" && schedule.isFetched && !runWithGodown))
  // The Office Manager continues from here in the delivery plan after the handoff.
  const canPlan =
    canSchedule &&
    note?.status === "sent" &&
    (runWithGodown || schedule.isError)
  const canPrint = note != null && ["generated", "sent", "acknowledged"].includes(note.status)

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
    await queryClient.invalidateQueries({ queryKey: ["delivery-note", noteId] })
    await queryClient.invalidateQueries({ queryKey: ["verified-orders-without-dn"] })
    await queryClient.invalidateQueries({ queryKey: ["company-print-identity"] })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
  }

  const generate = useMutation({
    mutationFn: () => {
      if (!note) throw new Error("Delivery note is not loaded.")
      return generateDeliveryNote(
        note.id,
        note.version,
        deliveryNoteIdempotencyKey("dn-generate"),
      )
    },
    onSuccess: async () => {
      setActionError(null)
      setActionSuccess("Delivery note is ready.")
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
      return sendDeliveryNoteToGodownManager({
        noteId: note.id,
        status: note.status,
        version: note.version,
        sendKey: deliveryNoteIdempotencyKey("dn-send"),
        runKey: scheduleIdempotencyKey("dr-send"),
      })
    },
    onSuccess: async () => {
      setActionError(null)
      setActionSuccess("Delivery note sent to the Godown Manager.")
      setSendOpen(false)
      await refresh()
    },
    onError: (error: Error) => {
      setActionSuccess(null)
      setActionError(error.message)
    },
  })

  const pending = generate.isPending || send.isPending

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
                {note.status !== "draft" ? (
                  <StatusBadge tone={tone[note.status]}>
                    {statusLabel(note.status, note.delivery_date, runWithGodown)}
                  </StatusBadge>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {canGenerate ? (
                  <Button onClick={() => generate.mutate()} disabled={pending}>
                    Prepare note
                  </Button>
                ) : null}
                {canSend ? (
                  <Button onClick={() => setSendOpen(true)} disabled={pending}>
                    Send to Godown Manager
                  </Button>
                ) : null}
                {canPlan ? (
                  <Button asChild>
                    <Link to="/delivery-plan">
                      {note.delivery_date ? "Open delivery plan" : "Set delivery date"}
                    </Link>
                  </Button>
                ) : null}
              </div>
            </div>

            <p className="mt-3 text-sm text-muted-foreground">
              Total containment weight:{" "}
              <span className="font-medium text-foreground">
                {loadWeight.isLoading ? "Loading…" : loadWeightLabel(loadWeight.data)}
              </span>
            </p>
            {note.delivery_date || note.delivery_person_name ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {note.delivery_date ? (
                  <>
                    Delivery{" "}
                    <span className="font-medium text-foreground">
                      {formatDay(note.delivery_date)}
                    </span>
                  </>
                ) : null}
                {note.delivery_date && note.delivery_person_name ? " · " : null}
                {note.delivery_person_name ? (
                  <>
                    Person{" "}
                    <span className="font-medium text-foreground">
                      {note.delivery_person_name}
                    </span>
                  </>
                ) : null}
              </p>
            ) : null}

            <div className="mt-3">
              <OperationalTimestamps
                title="Delivery note timestamps"
                stamps={[
                  { label: "Note created", at: note.created_at },
                  { label: "Note generated", at: note.generated_at },
                  {
                    label: "Sent to Godown Manager",
                    at: runWithGodown ? note.sent_at : null,
                  },
                  { label: "Delivery scheduled", at: note.scheduled_at ?? null },
                  { label: "Accepted by Godown Manager", at: note.acknowledged_at },
                ]}
              />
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
          </div>

          <DeliveryNoteDocument
            detail={detail.data}
            company={identity.data ?? null}
            seller={seller}
            shopTax={shopTaxRow}
            deliveryPersonName={note.delivery_person_name}
            vehicleLabel={plannedVehicleLabel(note.delivery_date, note.delivery_person_id)}
          />
        </div>
      ) : null}

      <AppModal
        open={sendOpen}
        onOpenChange={setSendOpen}
        title="Send to Godown Manager"
        description="Send this delivery note to the Godown Manager. Clear shop routes put it on that day's run sheet."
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
      >
        <p className="text-sm text-muted-foreground">
          Stock does not change on send. Stock is held when the Godown Manager accepts the run
          sheet the day before delivery.
        </p>
      </AppModal>
    </section>
  )
}

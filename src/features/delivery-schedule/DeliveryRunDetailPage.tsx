/**
 * One run sheet: every delivery note one delivery person carries on one day.
 *
 * - Office Manager: reviews a draft sheet, sends it to the Godown Manager, or cancels it.
 * - Godown Manager: sees the products pooled across the sheet, accepts it (which holds stock for
 *   each order), then packs from the linked packing requests.
 */
import { useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { OperationalTimestamps } from "@/components/shared/OperationalTimestamps"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  acknowledgeDeliveryRun,
  cancelDeliveryRun,
  deliveryScheduleKeys,
  getDeliveryRun,
  scheduleIdempotencyKey,
  sendDeliveryRun,
  type DeliveryRunDetail,
} from "@/lib/delivery-schedule/api"
import {
  allocationLabel,
  allocationTone,
  formatDay,
  packingActionLabel,
  runStatusLabel,
  runStatusTone,
} from "@/lib/delivery-schedule/rules"
import { notify } from "@/lib/utilities/notify"

type Confirm = "send" | "cancel" | "accept" | null

/** Notes the server dropped when sending because they changed after being added. */
function removedNoteNumbers(detail: DeliveryRunDetail): string[] {
  const sent = [...detail.events].reverse().find((event) => event.event_type === "sent")
  const removed = sent?.payload?.removed
  if (!Array.isArray(removed)) return []
  return removed
    .map((entry) => (entry as { delivery_note_number?: string }).delivery_note_number)
    .filter((value): value is string => typeof value === "string")
}

export function DeliveryRunDetailPage() {
  const { runId = "" } = useParams()
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const [confirm, setConfirm] = useState<Confirm>(null)
  // One key per confirm dialog opening, so a retry after a dropped connection replays safely.
  const [actionKey, setActionKey] = useState(() => scheduleIdempotencyKey("dr-action"))

  const detail = useQuery({
    queryKey: deliveryScheduleKeys.run(runId),
    queryFn: () => getDeliveryRun(runId),
    enabled: runId !== "",
  })

  const run = detail.data?.run
  useDocumentTitle(run ? run.run_number : "Run sheet")

  const canManage = can("delivery_runs.manage")
  const canAccept = can("delivery_runs.receive") && can("picking.allocate")
  const canAllocate = can("picking.allocate")
  const canOpenPacking =
    can("picking.execute") || can("picking.manage") || can("picking.allocate")
  const packingStops = (detail.data?.notes ?? []).filter((note) => note.picking)

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.run(runId) })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
    await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
    await queryClient.invalidateQueries({ queryKey: ["picking-queue"] })
  }

  function open(kind: Exclude<Confirm, null>) {
    setActionKey(scheduleIdempotencyKey("dr-action"))
    setConfirm(kind)
  }

  const send = useMutation({
    mutationFn: () => {
      if (!run) throw new Error("Run sheet is not loaded.")
      return sendDeliveryRun({
        runId: run.id,
        expectedVersion: run.version,
        idempotencyKey: actionKey,
      })
    },
    onSuccess: async (result) => {
      const dropped = removedNoteNumbers(result)
      notify.success(
        dropped.length > 0
          ? `Sent. ${dropped.join(", ")} changed since it was added and was left off the sheet.`
          : "Run sheet sent to the Godown Manager.",
      )
      setConfirm(null)
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const cancel = useMutation({
    mutationFn: () => {
      if (!run) throw new Error("Run sheet is not loaded.")
      return cancelDeliveryRun({
        runId: run.id,
        expectedVersion: run.version,
        idempotencyKey: actionKey,
      })
    },
    onSuccess: async () => {
      notify.success("Run sheet cancelled. Its delivery notes can be built into a sheet again.")
      setConfirm(null)
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const accept = useMutation({
    mutationFn: () => {
      if (!run) throw new Error("Run sheet is not loaded.")
      return acknowledgeDeliveryRun({
        runId: run.id,
        expectedVersion: run.version,
        idempotencyKey: actionKey,
      })
    },
    // Close first so a second click cannot race the refresh.
    onMutate: () => setConfirm(null),
    onSuccess: async (result) => {
      const blocked = result.notes.filter((note) => note.allocation_status === "blocked").length
      if (blocked > 0) {
        notify.error(
          `Accepted, but ${blocked} ${blocked === 1 ? "order needs" : "orders need"} attention. See below.`,
        )
      } else {
        notify.success("Run sheet accepted and stock held. Start packing next.")
      }
      await refresh()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const pending = send.isPending || cancel.isPending || accept.isPending

  return (
    <section className="min-w-0">
      <PageHeader
        title={run?.run_number ?? "Run sheet"}
        description={
          run
            ? `${formatDay(run.delivery_date)} · ${run.delivery_person_name ?? "Driver"}`
            : "Run sheet"
        }
        action={
          <div className="flex flex-wrap gap-2">
            {/* After accept, packing is the next warehouse step and must stay visible without scrolling. */}
            {canOpenPacking && packingStops.length === 1 && packingStops[0]?.picking ? (
              <Button asChild>
                <Link to={`/picking/${packingStops[0].picking.id}`}>
                  {packingActionLabel(packingStops[0].picking.status)}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link to="/delivery-plan">Back</Link>
            </Button>
          </div>
        }
      />

      {detail.isLoading ? <LoadingBlock label="Loading run sheet" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm text-destructive">
          {detail.error.message}
        </p>
      ) : null}

      {run && detail.data ? (
        <div className="grid gap-6">
          <div className="rounded-2xl bg-card p-4 ring-1 ring-border">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <StatusBadge tone={runStatusTone(run.status)}>{runStatusLabel(run.status)}</StatusBadge>
              <div className="flex flex-wrap gap-2">
                {canManage && run.status === "draft" ? (
                  <>
                    <Button variant="outline" disabled={pending} onClick={() => open("cancel")}>
                      Cancel run sheet
                    </Button>
                    <Button disabled={pending} onClick={() => open("send")}>
                      Send to Godown Manager
                    </Button>
                  </>
                ) : null}
                {canAccept && run.status === "sent" ? (
                  <Button disabled={pending} onClick={() => open("accept")}>
                    Accept and hold stock
                  </Button>
                ) : null}
              </div>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {detail.data.notes.length}{" "}
              {detail.data.notes.length === 1 ? "delivery note" : "delivery notes"} ·{" "}
              {detail.data.products.reduce((sum, product) => sum + product.total_cases, 0)} cases
              {run.godown_name ? ` · ${run.godown_name}` : ""}
            </p>
            <div className="mt-3">
              <OperationalTimestamps
                title="Run sheet timestamps"
                stamps={[
                  { label: "Built", at: run.created_at },
                  { label: "Sent to Godown Manager", at: run.sent_at },
                  { label: "Accepted", at: run.acknowledged_at },
                  { label: "Cancelled", at: run.cancelled_at },
                ]}
              />
            </div>
          </div>

          {canOpenPacking && packingStops.length > 0 ? (
            <section aria-labelledby="packing-heading" className="grid gap-2">
              <h2 id="packing-heading" className="text-sm font-medium">
                Packing
              </h2>
              <p className="text-sm text-muted-foreground">
                Stock is held. Pack each stop before dispatch.
              </p>
              <ul className="grid gap-2">
                {packingStops.map((note) =>
                  note.picking ? (
                    <li
                      key={note.run_note_id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card p-4 ring-1 ring-border"
                    >
                      <span className="text-sm">
                        <span className="font-medium">{note.shop_name}</span>
                        <span className="text-muted-foreground">
                          {` · ${note.picking.request_number} · ${note.total_cases} cases`}
                        </span>
                      </span>
                      <Button asChild>
                        <Link to={`/picking/${note.picking.id}`}>
                          {packingActionLabel(note.picking.status)} {note.picking.request_number}
                        </Link>
                      </Button>
                    </li>
                  ) : null,
                )}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="pool-heading" className="grid gap-2">
            <h2 id="pool-heading" className="text-sm font-medium">
              Products to prepare
            </h2>
            {detail.data.products.length === 0 ? (
              <p className="text-sm text-muted-foreground">No products on this run sheet.</p>
            ) : (
              <ul className="grid gap-1 rounded-2xl bg-card p-4 ring-1 ring-border">
                {detail.data.products.map((product) => (
                  <li
                    key={product.product_id}
                    className="flex items-baseline justify-between gap-3 text-sm"
                  >
                    <span className="min-w-0">
                      {product.product_name}
                      <span className="ml-2 text-muted-foreground">{product.sku}</span>
                    </span>
                    <span className="font-medium">{product.total_cases} cases</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="stops-heading" className="grid gap-2">
            <h2 id="stops-heading" className="text-sm font-medium">
              Stops in visit order
            </h2>
            <ol className="grid gap-2">
              {detail.data.notes.map((note) => (
                <li key={note.run_note_id} className="rounded-2xl bg-card p-4 ring-1 ring-border">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-full bg-muted text-xs font-medium">
                      {note.stop_sequence}
                    </span>
                    <p className="font-medium">{note.shop_name}</p>
                    {run.status === "acknowledged" ? (
                      <StatusBadge tone={allocationTone(note.allocation_status)}>
                        {allocationLabel(note.allocation_status)}
                      </StatusBadge>
                    ) : null}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    <Link
                      to={`/deliveries/${note.delivery_note_id}`}
                      className="underline-offset-2 hover:underline"
                    >
                      {note.delivery_note_number}
                    </Link>
                    {" · "}Order {note.order_number}
                    {note.route_name ? ` · ${note.route_name}` : ""} · {note.total_cases} cases
                  </p>
                  {note.shop_address || note.shop_phone ? (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {[note.shop_address, note.shop_phone].filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                  <ul className="mt-2 grid gap-0.5 text-sm">
                    {note.lines.map((line) => (
                      <li key={line.product_id} className="flex justify-between gap-3">
                        <span className="min-w-0">{line.product_name}</span>
                        <span className="text-muted-foreground">{line.requested_cases} cases</span>
                      </li>
                    ))}
                  </ul>
                  {note.allocation_status === "blocked" && note.allocation_message ? (
                    <p role="alert" className="mt-2 text-sm text-destructive">
                      {note.allocation_message}
                    </p>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {canOpenPacking && note.picking ? (
                      <Button asChild size="sm">
                        <Link to={`/picking/${note.picking.id}`}>
                          {packingActionLabel(note.picking.status)} {note.picking.request_number}
                        </Link>
                      </Button>
                    ) : null}
                    {/* A blocked order is retried on the allocation page once stock is sorted out. */}
                    {note.allocation_status === "blocked" && canAllocate ? (
                      <Button asChild variant="outline" size="sm">
                        <Link to={`/picking/allocate/${note.order_id}`}>Allocate stock</Link>
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      ) : null}

      <AppModal
        open={confirm === "send"}
        onOpenChange={(next) => !next && !send.isPending && setConfirm(null)}
        title="Send to Godown Manager"
        description={`Send ${run?.run_number ?? "this run sheet"} so the Godown Manager can prepare it.`}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={send.isPending}>
              Back
            </Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending}>
              Confirm send
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Delivery notes that changed since they were added (order held or cancelled, or moved to
          another day or person) are left off the sheet automatically. Stock is held when the
          Godown Manager accepts the sheet.
        </p>
      </AppModal>

      <AppModal
        open={confirm === "cancel"}
        onOpenChange={(next) => !next && !cancel.isPending && setConfirm(null)}
        title="Cancel run sheet"
        description="Its delivery notes go back to the schedule so they can be built into a sheet again."
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={cancel.isPending}>
              Keep run sheet
            </Button>
            <Button
              variant="destructive"
              onClick={() => cancel.mutate()}
              disabled={cancel.isPending}
            >
              Cancel run sheet
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">Nothing has been sent to the Godown Manager yet.</p>
      </AppModal>

      <AppModal
        open={confirm === "accept"}
        onOpenChange={(next) => !next && setConfirm(null)}
        title="Accept run sheet"
        description="Confirm you have received this run sheet and will pack it."
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Back
            </Button>
            <Button onClick={() => accept.mutate()}>Confirm accept</Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Stock is held for every order on the sheet. An order that cannot be fully allocated is
          flagged here so you can sort it out without holding up the others.
        </p>
      </AppModal>
    </section>
  )
}

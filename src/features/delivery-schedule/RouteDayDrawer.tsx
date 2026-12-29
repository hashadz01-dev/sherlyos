/**
 * Centered dialog for one route-day: vehicle (with max kg), driver, helpers, orders, notes.
 */
import { useEffect, useState } from "react"
import { Link } from "react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DeliveryNoteDocument } from "@/features/delivery-notes/DeliveryNoteDocument"
import type { DeliveryNoteRow } from "@/lib/delivery-notes/api"
import { getCompanyPrintIdentity, getDeliveryNote, getDeliveryNotes } from "@/lib/delivery-notes/api"
import { getCompanyBillDetails, tallyInvoiceKeys } from "@/lib/invoices/tally-invoice"
import {
  planOrderPackSummary,
  type PlanOrderAvailability,
} from "@/lib/delivery-notes/plan-availability"
import type { AssignableVehicle } from "@/lib/dispatch/api"
import type { DeliveryPersonOption, PlanHelperOption, ScheduleRow } from "@/lib/delivery-schedule/api"
import {
  allReviewNotesViewed,
  reviewNotesForRoute,
} from "@/lib/delivery-schedule/note-review"
import {
  ROUTE_DAY_CREW_REQUIRED,
  routeDayCrewReady,
} from "@/lib/delivery-schedule/route-day-crew"
import { formatDay } from "@/lib/delivery-schedule/rules"
import { planVehicleOptionLabel } from "@/lib/delivery-schedule/vehicle-label"
import { type RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"
import type { LoadWeightSummary } from "@/lib/products/weight"
import {
  assessPlanLoad,
  capacityStatusLabel,
  formatKgPlain,
  formatPayloadKg,
  normalizeCapacityStatus,
} from "@/lib/vehicles/capacity"

export function RouteDayDrawer({
  row,
  vehicles,
  drivers,
  helpers,
  canManage,
  canIssue,
  open,
  pending,
  creating,
  sending,
  generatedNotes,
  scheduleNotes,
  viewedNoteIds,
  onOpenChange,
  onSaveCrew,
  onCreateNotes,
  onSendToGodown,
  onNoteViewed,
  packByOrderId,
  load,
}: {
  row: RouteDayPlanRow | null
  vehicles: AssignableVehicle[]
  drivers: DeliveryPersonOption[]
  helpers: PlanHelperOption[]
  canManage: boolean
  canIssue: boolean
  open: boolean
  pending: boolean
  creating: boolean
  sending: boolean
  generatedNotes: DeliveryNoteRow[]
  scheduleNotes: ScheduleRow[]
  viewedNoteIds: ReadonlySet<string>
  onOpenChange: (open: boolean) => void
  onSaveCrew: (input: {
    row: RouteDayPlanRow
    vehicleId: string | null
    driverId: string | null
    helperIds: string[]
  }) => void | Promise<unknown>
  onCreateNotes: (row: RouteDayPlanRow) => void
  onSendToGodown: (row: RouteDayPlanRow) => void
  onNoteViewed: (noteId: string) => void
  packByOrderId?: Record<string, PlanOrderAvailability>
  load?: LoadWeightSummary
}) {
  const [vehicleId, setVehicleId] = useState("")
  const [driverId, setDriverId] = useState("")
  const [helperSlots, setHelperSlots] = useState<string[]>([])

  // Reset the form whenever a different route-day opens.
  useEffect(() => {
    if (!open || !row) return
    setVehicleId(row.vehicleId ?? "")
    setDriverId(row.deliveryPersonId ?? "")
    setHelperSlots(row.helpers.map((helper) => helper.id))
    // Only re-seed when the open route-day changes, so Add helper is not wiped mid-edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, row?.key, row?.deliveryDate])

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId) ?? null
  const chosenHelpers = helperSlots.filter(Boolean)
  const busy = pending || sending || creating
  const reviewNotes = row ? reviewNotesForRoute(row, generatedNotes, scheduleNotes) : []
  const queryClient = useQueryClient()
  const reviewNoteIds = reviewNotes.map((note) => note.id)
  // Prefetch every note on this route-day in one RPC so each preview hits cache.
  useQuery({
    queryKey: ["delivery-notes-batch", reviewNoteIds.join(",")],
    queryFn: async () => {
      const details = await getDeliveryNotes(reviewNoteIds)
      for (const detail of details) {
        const id = detail.delivery_note?.id
        if (id) queryClient.setQueryData(["delivery-note", id], detail)
      }
      return details
    },
    enabled: open && reviewNoteIds.length > 0,
  })
  const canCreateNotes = Boolean(row && canIssue && row.pendingCount > 0)
  const packBlocked = Boolean(
    row?.pendingOrders.some((order) => {
      const pack = packByOrderId?.[order.id]
      return Boolean(pack && !pack.can_pack)
    }),
  )
  const notesViewed = allReviewNotesViewed(reviewNotes, viewedNoteIds)
  // Use the form values, because Send saves the crew before the handoff.
  const crewReady = routeDayCrewReady({
    vehicleId: vehicleId || null,
    deliveryPersonId: driverId || null,
    helpers: chosenHelpers.map((id) => ({ id, full_name: "" })),
  })
  const canSendToGodown = Boolean(
    row &&
      canManage &&
      row.pendingCount === 0 &&
      (!row.runStatus || row.runStatus === "draft") &&
      notesViewed,
  )
  const assessment = assessPlanLoad({
    vehicleAssigned: Boolean(selectedVehicle),
    capacityKg: selectedVehicle?.capacity_kg ?? row?.vehicleCapacityKg,
    capacityStatus: selectedVehicle?.capacity_status ?? row?.vehicleCapacityStatus,
    load,
  })
  const status = selectedVehicle
    ? normalizeCapacityStatus(selectedVehicle.capacity_status, selectedVehicle.capacity_kg)
    : null

  async function saveCrew() {
    if (!row || !canManage) {
      onOpenChange(false)
      return
    }
    try {
      await onSaveCrew({
        row,
        vehicleId: vehicleId || null,
        driverId: driverId || null,
        helperIds: helperSlots.filter(Boolean),
      })
      onOpenChange(false)
    } catch {
      // Parent mutation already surfaces the error; keep the box open to retry.
    }
  }

  /** Persist crew first so the Store Keeper sees the vehicle and helpers on the sheet. */
  async function sendToGodown() {
    if (!row || !canSendToGodown || busy || !crewReady) return
    if (canManage) {
      try {
        await onSaveCrew({
          row,
          vehicleId: vehicleId || null,
          driverId: driverId || null,
          helperIds: helperSlots.filter(Boolean),
        })
      } catch {
        return
      }
    }
    onSendToGodown({
      ...row,
      deliveryPersonId: driverId || row.deliveryPersonId,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Receipt-style card: centered, generously rounded, no horizontal overflow. */}
      <DialogContent className="flex w-[min(94vw,42rem)] max-w-none flex-col gap-0 overflow-hidden rounded-[1.35rem] bg-white p-0 text-slate-950 shadow-[0_24px_64px_rgba(15,23,42,0.22)] sm:max-w-none">
        {row ? (
          <>
          <div className="flex max-h-[min(76vh,680px)] min-w-0 flex-col gap-4 overflow-x-hidden overflow-y-auto px-6 py-5">
            <DialogHeader className="space-y-1 pr-8 text-left">
              <DialogTitle className="text-lg font-semibold text-[#0a3f78]">{row.routeName}</DialogTitle>
              <DialogDescription className="text-sm text-[#5a7f9f]">
                {formatDay(row.deliveryDate)}
                {row.routeList ? ` · ${row.routeList}` : ""} · {row.deliveryPersonName}
              </DialogDescription>
            </DialogHeader>

            {row.runId ? (
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to={`/delivery-plan/runs/${row.runId}`}>
                    {row.runNumber ?? "Open run sheet"}
                  </Link>
                </Button>
              </div>
            ) : null}

            <section className="grid gap-3">
              <h3 className="text-sm font-medium text-[#0a3f78]">Vehicle &amp; crew</h3>

              {canManage ? (
                <>
                  <label className="grid gap-1 text-sm font-medium text-[#0a3f78]">
                    Vehicle
                    <select
                      className="h-10 w-full min-w-0 rounded-xl border border-input bg-white px-2.5 text-sm font-normal"
                      value={vehicleId}
                      disabled={busy}
                      onChange={(event) => setVehicleId(event.target.value)}
                      aria-label="Assign vehicle"
                    >
                      <option value="">Select vehicle</option>
                      {vehicles.map((vehicle) => (
                        <option key={vehicle.id} value={vehicle.id} disabled={vehicle.in_use}>
                          {planVehicleOptionLabel(vehicle)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedVehicle ? (
                    <VehicleLoadSummary
                      vehicle={selectedVehicle}
                      statusLabel={capacityStatusLabel(status)}
                      assessment={assessment}
                      driverName={
                        drivers.find((driver) => driver.id === driverId)?.full_name ??
                        row.deliveryPersonName
                      }
                      routeName={row.routeName}
                    />
                  ) : vehicles.length === 0 ? (
                    <p className="text-sm text-[#5a7f9f]">No active vehicles available.</p>
                  ) : null}

                  <label className="grid gap-1 text-sm font-medium text-[#0a3f78]">
                    Driver
                    <select
                      className="h-10 w-full min-w-0 rounded-xl border border-input bg-white px-2.5 text-sm font-normal"
                      value={driverId}
                      disabled={busy}
                      onChange={(event) => setDriverId(event.target.value)}
                      aria-label="Assign driver"
                    >
                      <option value="">Select driver</option>
                      {drivers.map((driver) => (
                        <option key={driver.id} value={driver.id}>
                          {driver.full_name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="grid gap-2">
                    <p className="text-sm font-medium text-[#0a3f78]">Helpers</p>
                    {helperSlots.map((helperId, index) => (
                      <div key={`${index}-${helperId || "empty"}`} className="flex gap-2">
                        <select
                          className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-white px-2.5 text-sm"
                          value={helperId}
                          disabled={busy}
                          aria-label={`Helper ${index + 1}`}
                          onChange={(event) => {
                            const next = helperSlots.map((id, slot) =>
                              slot === index ? event.target.value : id,
                            )
                            setHelperSlots(next)
                          }}
                        >
                          <option value="">Select helper</option>
                          {helpers.map((helper) => {
                            const taken =
                              chosenHelpers.includes(helper.id) && helper.id !== helperId
                            return (
                              <option key={helper.id} value={helper.id} disabled={taken}>
                                {helper.full_name}
                              </option>
                            )
                          })}
                        </select>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setHelperSlots((current) =>
                              current.filter((_, slot) => slot !== index),
                            )
                          }}
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || helpers.length === 0}
                      className="w-full rounded-xl"
                      onClick={() => setHelperSlots((current) => [...current, ""])}
                    >
                      Add helper
                    </Button>
                    {helpers.length === 0 ? (
                      <p className="text-sm text-[#5a7f9f]">No active helpers available.</p>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm">
                    Vehicle: {row.vehicleLabel ?? "No vehicle assigned"}
                    {row.vehicleCapacityKg != null
                      ? ` · ${formatPayloadKg(row.vehicleCapacityKg)} · ${capacityStatusLabel(
                          normalizeCapacityStatus(row.vehicleCapacityStatus, row.vehicleCapacityKg),
                        )}`
                      : row.vehicleId
                        ? " · Capacity Not Configured"
                        : ""}
                  </p>
                  {row.vehicleId ? (
                    <p className="text-sm text-[#5a7f9f]">
                      Load: {assessment.label}
                      {assessment.loadKg != null ? ` · ${formatKgPlain(assessment.loadKg)}` : ""}
                    </p>
                  ) : null}
                  <p className="text-sm">Driver: {row.deliveryPersonName}</p>
                  <p className="text-sm">
                    Helpers:{" "}
                    {row.helpers.length > 0
                      ? row.helpers.map((helper) => helper.full_name).join(", ")
                      : "None"}
                  </p>
                </>
              )}
            </section>

            {row.pendingOrders.length > 0 ? (
              <section className="grid gap-2">
                <h3 className="text-sm font-medium text-[#0a3f78]">
                  Verified orders ({row.pendingOrders.length})
                </h3>
                <ul className="space-y-2">
                  {row.pendingOrders.map((order) => {
                    const pack = packByOrderId?.[order.id]
                    const packBlock = pack ? planOrderPackSummary(pack) : null
                    return (
                    <li
                      key={order.id}
                      className="rounded-md border border-amber-200 bg-amber-50/80 px-3 py-2 text-sm"
                    >
                      <Link
                        to={`/orders/${order.id}`}
                        className="font-medium text-[#0a3f78] underline-offset-2 hover:underline"
                      >
                        {order.order_number}
                      </Link>
                      <p className="text-[#5a7f9f]">
                        {order.shop_name ?? "Shop"}
                        {order.salesperson_name ? ` · ${order.salesperson_name}` : ""}
                      </p>
                      {packBlock ? (
                        <p role="alert" className="mt-1 text-destructive">
                          {packBlock}
                        </p>
                      ) : null}
                    </li>
                    )
                  })}
                </ul>
              </section>
            ) : null}

            {reviewNotes.length > 0 ? (
              <section className="grid gap-3">
                <h3 className="text-sm font-medium text-[#0a3f78]">
                  Delivery notes ({reviewNotes.length})
                </h3>
                {reviewNotes.map((note) => (
                  <PlanDeliveryNotePreview
                    key={note.id}
                    noteId={note.id}
                    onViewed={onNoteViewed}
                    deliveryDate={row.deliveryDate}
                    deliveryPersonName={
                      drivers.find((driver) => driver.id === driverId)?.full_name ??
                      (row.deliveryPersonId ? row.deliveryPersonName : null)
                    }
                    vehicleLabel={
                      selectedVehicle
                        ? `${selectedVehicle.display_name} · ${selectedVehicle.registration_number}`
                        : row.vehicleLabel
                    }
                  />
                ))}
                {!notesViewed ? (
                  <p className="text-sm text-[#5a7f9f]">
                    Review the delivery note above, then send it to the Store Keeper.
                  </p>
                ) : !crewReady ? (
                  <p className="text-sm text-[#5a7f9f]">{ROUTE_DAY_CREW_REQUIRED}</p>
                ) : null}
              </section>
            ) : null}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-[#e4f0f9] bg-white px-6 py-4">
            {canCreateNotes ? (
              <Button
                type="button"
                disabled={busy || packBlocked}
                onClick={() => row && onCreateNotes(row)}
              >
                {creating ? "Creating…" : "Create delivery note"}
              </Button>
            ) : null}
            {canSendToGodown ? (
              <Button
                type="button"
                disabled={busy || !crewReady}
                onClick={() => void sendToGodown()}
              >
                {sending ? "Sending…" : "Send to Store Keeper"}
              </Button>
            ) : null}
            {canManage ? (
              <Button
                type="button"
                variant={canCreateNotes || canSendToGodown ? "outline" : "default"}
                disabled={busy}
                onClick={() => void saveCrew()}
              >
                {pending && !sending && !creating ? "Saving…" : "Save"}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
          </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** Loads the created note so the Office Manager can review it before the Godown send. */
function PlanDeliveryNotePreview({
  noteId,
  onViewed,
  deliveryDate,
  deliveryPersonName,
  vehicleLabel,
}: {
  noteId: string
  onViewed: (noteId: string) => void
  deliveryDate: string
  deliveryPersonName: string | null
  vehicleLabel: string | null
}) {
  const detail = useQuery({
    queryKey: ["delivery-note", noteId],
    queryFn: () => getDeliveryNote(noteId),
  })
  const identity = useQuery({
    queryKey: ["company-print-identity"],
    queryFn: getCompanyPrintIdentity,
  })
  const billDetails = useQuery({
    queryKey: tallyInvoiceKeys.billDetails,
    queryFn: getCompanyBillDetails,
  })

  useEffect(() => {
    if (detail.data) onViewed(noteId)
  }, [detail.data, noteId, onViewed])

  if (detail.isLoading) {
    return <p className="text-sm text-[#5a7f9f]">Loading delivery note…</p>
  }
  if (detail.error || !detail.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {detail.error?.message ?? "Could not load the delivery note."}
      </p>
    )
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-[#0a3f78]">
          {detail.data.delivery_note.delivery_note_number}
        </p>
        <Button asChild size="sm" variant="outline">
          <Link to={`/deliveries/${noteId}`}>Open full note</Link>
        </Button>
      </div>
      <div className="overflow-x-auto rounded-md border border-[#d7e8f6] bg-white p-2">
        <DeliveryNoteDocument
          detail={detail.data}
          company={identity.data ?? null}
          billDetails={billDetails.data ?? null}
          deliveryDate={deliveryDate}
          deliveryPersonName={deliveryPersonName}
          vehicleLabel={vehicleLabel}
        />
      </div>
    </div>
  )
}

function VehicleLoadSummary({
  vehicle,
  statusLabel,
  assessment,
  driverName,
  routeName,
}: {
  vehicle: AssignableVehicle
  statusLabel: string
  assessment: ReturnType<typeof assessPlanLoad>
  driverName: string
  routeName: string
}) {
  return (
    <div className="grid gap-1 rounded-xl border border-[#d7e8f6] bg-[#f7fbfe] px-3 py-2.5 text-sm text-[#163a5c]">
      <p>
        Selected vehicle:{" "}
        <span className="font-medium">
          {vehicle.display_name} · {vehicle.registration_number}
        </span>
      </p>
      <p>Configured payload: {formatPayloadKg(vehicle.capacity_kg)}</p>
      <p>Capacity status: {statusLabel}</p>
      <p>Planned shipment weight: {formatKgPlain(assessment.loadKg)}</p>
      <p>
        Remaining capacity:{" "}
        {assessment.remainingKg == null ? "—" : formatKgPlain(assessment.remainingKg)}
      </p>
      <p>
        Load utilization: {assessment.label}
        {assessment.planningEstimate ? " (planning estimate — not load authorization)" : ""}
      </p>
      {assessment.kind === "overload" && assessment.excessKg != null ? (
        <p className="font-medium text-red-700">
          Overload warning: {formatKgPlain(assessment.excessKg)} over configured payload. This does
          not authorize an overloaded vehicle.
        </p>
      ) : null}
      {assessment.kind === "weight_incomplete" ? (
        <p className="text-amber-800">
          Weight Incomplete — missing product weights are not treated as zero.
        </p>
      ) : null}
      {statusLabel === "Provisional" ? (
        <p className="text-xs text-[#5a7f9f]">
          Provisional capacity is a planning estimate only, not a verified operational limit.
        </p>
      ) : null}
      <p>Delivery person: {driverName || "Unassigned"}</p>
      <p>Route: {routeName}</p>
    </div>
  )
}

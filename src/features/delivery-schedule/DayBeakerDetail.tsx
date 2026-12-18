/**
 * Day beaker drill-in: shops and orders for one delivery date, load weight, vehicle suggestion by
 * capacity, and actions to build / open run sheets. Formal Dispatch still confirms crew+vehicle
 * at handover; this panel plans the pick before the sheet goes to the Godown Manager.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  buildDeliveryRuns,
  deliveryScheduleKeys,
  type ScheduleRow,
} from "@/lib/delivery-schedule/api"
import {
  beakerOrderCount,
  formatDay,
  groupByDeliveryPerson,
  notesWaitingForRunSheet,
  runStatusLabel,
  runStatusTone,
  sendDayFor,
  businessToday,
  type RouteBeakerCell,
} from "@/lib/delivery-schedule/rules"
import { listAssignableVehicles, type AssignableVehicle } from "@/lib/dispatch/api"
import { vehicleTypeLabel } from "@/lib/dispatch/rules"
import { getDeliveryNoteLoadWeight } from "@/lib/orders/api"
import {
  loadWeightLabel,
  suggestVehicleForLoad,
  sumLoadWeights,
  vehicleOverweight,
  type LoadWeightSummary,
} from "@/lib/products/weight"
import {
  readPlannedVehicle,
  writePlannedVehicle,
} from "@/lib/delivery-schedule/vehicle-plan"
import { notify } from "@/lib/utilities/notify"

export function DayBeakerDetail({
  column,
  canManage,
  canSchedule,
  onClose,
  onEditNote,
}: {
  column: RouteBeakerCell<ScheduleRow> | null
  canManage: boolean
  canSchedule: boolean
  onClose: () => void
  onEditNote: (row: ScheduleRow) => void
}) {
  if (!column) return null

  return (
    <DayBeakerBody
      key={`${column.routeId}:${column.date ?? "none"}`}
      column={column}
      canManage={canManage}
      canSchedule={canSchedule}
      onClose={onClose}
      onEditNote={onEditNote}
    />
  )
}

function DayBeakerBody({
  column,
  canManage,
  canSchedule,
  onClose,
  onEditNote,
}: {
  column: RouteBeakerCell<ScheduleRow>
  canManage: boolean
  canSchedule: boolean
  onClose: () => void
  onEditNote: (row: ScheduleRow) => void
}) {
  const queryClient = useQueryClient()
  const today = businessToday()
  const buckets = useMemo(() => groupByDeliveryPerson(column.rows), [column.rows])
  const unbuilt = notesWaitingForRunSheet(column.rows)
  const sendDay = column.date ? sendDayFor(column.date) : null
  const branchId = column.rows[0]?.branch_id ?? ""

  const weightQueries = useQueries({
    queries: column.rows.map((row) => ({
      queryKey: ["delivery-note-load-weight", row.delivery_note_id] as const,
      queryFn: () => getDeliveryNoteLoadWeight(row.delivery_note_id),
      enabled: !column.closed && Boolean(column.date) && column.rows.length > 0,
    })),
  })

  const weightsReady = weightQueries.every((query) => !query.isLoading)
  // RPC rows are LoadWeightSummary-compatible; avoid a type predicate that widens order_id.
  const weightSummaries: LoadWeightSummary[] = weightQueries.flatMap((query) =>
    query.data ? [query.data] : [],
  )
  const routeLoad = sumLoadWeights(weightSummaries)
  const loadKg = routeLoad.total_weight_kg

  const vehicles = useQuery({
    queryKey: ["assignable-vehicles", branchId],
    queryFn: () => listAssignableVehicles(branchId),
    enabled: Boolean(branchId) && !column.closed,
  })

  // One vehicle plan per delivery-person bucket for this day (session until run stores it).
  const [vehicleByPerson, setVehicleByPerson] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    if (!column.date) return initial
    for (const bucket of buckets) {
      const saved = readPlannedVehicle(column.date, bucket.personId)
      if (saved) initial[bucket.personId ?? ""] = saved.id
    }
    return initial
  })

  // Seed suggestions once vehicles + weight land, without clobbering a saved pick.
  useEffect(() => {
    if (!vehicles.data || !weightsReady || column.closed || !column.date) return
    const deliveryDate = column.date
    setVehicleByPerson((prev) => {
      const next = { ...prev }
      let changed = false
      for (const bucket of buckets) {
        const key = bucket.personId ?? ""
        if (next[key]) continue
        const suggested = suggestVehicleForLoad(vehicles.data, loadKg, {
          loadComplete: routeLoad.complete,
        })
        if (suggested) {
          next[key] = suggested.id
          changed = true
          writePlannedVehicle(deliveryDate, bucket.personId, {
            id: suggested.id,
            label: vehiclePlanLabel(suggested),
          })
        }
      }
      return changed ? next : prev
    })
  }, [vehicles.data, weightsReady, buckets, column.closed, column.date, loadKg, routeLoad.complete])

  const build = useMutation({
    mutationFn: () => {
      if (!column.date) throw new Error("This route has no delivery day yet.")
      return buildDeliveryRuns(column.date)
    },
    onSuccess: async (result) => {
      notify.success(
        result.added > 0
          ? `Run sheets for ${formatDay(column.date)} updated: ${result.added} delivery ${
              result.added === 1 ? "note" : "notes"
            } added.`
          : `Run sheets for ${formatDay(column.date)} are already up to date.`,
      )
      await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
      await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  function setVehicle(personId: string | null, vehicleId: string) {
    const key = personId ?? ""
    setVehicleByPerson((prev) => ({ ...prev, [key]: vehicleId }))
    if (!column.date) return
    const match = (vehicles.data ?? []).find((row) => row.id === vehicleId)
    writePlannedVehicle(
      column.date,
      personId,
      match ? { id: match.id, label: vehiclePlanLabel(match) } : null,
    )
  }

  function vehiclePlanLabel(row: AssignableVehicle) {
    return `${row.display_name} · ${row.registration_number}`
  }

  const listLabel = column.routeList ? ` · ${column.routeList}` : ""

  return (
    <AppModal
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={
        column.closed
          ? `${column.routeName} — weekday unconfirmed`
          : `${column.routeName} · ${column.label}`
      }
      description={
        column.closed
          ? "Confirm a weekday for this route on Master Data → Routes before scheduling deliveries."
          : `${formatDay(column.date)}${listLabel} · ${beakerOrderCount(column)} ${
              beakerOrderCount(column) === 1 ? "order" : "orders"
            }${
              column.pendingOrders.length > 0
                ? ` (${column.pendingOrders.length} waiting for Create & send)`
                : ""
            }${
              sendDay
                ? ` · send run sheets ${sendDay < today ? "today" : formatDay(sendDay)}`
                : ""
            }. Pick vehicle by total route weight before the sheet goes to the Godown Manager.`
      }
      contentClassName="max-h-[90vh] max-w-3xl overflow-y-auto sm:max-w-3xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          {canManage &&
          !column.closed &&
          column.date &&
          column.date >= today &&
          unbuilt > 0 ? (
            <Button type="button" disabled={build.isPending} onClick={() => build.mutate()}>
              {build.isPending ? "Building…" : `Add ${unbuilt} to run sheets`}
            </Button>
          ) : null}
        </div>
      }
    >
      {column.closed ? (
        <p className="text-sm text-muted-foreground">
          This route has no confirmed weekday, so it cannot take delivery notes yet.
        </p>
      ) : beakerOrderCount(column) === 0 ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            No verified orders or delivery notes for {column.routeName} on{" "}
            {formatDay(column.date)} yet.
          </p>
          {column.shops.length > 0 ? (
            <ol className="max-h-64 space-y-1 overflow-y-auto rounded-xl bg-muted/30 p-3 text-sm ring-1 ring-border">
              {column.shops.map((shop) => (
                <li key={shop.id} className="flex gap-2">
                  <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">
                    {shop.visitSequence}
                  </span>
                  <span>{shop.name}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-4">
          {column.pendingOrders.length > 0 ? (
            <section
              className="grid gap-2 rounded-2xl bg-amber-50/80 p-3 ring-1 ring-amber-200/80"
              aria-label="Verified orders waiting for delivery notes"
            >
              <div>
                <p className="font-medium text-[#0a3f78]">
                  Waiting for Create &amp; send ({column.pendingOrders.length})
                </p>
                <p className="text-xs text-[#3d648c]">
                  Use Tomorrow&apos;s delivery notes above to create notes — they auto-bucket onto
                  this route day.
                </p>
              </div>
              <ul className="grid gap-2">
                {column.pendingOrders.map((order) => (
                  <li
                    key={order.id}
                    className="flex flex-col gap-1 rounded-xl bg-white/90 p-3 text-sm ring-1 ring-border sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/orders/${order.id}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {order.order_number}
                      </Link>
                      <p className="mt-0.5 text-muted-foreground">
                        {order.shop_name ?? "Shop"}
                        {order.salesperson_name ? ` · ${order.salesperson_name}` : ""}
                      </p>
                    </div>
                    <StatusBadge tone="warning">Verified</StatusBadge>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {column.rows.length > 0 ? (
            <>
              <div className="rounded-xl bg-[#eef6fc]/80 px-3 py-2 text-sm text-[#0a3f78] ring-1 ring-[#9fc3e8]/60">
                <p>
                  Route load:{" "}
                  <span className="font-medium">
                    {!weightsReady ? "Weighing…" : loadWeightLabel(routeLoad)}
                  </span>
                  {" · "}
                  {column.rows.reduce((sum, row) => sum + (row.total_cases ?? 0), 0)} cases
                </p>
                <p className="mt-1 text-xs text-[#3d648c]">
                  Vehicle is planned here by weight. Dispatch still confirms crew and vehicle when
                  the Godown Manager finishes packing.
                </p>
              </div>

              {buckets.map((bucket) => {
                const runLink = bucket.rows.find((row) => row.run_id)
                const selectedVehicleId = vehicleByPerson[bucket.personId ?? ""] ?? ""
                const selectedVehicle = (vehicles.data ?? []).find(
                  (row) => row.id === selectedVehicleId,
                )
                const overweight = vehicleOverweight({
                  loadKg,
                  capacityKg: selectedVehicle?.capacity_kg,
                  loadComplete: routeLoad.complete,
                })

                return (
                  <section
                    key={`${column.date}-${bucket.personId ?? "none"}`}
                    className="grid gap-3 rounded-2xl bg-muted/30 p-3 ring-1 ring-border"
                    aria-label={`${bucket.personName} stops`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{bucket.personName}</p>
                        <p className="text-sm text-muted-foreground">
                          {bucket.rows.length}{" "}
                          {bucket.rows.length === 1 ? "stop" : "stops"} ·{" "}
                          {bucket.rows.reduce((sum, row) => sum + (row.total_cases ?? 0), 0)}{" "}
                          cases
                        </p>
                      </div>
                      {runLink?.run_id ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/delivery-plan/runs/${runLink.run_id}`}
                            className="text-sm font-medium underline-offset-2 hover:underline"
                          >
                            {runLink.run_number}
                          </Link>
                          {runLink.run_status ? (
                            <StatusBadge tone={runStatusTone(runLink.run_status)}>
                              {runStatusLabel(runLink.run_status)}
                            </StatusBadge>
                          ) : null}
                        </div>
                      ) : (
                        <StatusBadge tone="neutral">No run sheet yet</StatusBadge>
                      )}
                    </div>

                    <VehiclePicker
                      vehicles={vehicles.data ?? []}
                      loading={vehicles.isLoading}
                      error={vehicles.error?.message ?? null}
                      value={selectedVehicleId}
                      onChange={(id) => setVehicle(bucket.personId, id)}
                      loadKg={loadKg}
                      loadComplete={routeLoad.complete}
                      overweight={overweight}
                    />

                    <ul className="grid gap-2">
                      {bucket.rows.map((row) => (
                        <NoteRow key={row.delivery_note_id} row={row}>
                          {canSchedule && (!row.run_status || row.run_status === "draft") ? (
                            <Button variant="outline" size="sm" onClick={() => onEditNote(row)}>
                              Change
                            </Button>
                          ) : null}
                        </NoteRow>
                      ))}
                    </ul>
                  </section>
                )
              })}
            </>
          ) : null}
        </div>
      )}
    </AppModal>
  )
}

function VehiclePicker({
  vehicles,
  loading,
  error,
  value,
  onChange,
  loadKg,
  loadComplete,
  overweight,
}: {
  vehicles: AssignableVehicle[]
  loading: boolean
  error: string | null
  value: string
  onChange: (id: string) => void
  loadKg: number | string
  loadComplete: boolean
  overweight: boolean
}) {
  if (loading) return <LoadingBlock label="Loading vehicles" />
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    )
  }

  return (
    <label className="grid gap-1 text-sm font-medium">
      Delivery vehicle
      <select
        className="h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="Delivery vehicle for this route day"
      >
        <option value="">Select vehicle</option>
        {vehicles.map((row) => {
          const rowOver =
            vehicleOverweight({
              loadKg,
              capacityKg: row.capacity_kg,
              loadComplete,
            }) && loadComplete
          const busy = Boolean(row.in_use)
          return (
            <option key={row.id} value={row.id} disabled={busy || rowOver}>
              {row.display_name} · {row.registration_number}
              {row.vehicle_type
                ? ` · ${vehicleTypeLabel[row.vehicle_type] ?? row.vehicle_type}`
                : ""}
              {row.capacity_kg != null ? ` · ${row.capacity_kg} kg` : ""}
              {busy ? " (in use)" : ""}
              {rowOver ? " (overweight)" : ""}
            </option>
          )
        })}
      </select>
      <span className="text-xs font-normal leading-snug text-muted-foreground">
        Prefer a vehicle whose kg capacity covers the route load. Busy vehicles are locked out.
      </span>
      {overweight ? (
        <span role="alert" className="text-xs font-normal text-destructive">
          Selected vehicle capacity is below the route load weight.
        </span>
      ) : null}
    </label>
  )
}

function NoteRow({ row, children }: { row: ScheduleRow; children?: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-xl bg-card p-3 ring-1 ring-border sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/deliveries/${row.delivery_note_id}`}
            className="font-medium underline-offset-2 hover:underline"
          >
            {row.delivery_note_number}
          </Link>
          <span className="text-sm text-muted-foreground">Order {row.order_number}</span>
        </div>
        <p className="mt-1 text-sm">{row.shop_name}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {row.total_cases} cases
          {row.delivery_route_name ? ` · ${row.delivery_route_name}` : ""}
        </p>
      </div>
      {children}
    </li>
  )
}

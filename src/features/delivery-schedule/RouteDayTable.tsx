/**
 * Core Plan tab table: one row per route for the selected delivery date, grouped by delivery person.
 * Note status and Godown columns are omitted; create, view, then send happens from Actions.
 */
import { useMemo, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { DeliveryNoteRow } from "@/lib/delivery-notes/api"
import type { ScheduleRow } from "@/lib/delivery-schedule/api"
import type { AssignableVehicle } from "@/lib/dispatch/api"
import { planVehicleOptionLabel } from "@/lib/delivery-schedule/vehicle-label"
import {
  groupPlanRowsByPerson,
  type RouteDayPlanRow,
} from "@/lib/delivery-schedule/plan-status"
import {
  allReviewNotesViewed,
  reviewNotesForRoute,
} from "@/lib/delivery-schedule/note-review"
import { routeDayCrewReady } from "@/lib/delivery-schedule/route-day-crew"
import { assessPlanLoad, type PlanLoadAssessment } from "@/lib/vehicles/capacity"
import type { LoadWeightSummary } from "@/lib/products/weight"
import { cn } from "cn"

export function RouteDayTable({
  rows,
  vehicles,
  canManage,
  canIssue,
  onOpen,
  onCreateNotes,
  onSend,
  onAssignVehicle,
  creatingRouteId,
  sendingRouteId,
  generatedNotes,
  scheduleNotes,
  viewedNoteIds,
  loadByRouteKey,
}: {
  rows: RouteDayPlanRow[]
  vehicles: AssignableVehicle[]
  canManage: boolean
  canIssue: boolean
  onOpen: (row: RouteDayPlanRow) => void
  onCreateNotes: (row: RouteDayPlanRow) => void
  onSend: (row: RouteDayPlanRow) => void
  onAssignVehicle: (row: RouteDayPlanRow, vehicleId: string) => void
  creatingRouteId: string | null
  sendingRouteId: string | null
  generatedNotes: DeliveryNoteRow[]
  scheduleNotes: ScheduleRow[]
  viewedNoteIds: ReadonlySet<string>
  loadByRouteKey?: Record<string, LoadWeightSummary | undefined>
}) {
  const groups = useMemo(() => groupPlanRowsByPerson(rows), [rows])
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  if (rows.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-[#c5d9ec] bg-white px-4 py-10 text-center">
        <p className="text-sm font-medium text-[#0a3f78]">No routes for this day</p>
        <p className="mt-1 text-sm text-[#5a7f9f]">
          Pick another delivery day, or map shops to routes under Master Data.
        </p>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-md border border-[#c5d9ec] bg-white">
      <div className="brand-board-scroll max-h-[min(70vh,40rem)] overflow-auto">
        <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-[#eef6fc] text-xs font-semibold tracking-wide text-[#5a7f9f] uppercase">
            <tr className="border-b border-[#c5d9ec]">
              <th className="px-3 py-2.5 font-semibold">Route</th>
              <th className="px-3 py-2.5 font-semibold">Delivery person</th>
              <th className="px-3 py-2.5 font-semibold tabular-nums">Shops</th>
              <th className="px-3 py-2.5 font-semibold tabular-nums">Orders</th>
              <th className="px-3 py-2.5 font-semibold">Vehicle</th>
              <th className="px-3 py-2.5 font-semibold">Load %</th>
              <th className="px-3 py-2.5 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              const key = group.personId ?? group.personName
              const isCollapsed = Boolean(collapsed[key])
              return (
                <GroupBlock
                  key={key}
                  group={group}
                  collapsed={isCollapsed}
                  onToggle={() =>
                    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  vehicles={vehicles}
                  canManage={canManage}
                  canIssue={canIssue}
                  onOpen={onOpen}
                  onCreateNotes={onCreateNotes}
                  onSend={onSend}
                  onAssignVehicle={onAssignVehicle}
                  creatingRouteId={creatingRouteId}
                  sendingRouteId={sendingRouteId}
                  generatedNotes={generatedNotes}
                  scheduleNotes={scheduleNotes}
                  viewedNoteIds={viewedNoteIds}
                  loadByRouteKey={loadByRouteKey}
                />
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function GroupBlock({
  group,
  collapsed,
  onToggle,
  vehicles,
  canManage,
  canIssue,
  onOpen,
  onCreateNotes,
  onSend,
  onAssignVehicle,
  creatingRouteId,
  sendingRouteId,
  generatedNotes,
  scheduleNotes,
  viewedNoteIds,
  loadByRouteKey,
}: {
  group: ReturnType<typeof groupPlanRowsByPerson>[number]
  collapsed: boolean
  onToggle: () => void
  vehicles: AssignableVehicle[]
  canManage: boolean
  canIssue: boolean
  onOpen: (row: RouteDayPlanRow) => void
  onCreateNotes: (row: RouteDayPlanRow) => void
  onSend: (row: RouteDayPlanRow) => void
  onAssignVehicle: (row: RouteDayPlanRow, vehicleId: string) => void
  creatingRouteId: string | null
  sendingRouteId: string | null
  generatedNotes: DeliveryNoteRow[]
  scheduleNotes: ScheduleRow[]
  viewedNoteIds: ReadonlySet<string>
  loadByRouteKey?: Record<string, LoadWeightSummary | undefined>
}) {
  return (
    <>
      <tr className="border-b border-[#d7e8f6] bg-[#f5fafd]">
        <td colSpan={7} className="px-2 py-1.5">
          <button
            type="button"
            onClick={onToggle}
            className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-sm font-medium text-[#0a3f78] hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a3f78]/35"
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span>{group.personName}</span>
            <span className="text-xs font-normal text-[#5a7f9f] tabular-nums">
              {group.rows.length} {group.rows.length === 1 ? "route" : "routes"} ·{" "}
              {group.shopCount} shops · {group.orderCount} orders
            </span>
          </button>
        </td>
      </tr>
      {!collapsed
        ? group.rows.map((row) => (
            <RouteRow
              key={row.key}
              row={row}
              vehicles={vehicles}
              canManage={canManage}
              canIssue={canIssue}
              onOpen={onOpen}
              onCreateNotes={onCreateNotes}
              onSend={onSend}
              onAssignVehicle={onAssignVehicle}
              creating={creatingRouteId === row.routeId}
              sending={sendingRouteId === row.routeId}
              generatedNotes={generatedNotes}
              scheduleNotes={scheduleNotes}
              viewedNoteIds={viewedNoteIds}
              load={loadByRouteKey?.[row.key]}
            />
          ))
        : null}
    </>
  )
}

function RouteRow({
  row,
  vehicles,
  canManage,
  canIssue,
  onOpen,
  onCreateNotes,
  onSend,
  onAssignVehicle,
  creating,
  sending,
  generatedNotes,
  scheduleNotes,
  viewedNoteIds,
  load,
}: {
  row: RouteDayPlanRow
  vehicles: AssignableVehicle[]
  canManage: boolean
  canIssue: boolean
  onOpen: (row: RouteDayPlanRow) => void
  onCreateNotes: (row: RouteDayPlanRow) => void
  onSend: (row: RouteDayPlanRow) => void
  onAssignVehicle: (row: RouteDayPlanRow, vehicleId: string) => void
  creating: boolean
  sending: boolean
  generatedNotes: DeliveryNoteRow[]
  scheduleNotes: ScheduleRow[]
  viewedNoteIds: ReadonlySet<string>
  load?: LoadWeightSummary
}) {
  const vehicle = vehicles.find((item) => item.id === row.vehicleId)
  const assessment = assessPlanLoad({
    vehicleAssigned: Boolean(row.vehicleId),
    capacityKg: vehicle?.capacity_kg ?? row.vehicleCapacityKg,
    capacityStatus: vehicle?.capacity_status ?? row.vehicleCapacityStatus,
    load,
  })
  const reviewNotes = reviewNotesForRoute(row, generatedNotes, scheduleNotes)
  const canCreateNotes = canIssue && row.pendingCount > 0
  // Show Send as soon as the note exists. The handoff itself still waits for review and crew.
  const noteWaitingToSend =
    canManage &&
    row.pendingCount === 0 &&
    reviewNotes.length > 0 &&
    (!row.runStatus || row.runStatus === "draft")
  const canSendToGodown =
    noteWaitingToSend &&
    allReviewNotesViewed(reviewNotes, viewedNoteIds) &&
    routeDayCrewReady(row)
  const todoNote = !noteWaitingToSend
    ? null
    : !routeDayCrewReady(row)
      ? "To be done: select vehicle, driver, and helper."
      : !allReviewNotesViewed(reviewNotes, viewedNoteIds)
        ? "To be done: review the delivery note."
        : "To be done: send the delivery note."

  return (
    <tr
      className="cursor-pointer border-b border-[#e4f0f9] text-[#163a5c] hover:bg-[#f5fafd]/90"
      onClick={() => onOpen(row)}
    >
      <td className="px-3 py-2.5 font-medium text-[#0a3f78]">
        {row.routeName}
        {todoNote ? (
          <span className="mt-0.5 block text-xs font-normal text-amber-700">{todoNote}</span>
        ) : null}
      </td>
      <td className="px-3 py-2.5">{row.deliveryPersonName}</td>
      <td className="px-3 py-2.5 tabular-nums">{row.shopCount}</td>
      <td className="px-3 py-2.5 tabular-nums">
        {row.orderCount}
        {row.pendingCount > 0 ? (
          <span className="ml-1 text-xs text-amber-700">({row.pendingCount} pending)</span>
        ) : null}
      </td>
      <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>
        {canManage ? (
          <select
            className="h-9 w-full min-w-[10rem] rounded-md border border-input bg-white px-2 text-sm"
            aria-label={`Vehicle for ${row.routeName}`}
            value={row.vehicleId ?? ""}
            onChange={(event) => onAssignVehicle(row, event.target.value)}
          >
            <option value="">Select vehicle</option>
            {vehicles.map((vehicle) => (
              <option key={vehicle.id} value={vehicle.id} disabled={vehicle.in_use}>
                {planVehicleOptionLabel(vehicle)}
              </option>
            ))}
          </select>
        ) : (
          <span>{row.vehicleLabel ?? "—"}</span>
        )}
      </td>
      <td className="px-3 py-2.5">
        <LoadBar assessment={assessment} />
      </td>
      <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>
        <div className="flex flex-wrap gap-1.5">
          {canCreateNotes ? (
            <Button
              type="button"
              size="sm"
              disabled={creating}
              onClick={() => onCreateNotes(row)}
            >
              {creating ? "Creating…" : "Create delivery note"}
            </Button>
          ) : null}
          {noteWaitingToSend ? (
            <Button
              type="button"
              size="sm"
              disabled={sending}
              title={
                canSendToGodown
                  ? undefined
                  : "Open the route, review the note, and select vehicle, driver, and helper before sending."
              }
              onClick={() => {
                if (canSendToGodown) onSend(row)
                else onOpen(row)
              }}
            >
              {sending ? "Sending…" : "Send delivery note"}
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="ghost" onClick={() => onOpen(row)}>
            Details
          </Button>
        </div>
      </td>
    </tr>
  )
}

function LoadBar({ assessment }: { assessment: PlanLoadAssessment }) {
  if (assessment.kind === "no_vehicle") {
    return <span className="text-xs text-[#7a9ab8]">—</span>
  }
  if (assessment.loadPercent == null) {
    return (
      <span
        className={cn(
          "text-xs",
          assessment.kind === "overload" ? "font-medium text-red-700" : "text-[#7a9ab8]",
        )}
      >
        {assessment.label}
      </span>
    )
  }
  const percent = assessment.loadPercent
  const capped = Math.min(percent, 140)
  const tone =
    assessment.kind === "overload" || percent > 100
      ? "bg-red-500"
      : percent >= 85
        ? "bg-amber-500"
        : "bg-emerald-500"
  return (
    <div className="min-w-[5rem]">
      <div
        className={cn(
          "mb-0.5 text-xs tabular-nums",
          assessment.kind === "overload" ? "font-medium text-red-700" : "text-[#5a7f9f]",
        )}
      >
        {assessment.label}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${capped}%` }} />
      </div>
    </div>
  )
}

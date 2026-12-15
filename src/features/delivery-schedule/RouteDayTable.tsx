/**
 * Core Plan tab table: one row per route for the selected delivery date, grouped by delivery person.
 */
import { useMemo, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import type { AssignableVehicle } from "@/lib/dispatch/api"
import { vehicleTypeLabel } from "@/lib/dispatch/rules"
import {
  PLAN_STATUS_LABEL,
  PLAN_STATUS_TONE,
  groupPlanRowsByPerson,
  type RouteDayPlanRow,
} from "@/lib/delivery-schedule/plan-status"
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
        <table className="w-full min-w-[64rem] border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-[#eef6fc] text-xs font-semibold tracking-wide text-[#5a7f9f] uppercase">
            <tr className="border-b border-[#c5d9ec]">
              <th className="px-3 py-2.5 font-semibold">Route</th>
              <th className="px-3 py-2.5 font-semibold">Delivery person</th>
              <th className="px-3 py-2.5 font-semibold tabular-nums">Shops</th>
              <th className="px-3 py-2.5 font-semibold tabular-nums">Orders</th>
              <th className="px-3 py-2.5 font-semibold">Vehicle</th>
              <th className="px-3 py-2.5 font-semibold">Load %</th>
              <th className="px-3 py-2.5 font-semibold">Note status</th>
              <th className="px-3 py-2.5 font-semibold">Godown</th>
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
}) {
  return (
    <>
      <tr className="border-b border-[#d7e8f6] bg-[#f5fafd]">
        <td colSpan={9} className="px-2 py-1.5">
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
}) {
  const loadPct = loadPercent(row, vehicles)
  const canSend =
    canManage &&
    row.noteCount > 0 &&
    (!row.runStatus || row.runStatus === "draft") &&
    Boolean(row.runId)

  return (
    <tr
      className="cursor-pointer border-b border-[#e4f0f9] text-[#163a5c] hover:bg-[#f5fafd]/90"
      onClick={() => onOpen(row)}
    >
      <td className="px-3 py-2.5 font-medium text-[#0a3f78]">{row.routeName}</td>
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
                {vehicle.display_name} · {vehicle.registration_number}
                {vehicle.capacity_kg != null ? ` · ${vehicle.capacity_kg} kg` : ""}
                {vehicle.vehicle_type
                  ? ` · ${vehicleTypeLabel[vehicle.vehicle_type] ?? vehicle.vehicle_type}`
                  : ""}
                {vehicle.in_use ? " (in use)" : ""}
              </option>
            ))}
          </select>
        ) : (
          <span>{row.vehicleLabel ?? "—"}</span>
        )}
      </td>
      <td className="px-3 py-2.5">
        <LoadBar percent={loadPct} />
      </td>
      <td className="px-3 py-2.5">
        <StatusBadge tone={PLAN_STATUS_TONE[row.noteStatus]}>
          {PLAN_STATUS_LABEL[row.noteStatus]}
        </StatusBadge>
      </td>
      <td className="px-3 py-2.5">
        {row.godownStatus === "waiting" ? (
          <StatusBadge tone="neutral">Waiting</StatusBadge>
        ) : (
          <StatusBadge tone={PLAN_STATUS_TONE[row.godownStatus]}>
            {PLAN_STATUS_LABEL[row.godownStatus]}
          </StatusBadge>
        )}
      </td>
      <td className="px-3 py-2.5" onClick={(event) => event.stopPropagation()}>
        <div className="flex flex-wrap gap-1.5">
          {canIssue && row.pendingCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={creating}
              onClick={() => onCreateNotes(row)}
            >
              {creating ? "Creating…" : "Create note"}
            </Button>
          ) : null}
          {canSend ? (
            <Button
              type="button"
              size="sm"
              disabled={sending}
              onClick={() => onSend(row)}
            >
              {sending ? "Sending…" : "Send to godown"}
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

function loadPercent(row: RouteDayPlanRow, vehicles: AssignableVehicle[]) {
  if (!row.vehicleId) return null
  const vehicle = vehicles.find((item) => item.id === row.vehicleId)
  const capacity = vehicle?.capacity_kg != null ? Number(vehicle.capacity_kg) : null
  // Cases are a proxy until route weight is loaded in the drawer; soft estimate 1 case ≈ 1 kg placeholder avoided — show null without capacity.
  if (capacity == null || capacity <= 0) return null
  // Prefer cases vs capacity_cases when kg unknown on notes; fall back to cases/capacity_kg as rough UI only when capacity_cases set.
  const caseCap = vehicle?.capacity_cases != null ? Number(vehicle.capacity_cases) : null
  if (caseCap != null && caseCap > 0) {
    return Math.round((row.totalCases / caseCap) * 100)
  }
  return null
}

function LoadBar({ percent }: { percent: number | null }) {
  if (percent == null) {
    return <span className="text-xs text-[#7a9ab8]">—</span>
  }
  const capped = Math.min(percent, 140)
  const tone =
    percent > 100 ? "bg-red-500" : percent >= 85 ? "bg-amber-500" : "bg-emerald-500"
  return (
    <div className="min-w-[5rem]">
      <div className="mb-0.5 text-xs tabular-nums text-[#5a7f9f]">{percent}%</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${capped}%` }} />
      </div>
    </div>
  )
}

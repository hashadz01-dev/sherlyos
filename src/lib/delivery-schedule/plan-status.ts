/**
 * Delivery-plan status pipeline labels and tones.
 * Planned → Note created → Sent to godown → Vehicle assigned → Picking → Loaded → Dispatched
 */
import type { StatusTone } from "@/components/shared/StatusBadge"
import type { AllocationStatus, DeliveryRunStatus } from "@/lib/delivery-schedule/rules"
import { beakerOrderCount, type RouteBeakerCell } from "@/lib/delivery-schedule/rules"
import type { ScheduleRow } from "@/lib/delivery-schedule/api"

export type PlanPipelineStatus =
  | "planned"
  | "note_created"
  | "sent_to_godown"
  | "vehicle_assigned"
  | "picking"
  | "loaded"
  | "dispatched"

export const PLAN_STATUS_LABEL: Record<PlanPipelineStatus, string> = {
  planned: "Planned",
  note_created: "Note created",
  sent_to_godown: "Sent to godown",
  vehicle_assigned: "Vehicle assigned",
  picking: "Picking",
  loaded: "Loaded",
  dispatched: "Dispatched",
}

export const PLAN_STATUS_TONE: Record<PlanPipelineStatus, StatusTone> = {
  planned: "neutral",
  note_created: "info",
  sent_to_godown: "warning",
  vehicle_assigned: "info",
  picking: "warning",
  loaded: "success",
  dispatched: "success",
}

export type RouteDayPlanRow = {
  key: string
  routeId: string
  routeName: string
  routeList: string | null
  deliveryDate: string
  deliveryPersonId: string | null
  deliveryPersonName: string
  shopCount: number
  shops: RouteBeakerCell<ScheduleRow>["shops"]
  orderCount: number
  pendingCount: number
  noteCount: number
  totalCases: number
  rows: ScheduleRow[]
  pendingOrders: RouteBeakerCell<ScheduleRow>["pendingOrders"]
  runId: string | null
  runNumber: string | null
  runStatus: DeliveryRunStatus | null
  noteStatus: PlanPipelineStatus
  godownStatus: PlanPipelineStatus | "waiting"
  vehicleId: string | null
  vehicleLabel: string | null
}

/** Derive note + godown status for one route-day beaker cell. */
export function deriveRouteDayStatuses(input: {
  beaker: RouteBeakerCell<ScheduleRow>
  vehicleAssigned: boolean
}): { noteStatus: PlanPipelineStatus; godownStatus: PlanPipelineStatus | "waiting" } {
  const { beaker, vehicleAssigned } = input
  const runStatus = beaker.rows.find((row) => row.run_status)?.run_status ?? null
  const hasNotes = beaker.rows.length > 0
  const hasPending = beaker.pendingOrders.length > 0

  let noteStatus: PlanPipelineStatus = "planned"
  if (hasNotes && (runStatus === "sent" || runStatus === "acknowledged")) {
    noteStatus = vehicleAssigned ? "vehicle_assigned" : "sent_to_godown"
  } else if (hasNotes) {
    noteStatus = "note_created"
  } else if (hasPending) {
    noteStatus = "planned"
  }

  let godownStatus: PlanPipelineStatus | "waiting" = "waiting"
  if (runStatus === "acknowledged") godownStatus = "picking"
  else if (runStatus === "sent") godownStatus = "sent_to_godown"
  else if (hasNotes) godownStatus = "waiting"

  return { noteStatus, godownStatus }
}

export function buildRouteDayPlanRows(input: {
  beakers: RouteBeakerCell<ScheduleRow>[]
  vehicleByPerson: Record<string, { id: string; label: string } | null | undefined>
}): RouteDayPlanRow[] {
  return input.beakers.map((beaker) => {
    const personId = beaker.rows[0]?.delivery_person_id ?? null
    const personName =
      beaker.deliveryPersonName?.trim() ||
      beaker.rows[0]?.delivery_person_name?.trim() ||
      "Unassigned"
    const vehicle = input.vehicleByPerson[personId ?? ""] ?? null
    const { noteStatus, godownStatus } = deriveRouteDayStatuses({
      beaker,
      vehicleAssigned: Boolean(vehicle?.id),
    })
    const runRow = beaker.rows.find((row) => row.run_id)
    return {
      key: beaker.routeId,
      routeId: beaker.routeId,
      routeName: beaker.routeName,
      routeList: beaker.routeList,
      deliveryDate: beaker.date ?? "",
      deliveryPersonId: personId,
      deliveryPersonName: personName,
      shopCount: beaker.shopCount,
      shops: beaker.shops,
      orderCount: beakerOrderCount(beaker),
      pendingCount: beaker.pendingOrders.length,
      noteCount: beaker.rows.length,
      totalCases: beaker.rows.reduce((sum, row) => sum + (row.total_cases ?? 0), 0),
      rows: beaker.rows,
      pendingOrders: beaker.pendingOrders,
      runId: runRow?.run_id ?? null,
      runNumber: runRow?.run_number ?? null,
      runStatus: runRow?.run_status ?? null,
      noteStatus,
      godownStatus,
      vehicleId: vehicle?.id ?? null,
      vehicleLabel: vehicle?.label ?? null,
    }
  })
}

export function allocationTone(status: AllocationStatus): StatusTone {
  switch (status) {
    case "allocated":
      return "success"
    case "blocked":
      return "danger"
    default:
      return "neutral"
  }
}

/** Group plan rows by delivery person for collapsible table sections. */
export function groupPlanRowsByPerson(rows: RouteDayPlanRow[]) {
  const map = new Map<
    string,
    {
      personId: string | null
      personName: string
      rows: RouteDayPlanRow[]
      shopCount: number
      orderCount: number
    }
  >()
  for (const row of rows) {
    const key = row.deliveryPersonId ?? `name:${row.deliveryPersonName}`
    const existing = map.get(key)
    if (existing) {
      existing.rows.push(row)
      existing.shopCount += row.shopCount
      existing.orderCount += row.orderCount
    } else {
      map.set(key, {
        personId: row.deliveryPersonId,
        personName: row.deliveryPersonName,
        rows: [row],
        shopCount: row.shopCount,
        orderCount: row.orderCount,
      })
    }
  }
  return [...map.values()].sort((left, right) =>
    left.personName.localeCompare(right.personName),
  )
}

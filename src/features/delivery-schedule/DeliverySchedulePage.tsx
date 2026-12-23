/**
 * Delivery plan — workflow screen for Office Manager prior-day planning.
 *
 * Verified orders → route-day notes → send to Store Keeper (day before delivery) →
 * assign vehicle/crew → Godown picks & loads → Dispatch/delivery unchanged.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "cn"
import { AppModal } from "@/components/shared/AppModal"
import { CountBadge } from "@/components/shared/CountBadge"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { DeliveryWeekStrip, type WeekStripDayStats } from "@/features/delivery-schedule/DeliveryWeekStrip"
import { NeedsAttentionBanner } from "@/features/delivery-schedule/NeedsAttentionBanner"
import { OrdersPoolPanel } from "@/features/delivery-schedule/OrdersPoolPanel"
import { RouteDayDrawer } from "@/features/delivery-schedule/RouteDayDrawer"
import { RouteDayTable } from "@/features/delivery-schedule/RouteDayTable"
import { RoutePeoplePanel } from "@/features/delivery-schedule/RoutePeoplePanel"
import { ScheduleNoteDialog } from "@/features/delivery-schedule/ScheduleNoteDialog"
import { FilterSelect, FilterToolbar } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  checkPlanOrderAvailability,
  checkPlanOrdersAvailability,
  createAndSendDeliveryNote,
  createDeliveryNote,
  deliveryNoteIdempotencyKey,
  listDeliveryNotes,
  listVerifiedOrdersWithoutDn,
} from "@/lib/delivery-notes/api"
import {
  planOrderPackSummary,
  type PlanOrderAvailability,
} from "@/lib/delivery-notes/plan-availability"
import {
  buildDeliveryRuns,
  deliveryScheduleKeys,
  listDeliveryPersons,
  listDeliveryRuns,
  listDeliverySchedule,
  listPlanHelpers,
  listRouteDayCrew,
  listRouteDeliveryPersons,
  scheduleIdempotencyKey,
  sendDeliveryRun,
  setRouteDayCrew,
  type DeliveryRunRow,
  type ScheduleRow,
} from "@/lib/delivery-schedule/api"
import {
  applyRouteDayCrew,
  buildRouteDayPlanRows,
  type RouteDayPlanRow,
} from "@/lib/delivery-schedule/plan-status"
import {
  allReviewNotesViewed,
  generatedNotesForRoute,
  markDeliveryNoteViewed,
  readViewedDeliveryNotes,
  reviewNotesForRoute,
  unscheduledSentNotesForRoute,
} from "@/lib/delivery-schedule/note-review"
import { sendRouteDayToGodownManager } from "@/lib/delivery-schedule/send-route-day"
import {
  assertRouteDayCrewReady,
  routeDayCrewReady,
} from "@/lib/delivery-schedule/route-day-crew"
import {
  addDays,
  beakerOrderCount,
  businessToday,
  calendarWeekContaining,
  cutoffUrgency,
  earliestDeliveryDay,
  formatDay,
  isSunday,
  planningRouteBeakerBoard,
  runStatusLabel,
  runStatusTone,
  unscheduledRows,
  weekdayIndex,
  type BeakerPendingOrder,
  type BeakerRouteSource,
} from "@/lib/delivery-schedule/rules"
import {
  readPlannedVehicle,
  writePlannedVehicle,
} from "@/lib/delivery-schedule/vehicle-plan"
import { listPlanVehicles } from "@/lib/dispatch/api"
import { getOrdersLoadWeight } from "@/lib/orders/api"
import { sumLoadWeights, type LoadWeightSummary } from "@/lib/products/weight"
import { loadRows, loadRowsIfPresent } from "@/lib/masters/api"
import { ROUTE_LIST_ORDER } from "@/lib/masters/route-lists"
import type { SalesRouteRow, ShopRouteMembership } from "@/lib/masters/shop-routes"
import { pendingAriaLabel } from "@/lib/notifications/nav-counts"
import { useNavNotificationCounts } from "@/lib/notifications/use-nav-notification-counts"
import { notify } from "@/lib/utilities/notify"

type Tab = "plan" | "pool" | "godown" | "routes"

const TAB_LABEL: Record<Tab, string> = {
  plan: "Plan",
  pool: "Orders pool",
  godown: "Godown notes",
  routes: "Route delivery people",
}

const RUN_HISTORY_DAYS = 14
const WEEKDAY_KEYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const

export function DeliverySchedulePage() {
  useDocumentTitle("Delivery plan")
  const { can } = useAccess()
  const canIssue = can("delivery_notes.issue")
  const canSchedule = can("delivery_notes.schedule")
  const canManage = can("delivery_runs.manage")
  const canReceive = can("delivery_runs.receive")
  const monitorOnly = can("operations.monitor") && !canSchedule && !canManage && !canIssue

  const showPlanning = canSchedule || canManage || canIssue || monitorOnly
  const tabs: Tab[] = showPlanning
    ? canManage
      ? ["plan", "pool", "godown", "routes"]
      : ["plan", "pool", "godown"]
    : ["godown"]

  const [tab, setTab] = useState<Tab>(tabs[0])
  const activeTab = tabs.includes(tab) ? tab : tabs[0]
  const godownInbox = !showPlanning && canReceive
  const counts = useNavNotificationCounts()
  const tabCount: Record<Tab, number> = {
    plan: counts.deliveryPlan.plan,
    pool: counts.deliveryPlan.pool,
    godown: counts.deliveryPlan.godown,
    routes: 0,
  }

  const [selectedDate, setSelectedDate] = useState(() => earliestDeliveryDay())
  const [resolveWaiting, setResolveWaiting] = useState(false)
  const [editing, setEditing] = useState<ScheduleRow | null>(null)
  const [drawerRow, setDrawerRow] = useState<RouteDayPlanRow | null>(null)
  const [sendAllOpen, setSendAllOpen] = useState(false)
  const [sendConfirmRow, setSendConfirmRow] = useState<RouteDayPlanRow | null>(null)
  const [creatingRouteId, setCreatingRouteId] = useState<string | null>(null)
  const [sendingRouteId, setSendingRouteId] = useState<string | null>(null)
  const [viewedNoteIds, setViewedNoteIds] = useState(() => readViewedDeliveryNotes())
  const [vehicleTick, setVehicleTick] = useState(0)
  const idempotencyKeys = useRef(new Map<string, string>())

  const queryClient = useQueryClient()
  const cutoff = cutoffUrgency(selectedDate)

  const schedule = useQuery({
    queryKey: deliveryScheduleKeys.schedule,
    queryFn: listDeliverySchedule,
    enabled: showPlanning,
  })
  const routes = useQuery({
    queryKey: ["sales-routes", "with-lists"],
    queryFn: () =>
      loadRowsIfPresent<SalesRouteRow>(
        "sales_routes",
        "id, code, name, weekday, sort_order, is_active, route_list",
        "sort_order",
      ),
    enabled: showPlanning,
  })
  const memberships = useQuery({
    queryKey: ["shop-route-memberships"],
    queryFn: () =>
      loadRowsIfPresent<ShopRouteMembership>(
        "shop_sales_route_memberships",
        "shop_id, route_id, visit_sequence",
        "visit_sequence",
      ),
    enabled: showPlanning,
  })
  const shops = useQuery({
    queryKey: ["shops", "route-names"],
    queryFn: () =>
      loadRows<{ id: string; name: string; is_active: boolean }>(
        "shops",
        "id, name, is_active",
        "name",
      ),
    enabled: showPlanning,
  })
  const routePeople = useQuery({
    queryKey: deliveryScheduleKeys.routePeople,
    queryFn: listRouteDeliveryPersons,
    enabled: showPlanning,
  })
  const pendingQueue = useQuery({
    queryKey: ["verified-orders-without-dn"],
    queryFn: listVerifiedOrdersWithoutDn,
    enabled: canIssue || showPlanning,
  })
  const generatedNotes = useQuery({
    queryKey: ["delivery-notes", "generated"],
    queryFn: () => listDeliveryNotes({ status: "generated" }),
    enabled: canIssue,
  })

  const rows = useMemo(() => schedule.data ?? [], [schedule.data])
  const waiting = useMemo(() => unscheduledRows(rows), [rows])

  const pendingOrders = useMemo((): BeakerPendingOrder[] => {
    return (pendingQueue.data ?? []).map((order) => ({
      id: order.id,
      order_number: order.order_number,
      shop_id: order.shop_id,
      shop_name: order.shop_name,
      route_id: order.route_id,
      route_name: order.route_name,
      route_weekday: order.route_weekday,
      salesperson_name: order.salesperson_name,
      verified_at: order.verified_at,
    }))
  }, [pendingQueue.data])

  // Packing ATP for every verified order still waiting on a note, not only today.
  const pendingOrderIds = pendingOrders.map((order) => order.id)
  const packBatch = useQuery({
    queryKey: ["plan-order-availability-batch", pendingOrderIds.join(",")] as const,
    queryFn: () => checkPlanOrdersAvailability(pendingOrderIds),
    enabled: canIssue && pendingOrderIds.length > 0,
  })
  const packByOrderId = useMemo(() => {
    const map: Record<string, PlanOrderAvailability> = {}
    for (const row of packBatch.data ?? []) {
      if (row.order_id) map[row.order_id] = row
    }
    return map
  }, [packBatch.data])
  const blockedPending = pendingOrders.filter((order) => {
    const pack = packByOrderId[order.id]
    return Boolean(pack && !pack.can_pack)
  })

  const routeSources = useMemo((): BeakerRouteSource[] => {
    const shopById = new Map((shops.data ?? []).map((shop) => [shop.id, shop]))
    const shopsByRoute = new Map<string, BeakerRouteSource["shops"]>()
    for (const membership of memberships.data ?? []) {
      const shop = shopById.get(membership.shop_id)
      if (!shop) continue
      const list = shopsByRoute.get(membership.route_id) ?? []
      list.push({
        id: shop.id,
        name: shop.name,
        visitSequence: membership.visit_sequence,
      })
      shopsByRoute.set(membership.route_id, list)
    }
    return (routes.data ?? []).map((route) => {
      const routeShops = (shopsByRoute.get(route.id) ?? [])
        .slice()
        .sort(
          (left, right) =>
            left.visitSequence - right.visitSequence || left.name.localeCompare(right.name),
        )
      return {
        id: route.id,
        name: route.name,
        weekday: route.weekday,
        sort_order: route.sort_order,
        is_active: route.is_active,
        route_list: route.route_list,
        shops: routeShops,
      }
    })
  }, [routes.data, memberships.data, shops.data])

  const peopleByList = useMemo(() => {
    const map: Record<string, string | null> = {}
    for (const row of routePeople.data ?? []) {
      map[row.route_list] = row.delivery_person_name
    }
    return map
  }, [routePeople.data])

  const personIdsByList = useMemo(() => {
    const map: Record<string, string | null> = {}
    for (const row of routePeople.data ?? []) {
      map[row.route_list] = row.delivery_person_id
    }
    return map
  }, [routePeople.data])

  const beakerGroups = useMemo(
    () =>
      planningRouteBeakerBoard({
        routes: routeSources,
        rows,
        pendingOrders,
        peopleByList,
        personIdsByList,
        listOrder: ROUTE_LIST_ORDER,
      }),
    [routeSources, rows, pendingOrders, peopleByList, personIdsByList],
  )

  const selectedWeekdayKey = WEEKDAY_KEYS[weekdayIndex(selectedDate)]
  const selectedBeakers = useMemo(() => {
    return beakerGroups.flatMap((group) =>
      group.days
        .filter((day) => day.date === selectedDate || day.weekdayKey === selectedWeekdayKey)
        .flatMap((day) =>
          day.beakers.map((beaker) =>
            day.date === selectedDate ? beaker : { ...beaker, date: selectedDate },
          ),
        ),
    )
  }, [beakerGroups, selectedDate, selectedWeekdayKey])

  // vehicleTick forces re-read after sessionStorage writes.
  const vehicleByPerson = useMemo(() => {
    void vehicleTick
    const map: Record<string, { id: string; label: string } | null> = {}
    for (const beaker of selectedBeakers) {
      const personId = beaker.rows[0]?.delivery_person_id ?? beaker.deliveryPersonId ?? null
      const key = personId ?? ""
      if (key in map) continue
      map[key] = selectedDate ? readPlannedVehicle(selectedDate, personId) : null
    }
    return map
  }, [selectedBeakers, selectedDate, vehicleTick])

  const crew = useQuery({
    queryKey: deliveryScheduleKeys.crew(selectedDate),
    queryFn: () => listRouteDayCrew(selectedDate),
    enabled: Boolean(selectedDate) && showPlanning,
  })
  const drivers = useQuery({
    queryKey: deliveryScheduleKeys.persons,
    queryFn: listDeliveryPersons,
    enabled: showPlanning && canManage,
  })
  const helpers = useQuery({
    queryKey: deliveryScheduleKeys.helpers,
    queryFn: listPlanHelpers,
    enabled: showPlanning && canManage,
  })
  const vehicles = useQuery({
    queryKey: deliveryScheduleKeys.vehicles,
    queryFn: listPlanVehicles,
    enabled: showPlanning,
  })

  const planRows = useMemo(() => {
    const base = buildRouteDayPlanRows({ beakers: selectedBeakers, vehicleByPerson })
    const withCrew = applyRouteDayCrew(base, crew.data ?? [])
    // Generated notes leave the pending queue before they are sent onto the schedule.
    return withCrew.map((row) => {
      const extras =
        generatedNotesForRoute(generatedNotes.data ?? [], row).length +
        unscheduledSentNotesForRoute(rows, row).length
      if (extras === 0) return row
      return {
        ...row,
        orderCount: row.orderCount + extras,
      }
    })
  }, [selectedBeakers, vehicleByPerson, crew.data, generatedNotes.data, rows])

  // Unique order ids on the selected day so Load % uses live product weights.
  const planOrderIds = useMemo(() => {
    const ids = new Set<string>()
    for (const row of planRows) {
      for (const order of row.pendingOrders) ids.add(order.id)
      for (const note of row.rows) ids.add(note.order_id)
      for (const note of generatedNotesForRoute(generatedNotes.data ?? [], row)) {
        ids.add(note.order_id)
      }
    }
    return [...ids]
  }, [planRows, generatedNotes.data])

  const planWeightBatch = useQuery({
    queryKey: ["order-load-weight-batch", planOrderIds.join(",")] as const,
    queryFn: () => getOrdersLoadWeight(planOrderIds),
    enabled: showPlanning && Boolean(selectedDate) && planOrderIds.length > 0,
  })

  const loadByRouteKey = useMemo(() => {
    const byOrder = new Map<string, LoadWeightSummary>()
    for (const data of planWeightBatch.data ?? []) {
      if (data.order_id) byOrder.set(data.order_id, data)
    }
    const map: Record<string, LoadWeightSummary | undefined> = {}
    for (const row of planRows) {
      const ids = [
        ...row.pendingOrders.map((order) => order.id),
        ...row.rows.map((note) => note.order_id),
      ]
      const unique = [...new Set(ids)]
      if (unique.length === 0) {
        map[row.key] = {
          line_count: 0,
          total_weight_grams: 0,
          total_weight_kg: 0,
          complete: true,
          missing_product_weights: false,
        }
        continue
      }
      const summaries = unique.flatMap((id) => {
        const summary = byOrder.get(id)
        return summary ? [summary] : []
      })
      map[row.key] =
        summaries.length === unique.length ? sumLoadWeights(summaries) : undefined
    }
    return map
  }, [planRows, planWeightBatch.data])

  // Keep an open route modal aligned with saved crew after refresh.
  useEffect(() => {
    setDrawerRow((current) => {
      if (!current) return current
      return planRows.find((row) => row.key === current.key) ?? current
    })
  }, [planRows])

  const weekStats = useMemo(() => {
    const week = calendarWeekContaining(selectedDate)
    const stats: Record<string, WeekStripDayStats> = {}
    for (const date of week) {
      const key = WEEKDAY_KEYS[weekdayIndex(date)]
      const beakers = beakerGroups.flatMap((group) =>
        group.days.filter((day) => day.weekdayKey === key).flatMap((day) => day.beakers),
      )
      let orders = 0
      let routesActive = 0
      for (const beaker of beakers) {
        const notesOnDay = beaker.rows.filter((row) => row.delivery_date === date).length
        const pendingOnDay = beaker.date === date ? beaker.pendingOrders.length : 0
        const total = notesOnDay + pendingOnDay
        if (beaker.shopCount > 0) routesActive += 1
        orders += total
      }
      const unassignedVehicle = beakers.some((beaker) => {
        const hasWork =
          beaker.rows.some((row) => row.delivery_date === date) || beaker.date === date
        if (!hasWork || beakerOrderCount(beaker) === 0) return false
        const personId = beaker.rows[0]?.delivery_person_id ?? null
        return !readPlannedVehicle(date, personId)
      })
      let tone: WeekStripDayStats["tone"] = "muted"
      if (isSunday(date)) tone = "muted"
      else if (orders === 0) tone = "muted"
      else if (unassignedVehicle) tone = "warn"
      else tone = "ok"
      stats[date] = { date, routeCount: routesActive, orderCount: orders, tone }
    }
    return stats
  }, [beakerGroups, selectedDate])

  const kpis = useMemo(() => {
    const ordersToDeliver = planRows.reduce((sum, row) => sum + row.orderCount, 0)
    const routesActive = planRows.filter((row) => row.shopCount > 0).length
    // Orders still waiting for a note, plus created notes that have not been sent.
    const notesPending =
      planRows.reduce((sum, row) => sum + row.pendingCount, 0) +
      planRows.reduce((sum, row) => {
        if (row.runStatus === "sent" || row.runStatus === "acknowledged") return sum
        return sum + reviewNotesForRoute(row, generatedNotes.data ?? [], rows).length
      }, 0)
    const sentToGodown = planRows.filter(
      (row) => row.runStatus === "sent" || row.runStatus === "acknowledged",
    ).length
    const vehiclesUnassigned = planRows.filter(
      (row) => row.orderCount > 0 && !row.vehicleId,
    ).length
    const totalCases = planRows.reduce((sum, row) => sum + row.totalCases, 0)
    return {
      ordersToDeliver,
      routesActive,
      notesPending,
      sentToGodown,
      vehiclesUnassigned,
      totalCases,
    }
  }, [planRows, generatedNotes.data, rows])

  const readyToSend = planRows.filter(
    (row) =>
      row.runId &&
      (!row.runStatus || row.runStatus === "draft") &&
      row.noteCount > 0 &&
      routeDayCrewReady(row),
  )

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
    await queryClient.invalidateQueries({ queryKey: ["verified-orders-without-dn"] })
    await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
  }

  const handleNoteViewed = useCallback((noteId: string) => {
    setViewedNoteIds((current) => {
      if (current.has(noteId)) return current
      return markDeliveryNoteViewed(noteId)
    })
  }, [])

  function keyFor(orderId: string) {
    let key = idempotencyKeys.current.get(orderId)
    if (!key) {
      key = deliveryNoteIdempotencyKey("dn-plan")
      idempotencyKeys.current.set(orderId, key)
    }
    return key
  }

  const createPool = useMutation({
    mutationFn: async (orderIds: string[]) => {
      const blockers: string[] = []
      const missing = orderIds.filter((id) => !packByOrderId[id])
      const fetched = missing.length > 0 ? await checkPlanOrdersAvailability(missing) : []
      const packs = { ...packByOrderId }
      for (const row of fetched) packs[row.order_id] = row
      for (const id of orderIds) {
        const pack = packs[id] ?? (await checkPlanOrderAvailability(id))
        const summary = planOrderPackSummary(pack)
        if (summary) blockers.push(summary)
      }
      if (blockers.length > 0) {
        throw new Error(blockers.join(" "))
      }
      for (const id of orderIds) {
        await createAndSendDeliveryNote(id, keyFor(id))
      }
      return orderIds.length
    },
    onSuccess: async (count) => {
      notify.success(`Created and sent ${count} delivery ${count === 1 ? "note" : "notes"}.`)
      await refreshAll()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  /**
   * Step 1: create and generate notes so the Office Manager can view them.
   * Notes stay generated until Send, so they are not yet on the Godown sheet.
   */
  const createNotes = useMutation({
    mutationFn: async (row: RouteDayPlanRow) => {
      setCreatingRouteId(row.routeId)
      if (!canIssue) {
        throw new Error("You do not have permission to create delivery notes.")
      }
      if (row.pendingOrders.length === 0) {
        throw new Error("There are no verified orders waiting for a delivery note.")
      }
      const blockers: string[] = []
      const missing = row.pendingOrders.filter((order) => !packByOrderId[order.id]).map((order) => order.id)
      const fetched = missing.length > 0 ? await checkPlanOrdersAvailability(missing) : []
      const packs = { ...packByOrderId }
      for (const item of fetched) packs[item.order_id] = item
      for (const order of row.pendingOrders) {
        const pack = packs[order.id] ?? (await checkPlanOrderAvailability(order.id))
        const summary = planOrderPackSummary(pack)
        if (summary) blockers.push(summary)
      }
      if (blockers.length > 0) {
        throw new Error(blockers.join(" "))
      }
      for (const order of row.pendingOrders) {
        await createDeliveryNote(order.id, keyFor(order.id))
      }
      return row
    },
    onSuccess: async (row) => {
      setCreatingRouteId(null)
      setDrawerRow(row)
      notify.success("Delivery note created. View it, then send to the Store Keeper.")
      await refreshAll()
    },
    onError: (error: Error) => {
      setCreatingRouteId(null)
      notify.error(error.message)
    },
  })

  /**
   * Step 2: after the notes have been viewed, send them onto the draft run
   * sheet and hand that sheet to the Store Keeper.
   */
  const sendOne = useMutation({
    mutationFn: async (row: RouteDayPlanRow) => {
      setSendingRouteId(row.routeId)
      if (!canManage) {
        throw new Error("You do not have permission to send the run sheet to the Store Keeper.")
      }
      if (row.pendingOrders.length > 0) {
        throw new Error("Create and view the delivery notes before sending to the Store Keeper.")
      }
      const generated = generatedNotes.data ?? (await listDeliveryNotes({ status: "generated" }))
      const reviewNotes = reviewNotesForRoute(row, generated, rows)
      if (!allReviewNotesViewed(reviewNotes, readViewedDeliveryNotes())) {
        throw new Error("View the delivery note before sending to the Store Keeper.")
      }
      assertRouteDayCrewReady(row)
      return sendRouteDayToGodownManager(row, keyFor)
    },
    onSuccess: async () => {
      setSendingRouteId(null)
      setSendConfirmRow(null)
      setDrawerRow(null)
      notify.success("Delivery note sent to the Store Keeper.")
      await refreshAll()
    },
    onError: (error: Error) => {
      setSendingRouteId(null)
      notify.error(error.message)
    },
  })

  const sendAll = useMutation({
    mutationFn: async () => {
      await buildDeliveryRuns(selectedDate)
      const runs = await listDeliveryRuns({
        from: selectedDate,
        to: selectedDate,
        status: "draft",
      })
      // Send only sheets whose route day already has vehicle, driver, and helper.
      const sendableRunIds = new Set(
        readyToSend.map((row) => row.runId).filter((id): id is string => Boolean(id)),
      )
      const sendable = runs.filter((run) => sendableRunIds.has(run.id))
      for (const run of sendable) {
        await sendDeliveryRun({
          runId: run.id,
          expectedVersion: run.version,
          idempotencyKey: scheduleIdempotencyKey("dr-send-all"),
        })
      }
      return sendable.length
    },
    onSuccess: async (count) => {
      setSendAllOpen(false)
      notify.success(
        count > 0
          ? `Sent ${count} run ${count === 1 ? "sheet" : "sheets"} to the Store Keeper.`
          : "No draft run sheets to send for this day.",
      )
      await refreshAll()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const saveCrew = useMutation({
    mutationFn: (input: {
      row: RouteDayPlanRow
      vehicleId: string | null
      driverId: string | null
      helperIds: string[]
    }) =>
      setRouteDayCrew({
        deliveryDate: input.row.deliveryDate,
        routeId: input.row.routeId,
        vehicleId: input.vehicleId,
        driverId: input.driverId,
        helperIds: input.helperIds,
      }),
    onSuccess: async (rows, input) => {
      queryClient.setQueryData(deliveryScheduleKeys.crew(input.row.deliveryDate), rows)
      const match = (vehicles.data ?? []).find((item) => item.id === input.vehicleId)
      // Keep printed-note vehicle labels working until Dispatch confirms the vehicle.
      writePlannedVehicle(
        input.row.deliveryDate,
        input.driverId ?? input.row.deliveryPersonId,
        match
          ? {
              id: match.id,
              label: `${match.display_name} · ${match.registration_number}`,
            }
          : null,
      )
      setVehicleTick((value) => value + 1)
      const planned = rows.find((item) => item.route_id === input.row.routeId)
      setDrawerRow((current) =>
        current && current.key === input.row.key
          ? {
              ...current,
              deliveryPersonId: planned?.driver_id ?? current.deliveryPersonId,
              deliveryPersonName: planned?.driver_name?.trim() || current.deliveryPersonName,
              vehicleId: planned?.vehicle_id ?? null,
              vehicleLabel: planned?.vehicle_label ?? null,
              vehicleCapacityKg: planned?.capacity_kg ?? null,
              vehicleCapacityStatus: planned?.capacity_status ?? null,
              helpers: planned?.helpers ?? [],
              noteStatus:
                planned?.vehicle_id &&
                (current.runStatus === "sent" || current.runStatus === "acknowledged")
                  ? "vehicle_assigned"
                  : current.noteStatus,
            }
          : current,
      )
    },
    onError: (error: Error) => notify.error(error.message),
  })

  function assignVehicle(row: RouteDayPlanRow, vehicleId: string) {
    saveCrew.mutate({
      row,
      vehicleId: vehicleId || null,
      driverId: row.deliveryPersonId,
      helperIds: row.helpers.map((helper) => helper.id),
    })
  }

  function shiftDate(delta: number) {
    let next = addDays(selectedDate, delta)
    // Skip Sundays when stepping.
    if (isSunday(next)) next = addDays(next, delta > 0 ? 1 : -1)
    setSelectedDate(next)
  }

  const boardLoading =
    showPlanning &&
    (schedule.isLoading || routes.isLoading || shops.isLoading || memberships.isLoading)

  return (
    <section className="min-w-0">
      <PageHeader
        title={godownInbox ? "Godown notes" : "Delivery plan"}
        description={
          godownInbox
            ? "Run sheets arrive the working day before delivery. Pick goods, load the assigned vehicle, then hand over when the crew arrives."
            : "Allocate verified orders to route days, create notes, send them to the Store Keeper the day before delivery, and assign vehicle and crew."
        }
        action={
          showPlanning && activeTab === "plan" ? (
            <Button
              type="button"
              disabled={readyToSend.length === 0 || sendAll.isPending}
              onClick={() => setSendAllOpen(true)}
            >
              Send all notes to Store Keeper ({readyToSend.length})
            </Button>
          ) : null
        }
      />

      {showPlanning ? (
        <NeedsAttentionBanner
          rows={waiting}
          onResolve={() => {
            setResolveWaiting(true)
            setTab("plan")
          }}
        />
      ) : null}

      {tabs.length > 1 ? (
        <div role="tablist" aria-label="Delivery plan sections" className="mb-4 mt-4 flex flex-wrap gap-2">
          {tabs.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={activeTab === name}
              aria-label={pendingAriaLabel(TAB_LABEL[name], tabCount[name])}
              onClick={() => setTab(name)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium ring-1 ring-border transition",
                activeTab === name
                  ? "bg-foreground text-background"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {TAB_LABEL[name]}
              <CountBadge
                count={tabCount[name]}
                tone={activeTab === name ? "onDark" : "tab"}
              />
            </button>
          ))}
        </div>
      ) : null}

      {activeTab === "plan" && showPlanning ? (
        <div className="mt-4 grid gap-4">
          {canIssue && blockedPending.length > 0 ? (
            <div
              role="status"
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-950"
            >
              <p className="font-medium">
                {blockedPending.length === 1
                  ? "1 verified order cannot be packed"
                  : `${blockedPending.length} verified orders cannot be packed`}
              </p>
              <ul className="mt-1 grid gap-1">
                {blockedPending.map((order) => (
                  <li key={order.id}>
                    {planOrderPackSummary(packByOrderId[order.id]!) ?? order.order_number}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <DateToolbar
            selectedDate={selectedDate}
            onSelect={setSelectedDate}
            onShift={shiftDate}
            cutoff={cutoff}
          />

          <KpiStrip kpis={kpis} />

          <DeliveryWeekStrip
            selectedDate={selectedDate}
            onSelect={(date) => {
              if (!isSunday(date)) setSelectedDate(date)
            }}
            statsByDate={weekStats}
          />

          {boardLoading ? (
            <PlanSkeleton />
          ) : schedule.error || routes.error ? (
            <p role="alert" className="text-sm text-destructive">
              {(schedule.error ?? routes.error)?.message}
            </p>
          ) : (
            <RouteDayTable
              rows={planRows}
              vehicles={vehicles.data ?? []}
              canManage={canManage}
              canIssue={canIssue}
              onOpen={setDrawerRow}
              onCreateNotes={(row) => createNotes.mutate(row)}
              onSend={(row) => setSendConfirmRow(row)}
              onAssignVehicle={assignVehicle}
              creatingRouteId={creatingRouteId}
              sendingRouteId={sendingRouteId}
              generatedNotes={generatedNotes.data ?? []}
              scheduleNotes={rows}
              viewedNoteIds={viewedNoteIds}
              loadByRouteKey={loadByRouteKey}
            />
          )}

          {resolveWaiting && waiting.length > 0 ? (
            <WaitingList
              rows={waiting}
              canSchedule={canSchedule}
              onEdit={setEditing}
              onClose={() => setResolveWaiting(false)}
            />
          ) : null}
        </div>
      ) : null}

      {activeTab === "pool" && showPlanning ? (
        <div className="mt-4">
          <OrdersPoolPanel
            orders={pendingOrders}
            canIssue={canIssue}
            creating={createPool.isPending}
            packByOrderId={packByOrderId}
            onCreateSelected={(ids) => createPool.mutate(ids)}
          />
        </div>
      ) : null}

      {activeTab === "godown" ? <GodownNotesPanel canReceive={canReceive} /> : null}

      {activeTab === "routes" ? <RoutePeoplePanel canEdit={canManage} /> : null}

      <RouteDayDrawer
        row={drawerRow}
        open={Boolean(drawerRow)}
        onOpenChange={(open) => {
          if (!open) setDrawerRow(null)
        }}
        vehicles={vehicles.data ?? []}
        drivers={drivers.data ?? []}
        helpers={helpers.data ?? []}
        canManage={canManage}
        canIssue={canIssue}
        pending={saveCrew.isPending}
        creating={Boolean(drawerRow && creatingRouteId === drawerRow.routeId)}
        sending={Boolean(drawerRow && sendingRouteId === drawerRow.routeId)}
        generatedNotes={generatedNotes.data ?? []}
        scheduleNotes={rows}
        viewedNoteIds={viewedNoteIds}
        onNoteViewed={handleNoteViewed}
        onSaveCrew={(input) => saveCrew.mutateAsync(input)}
        onCreateNotes={(row) => createNotes.mutate(row)}
        onSendToGodown={(row) => setSendConfirmRow(row)}
        packByOrderId={packByOrderId}
        load={drawerRow ? loadByRouteKey[drawerRow.key] : undefined}
      />

      <ScheduleNoteDialog row={editing} onClose={() => setEditing(null)} />

      <AppModal
        open={Boolean(sendConfirmRow)}
        onOpenChange={(open) => {
          if (!open && !sendOne.isPending) setSendConfirmRow(null)
        }}
        title="Send to Store Keeper"
        description={
          sendConfirmRow
            ? `Send ${sendConfirmRow.routeName} notes for ${formatDay(sendConfirmRow.deliveryDate)} to the Store Keeper.`
            : "Send this route day's notes to the Store Keeper."
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSendConfirmRow(null)}
              disabled={sendOne.isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={sendOne.isPending || !sendConfirmRow}
              onClick={() => {
                if (sendConfirmRow) sendOne.mutate(sendConfirmRow)
              }}
            >
              {sendOne.isPending ? "Sending…" : "Confirm send"}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-muted-foreground">
          Stock does not change on send. Stock is held when the Store Keeper accepts the run
          sheet the day before delivery.
        </p>
      </AppModal>

      <AppModal
        open={sendAllOpen}
        onOpenChange={setSendAllOpen}
        title="Send all notes to Store Keeper"
        description={`Send draft run sheets for ${formatDay(selectedDate)} to the Store Keeper. ${cutoff.label}.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSendAllOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={sendAll.isPending || readyToSend.length === 0}
              onClick={() => sendAll.mutate()}
            >
              {sendAll.isPending ? "Sending…" : "Confirm send"}
            </Button>
          </div>
        }
      >
        <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
          {readyToSend.map((row) => (
            <li key={row.key} className="rounded-md border border-border px-3 py-2">
              <p className="font-medium">{row.routeName}</p>
              <p className="text-muted-foreground">
                {row.deliveryPersonName} · {row.noteCount} notes · {row.runNumber ?? "draft run"}
              </p>
            </li>
          ))}
        </ul>
      </AppModal>
    </section>
  )
}

function DateToolbar({
  selectedDate,
  onSelect,
  onShift,
  cutoff,
}: {
  selectedDate: string
  onSelect: (iso: string) => void
  onShift: (delta: number) => void
  cutoff: ReturnType<typeof cutoffUrgency>
}) {
  const today = businessToday()
  const tomorrow = earliestDeliveryDay()

  return (
    <div className="flex flex-col gap-3 rounded-md border border-[#c5d9ec] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Previous day"
          onClick={() => onShift(-1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <label className="grid gap-1 text-sm font-medium text-[#0a3f78]">
          <span className="sr-only">Delivery date</span>
          <input
            type="date"
            className="h-10 rounded-md border border-input bg-white px-2.5 text-sm"
            value={selectedDate}
            onChange={(event) => {
              const value = event.target.value
              if (value && !isSunday(value)) onSelect(value)
            }}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Next day"
          onClick={() => onShift(1)}
        >
          <ChevronRight className="size-4" />
        </Button>
        <Button
          type="button"
          variant={selectedDate === today ? "default" : "outline"}
          size="sm"
          onClick={() => onSelect(isSunday(today) ? tomorrow : today)}
        >
          Today
        </Button>
        <Button
          type="button"
          variant={selectedDate === tomorrow ? "default" : "outline"}
          size="sm"
          onClick={() => onSelect(tomorrow)}
        >
          Tomorrow
        </Button>
        <p className="text-sm font-medium text-[#0a3f78]">{formatDay(selectedDate)}</p>
      </div>
      <p
        className={cn(
          "rounded-md px-2.5 py-1.5 text-sm",
          cutoff.urgency === "ok" && "bg-slate-100 text-slate-700",
          cutoff.urgency === "soon" && "bg-amber-100 text-amber-900",
          cutoff.urgency === "overdue" && "bg-red-100 text-red-800",
        )}
      >
        {cutoff.label}
      </p>
    </div>
  )
}

function KpiStrip({
  kpis,
}: {
  kpis: {
    ordersToDeliver: number
    routesActive: number
    notesPending: number
    sentToGodown: number
    vehiclesUnassigned: number
    totalCases: number
  }
}) {
  const items = [
    { label: "Orders to deliver", value: kpis.ordersToDeliver },
    { label: "Routes active", value: kpis.routesActive },
    { label: "Notes pending", value: kpis.notesPending },
    { label: "Sent to godown", value: kpis.sentToGodown },
    { label: "Vehicles unassigned", value: kpis.vehiclesUnassigned },
    { label: "Total cases", value: kpis.totalCases },
  ]
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((item) => (
        <li
          key={item.label}
          className="rounded-md border border-[#c5d9ec] bg-white px-3 py-2"
        >
          <p className="text-xs text-[#5a7f9f]">{item.label}</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#0a3f78]">
            {item.value}
          </p>
        </li>
      ))}
    </ul>
  )
}

function PlanSkeleton() {
  return (
    <div className="grid gap-2">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  )
}

function WaitingList({
  rows,
  canSchedule,
  onEdit,
  onClose,
}: {
  rows: ScheduleRow[]
  canSchedule: boolean
  onEdit: (row: ScheduleRow) => void
  onClose: () => void
}) {
  return (
    <section className="grid gap-2 rounded-md border border-amber-200 bg-amber-50/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-[#0a3f78]">Resolve route decisions</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Hide
        </Button>
      </div>
      <ul className="grid gap-2">
        {rows.map((row) => (
          <li
            key={row.delivery_note_id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-3 py-2 text-sm ring-1 ring-border"
          >
            <div>
              <Link
                to={`/deliveries/${row.delivery_note_id}`}
                className="font-medium underline-offset-2 hover:underline"
              >
                {row.delivery_note_number}
              </Link>
              <p className="text-muted-foreground">
                {row.shop_name} · Order {row.order_number}
              </p>
            </div>
            {canSchedule ? (
              <Button type="button" size="sm" onClick={() => onEdit(row)}>
                Set delivery date
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Sent / draft run sheets for the Store Keeper inbox and OM overview. */
function GodownNotesPanel({ canReceive }: { canReceive: boolean }) {
  const [status, setStatus] = useState("all")
  const from = addDays(businessToday(), -RUN_HISTORY_DAYS)
  const runs = useQuery({
    queryKey: deliveryScheduleKeys.runs(from, "", status),
    queryFn: () => listDeliveryRuns({ from, status }),
  })

  if (runs.isLoading) return <LoadingBlock label="Loading godown notes" />
  if (runs.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {runs.error.message}
      </p>
    )
  }

  const list = runs.data ?? []
  return (
    <div className="mt-4 grid gap-3">
      <p className="text-sm text-muted-foreground">
        {canReceive
          ? "Notes and run sheets sent to you for picking and loading."
          : "Run sheets sent to the Store Keeper, with pick/load status. (Former Run sheets tab.)"}
      </p>
      <FilterToolbar>
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="all">All notes</option>
          <option value="draft">Not sent yet</option>
          <option value="sent">Sent to godown</option>
          <option value="acknowledged">Accepted / picking</option>
          <option value="cancelled">Cancelled</option>
        </FilterSelect>
      </FilterToolbar>
      {list.length === 0 ? (
        <EmptyState
          title="No godown notes"
          description="When run sheets are sent for a delivery day, they appear here."
        />
      ) : (
        <ul className="grid gap-2">
          {list.map((run) => (
            <GodownRunCard key={run.id} run={run} />
          ))}
        </ul>
      )}
    </div>
  )
}

function GodownRunCard({ run }: { run: DeliveryRunRow }) {
  return (
    <li>
      <Link
        to={`/delivery-plan/runs/${run.id}`}
        className="block rounded-md border border-[#c5d9ec] bg-white p-4 transition hover:border-[#0a3f78]/40"
      >
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-[#0a3f78]">{run.run_number}</p>
          <StatusBadge tone={runStatusTone(run.status)}>{runStatusLabel(run.status)}</StatusBadge>
          {run.blocked_count ? (
            <StatusBadge tone="danger">
              {run.blocked_count} need{run.blocked_count === 1 ? "s" : ""} attention
            </StatusBadge>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatDay(run.delivery_date)} · {run.delivery_person_name ?? "Driver"}
          {run.godown_name ? ` · ${run.godown_name}` : ""}
        </p>
        <p className="mt-1 text-sm text-muted-foreground tabular-nums">
          {run.note_count ?? 0} notes · {run.total_cases ?? 0} cases
        </p>
      </Link>
    </li>
  )
}

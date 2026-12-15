/**
 * Delivery plan — workflow screen for Office Manager prior-day planning.
 *
 * Verified orders → route-day notes → send to Godown Manager (day before delivery) →
 * assign vehicle/crew → Godown picks & loads → Dispatch/delivery unchanged.
 */
import { useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "cn"
import { AppModal } from "@/components/shared/AppModal"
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
  createAndSendDeliveryNote,
  deliveryNoteIdempotencyKey,
  listVerifiedOrdersWithoutDn,
} from "@/lib/delivery-notes/api"
import {
  buildDeliveryRuns,
  deliveryScheduleKeys,
  listDeliveryRuns,
  listDeliverySchedule,
  listRouteDeliveryPersons,
  scheduleIdempotencyKey,
  sendDeliveryRun,
  type DeliveryRunRow,
  type ScheduleRow,
} from "@/lib/delivery-schedule/api"
import { buildRouteDayPlanRows, type RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"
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
import { listAssignableVehicles } from "@/lib/dispatch/api"
import { loadRows, loadRowsIfPresent } from "@/lib/masters/api"
import { ROUTE_LIST_ORDER } from "@/lib/masters/route-lists"
import type { SalesRouteRow, ShopRouteMembership } from "@/lib/masters/shop-routes"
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

  const [selectedDate, setSelectedDate] = useState(() => earliestDeliveryDay())
  const [resolveWaiting, setResolveWaiting] = useState(false)
  const [editing, setEditing] = useState<ScheduleRow | null>(null)
  const [drawerRow, setDrawerRow] = useState<RouteDayPlanRow | null>(null)
  const [sendAllOpen, setSendAllOpen] = useState(false)
  const [creatingRouteId, setCreatingRouteId] = useState<string | null>(null)
  const [sendingRouteId, setSendingRouteId] = useState<string | null>(null)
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

  const beakerGroups = useMemo(
    () =>
      planningRouteBeakerBoard({
        routes: routeSources,
        rows,
        pendingOrders,
        peopleByList,
        listOrder: ROUTE_LIST_ORDER,
      }),
    [routeSources, rows, pendingOrders, peopleByList],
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
      const personId = beaker.rows[0]?.delivery_person_id ?? null
      const key = personId ?? ""
      if (key in map) continue
      map[key] = selectedDate ? readPlannedVehicle(selectedDate, personId) : null
    }
    return map
  }, [selectedBeakers, selectedDate, vehicleTick])

  const planRows = useMemo(
    () => buildRouteDayPlanRows({ beakers: selectedBeakers, vehicleByPerson }),
    [selectedBeakers, vehicleByPerson],
  )

  const branchForVehicles =
    planRows.find((row) => row.rows[0]?.branch_id)?.rows[0]?.branch_id ??
    rows.find((row) => row.branch_id)?.branch_id ??
    ""

  const vehicles = useQuery({
    queryKey: ["assignable-vehicles", branchForVehicles],
    queryFn: () => listAssignableVehicles(branchForVehicles),
    enabled: Boolean(branchForVehicles) && showPlanning,
  })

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
    const notesPending = planRows.reduce((sum, row) => sum + row.pendingCount, 0)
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
  }, [planRows])

  const readyToSend = planRows.filter(
    (row) => row.runId && (!row.runStatus || row.runStatus === "draft") && row.noteCount > 0,
  )

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
    await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
    await queryClient.invalidateQueries({ queryKey: ["verified-orders-without-dn"] })
    await queryClient.invalidateQueries({ queryKey: ["delivery-notes"] })
  }

  function keyFor(orderId: string) {
    let key = idempotencyKeys.current.get(orderId)
    if (!key) {
      key = deliveryNoteIdempotencyKey("dn-plan")
      idempotencyKeys.current.set(orderId, key)
    }
    return key
  }

  const createNotes = useMutation({
    mutationFn: async (row: RouteDayPlanRow) => {
      setCreatingRouteId(row.routeId)
      const results: string[] = []
      for (const order of row.pendingOrders) {
        await createAndSendDeliveryNote(order.id, keyFor(order.id))
        results.push(order.order_number)
      }
      return results
    },
    onSuccess: async (numbers) => {
      setCreatingRouteId(null)
      notify.success(
        `Created and sent ${numbers.length} delivery ${numbers.length === 1 ? "note" : "notes"}.`,
      )
      await refreshAll()
    },
    onError: (error: Error) => {
      setCreatingRouteId(null)
      notify.error(error.message)
    },
  })

  const createPool = useMutation({
    mutationFn: async (orderIds: string[]) => {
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

  const sendOne = useMutation({
    mutationFn: async (row: RouteDayPlanRow) => {
      setSendingRouteId(row.routeId)
      let runId = row.runId
      if (!runId) {
        await buildDeliveryRuns(row.deliveryDate)
      }
      const runs = await listDeliveryRuns({
        from: row.deliveryDate,
        to: row.deliveryDate,
        status: "draft",
      })
      const detail =
        (runId ? runs.find((item) => item.id === runId) : null) ??
        runs.find((item) => item.delivery_person_id === row.deliveryPersonId) ??
        runs[0]
      if (!detail) throw new Error("Could not find a draft run sheet for this route.")
      return sendDeliveryRun({
        runId: detail.id,
        expectedVersion: detail.version,
        idempotencyKey: scheduleIdempotencyKey("dr-send"),
      })
    },
    onSuccess: async () => {
      setSendingRouteId(null)
      notify.success("Run sheet sent to the Godown Manager.")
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
      for (const run of runs) {
        await sendDeliveryRun({
          runId: run.id,
          expectedVersion: run.version,
          idempotencyKey: scheduleIdempotencyKey("dr-send-all"),
        })
      }
      return runs.length
    },
    onSuccess: async (count) => {
      setSendAllOpen(false)
      notify.success(
        count > 0
          ? `Sent ${count} run ${count === 1 ? "sheet" : "sheets"} to the Godown Manager.`
          : "No draft run sheets to send for this day.",
      )
      await refreshAll()
    },
    onError: (error: Error) => notify.error(error.message),
  })

  function assignVehicle(row: RouteDayPlanRow, vehicleId: string) {
    const match = (vehicles.data ?? []).find((item) => item.id === vehicleId)
    writePlannedVehicle(
      row.deliveryDate,
      row.deliveryPersonId,
      match
        ? {
            id: match.id,
            label: `${match.display_name} · ${match.registration_number}`,
          }
        : null,
    )
    setVehicleTick((value) => value + 1)
    setDrawerRow((current) =>
      current && current.key === row.key
        ? {
            ...current,
            vehicleId: match?.id ?? null,
            vehicleLabel: match
              ? `${match.display_name} · ${match.registration_number}`
              : null,
            noteStatus:
              match && (current.runStatus === "sent" || current.runStatus === "acknowledged")
                ? "vehicle_assigned"
                : current.noteStatus,
          }
        : current,
    )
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
            : "Allocate verified orders to route days, create notes, send them to the Godown Manager the day before delivery, and assign vehicle and crew."
        }
        action={
          showPlanning && activeTab === "plan" ? (
            <Button
              type="button"
              disabled={readyToSend.length === 0 || sendAll.isPending}
              onClick={() => setSendAllOpen(true)}
            >
              Send all notes to godown ({readyToSend.length})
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
              onClick={() => setTab(name)}
              className={cn(
                "rounded-full px-4 py-1.5 text-sm font-medium ring-1 ring-border transition",
                activeTab === name
                  ? "bg-foreground text-background"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {TAB_LABEL[name]}
            </button>
          ))}
        </div>
      ) : null}

      {activeTab === "plan" && showPlanning ? (
        <div className="mt-4 grid gap-4">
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
              onSend={(row) => sendOne.mutate(row)}
              onAssignVehicle={assignVehicle}
              creatingRouteId={creatingRouteId}
              sendingRouteId={sendingRouteId}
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
        canManage={canManage}
        onAssignVehicle={assignVehicle}
      />

      <ScheduleNoteDialog row={editing} onClose={() => setEditing(null)} />

      <AppModal
        open={sendAllOpen}
        onOpenChange={setSendAllOpen}
        title="Send all notes to godown"
        description={`Send draft run sheets for ${formatDay(selectedDate)} to the Godown Manager. ${cutoff.label}.`}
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
              {sendAll.isPending ? "Sending…" : `Send ${readyToSend.length}`}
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

/** Sent / draft run sheets for the Godown Manager inbox and OM overview. */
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
          : "Run sheets sent to the Godown Manager, with pick/load status. (Former Run sheets tab.)"}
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

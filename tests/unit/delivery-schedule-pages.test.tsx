/**
 * Screens for the Office Manager delivery plan and the Store Keeper's run sheets.
 * The RPC layer is mocked; these tests check what each role sees and which calls it makes.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryRouter, RouterProvider } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DeliveryRunDetailPage } from "@/features/delivery-schedule/DeliveryRunDetailPage"
import { DeliverySchedulePage } from "@/features/delivery-schedule/DeliverySchedulePage"
import {
  addDays,
  businessToday,
  isSunday,
  weekdayIndex,
} from "@/lib/delivery-schedule/rules"

const access = vi.hoisted(() => ({ permissions: [] as string[] }))

const api = vi.hoisted(() => ({
  listDeliverySchedule: vi.fn(),
  getDeliveryScheduleSuggestion: vi.fn(),
  listDeliveryPersons: vi.fn(),
  scheduleDeliveryNote: vi.fn(),
  buildDeliveryRuns: vi.fn(),
  listDeliveryRuns: vi.fn(),
  getDeliveryRun: vi.fn(),
  sendDeliveryRun: vi.fn(),
  cancelDeliveryRun: vi.fn(),
  acknowledgeDeliveryRun: vi.fn(),
  listRouteDeliveryPersons: vi.fn(),
  setRouteListDeliveryPerson: vi.fn(),
}))

const masters = vi.hoisted(() => ({
  loadRows: vi.fn(),
  loadRowsIfPresent: vi.fn(),
}))

const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: [],
    permissions: access.permissions,
    can: (permission: string) => access.permissions.includes(permission),
  }),
}))

vi.mock("@/lib/utilities/notify", () => ({
  notify: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/notifications/use-nav-notification-counts", () => ({
  useNavNotificationCounts: () => ({
    byPath: {},
    leave: { approvals: 0, apply: 0 },
    deliveryPlan: { plan: 0, pool: 0, godown: 0 },
    emailPo: 0,
  }),
}))

vi.mock("@/lib/delivery-schedule/api", () => ({
  deliveryScheduleKeys: {
    schedule: ["delivery-schedule"],
    runs: (from: string, to: string, status: string) => ["delivery-runs", from, to, status],
    runsAll: ["delivery-runs"],
    run: (id: string) => ["delivery-run", id],
    suggestion: (id: string) => ["delivery-schedule-suggestion", id],
    routePeople: ["route-delivery-persons"],
    persons: ["delivery-persons"],
    helpers: ["plan-helpers"],
    vehicles: ["plan-vehicles"],
    crew: (date: string) => ["route-day-crew", date],
  },
  scheduleIdempotencyKey: (prefix: string) => `${prefix}-test-key-0001`,
  listDeliverySchedule: () => api.listDeliverySchedule(),
  getDeliveryScheduleSuggestion: (...args: unknown[]) => api.getDeliveryScheduleSuggestion(...args),
  listDeliveryPersons: () => api.listDeliveryPersons(),
  scheduleDeliveryNote: (...args: unknown[]) => api.scheduleDeliveryNote(...args),
  buildDeliveryRuns: (...args: unknown[]) => api.buildDeliveryRuns(...args),
  listDeliveryRuns: (...args: unknown[]) => api.listDeliveryRuns(...args),
  getDeliveryRun: (...args: unknown[]) => api.getDeliveryRun(...args),
  sendDeliveryRun: (...args: unknown[]) => api.sendDeliveryRun(...args),
  cancelDeliveryRun: (...args: unknown[]) => api.cancelDeliveryRun(...args),
  acknowledgeDeliveryRun: (...args: unknown[]) => api.acknowledgeDeliveryRun(...args),
  listRouteDeliveryPersons: () => api.listRouteDeliveryPersons(),
  setRouteListDeliveryPerson: (...args: unknown[]) => api.setRouteListDeliveryPerson(...args),
  listRouteDayCrew: () => Promise.resolve([]),
  listPlanHelpers: () => Promise.resolve([]),
  listPlanVehicles: () => Promise.resolve([]),
}))

vi.mock("@/lib/dispatch/api", () => ({
  listAssignableVehicles: () => Promise.resolve([]),
  listPlanVehicles: () => Promise.resolve([]),
  listDispatchAssignees: () => Promise.resolve([]),
}))

vi.mock("@/lib/orders/api", () => ({
  getDeliveryNoteLoadWeight: () =>
    Promise.resolve({
      order_id: "ord-2",
      line_count: 1,
      total_weight_grams: 1000,
      total_weight_kg: 1,
      complete: true,
      missing_product_weights: false,
    }),
  getOrderLoadWeight: () =>
    Promise.resolve({
      order_id: "ord-2",
      line_count: 1,
      total_weight_grams: 1000,
      total_weight_kg: 1,
      complete: true,
      missing_product_weights: false,
    }),
  getOrdersLoadWeight: (orderIds: string[]) =>
    Promise.resolve(
      orderIds.map((orderId) => ({
        order_id: orderId,
        line_count: 1,
        total_weight_grams: 1000,
        total_weight_kg: 1,
        complete: true,
        missing_product_weights: false,
      })),
    ),
  getDeliveryNotesLoadWeight: (noteIds: string[]) =>
    Promise.resolve(
      noteIds.map((noteId) => ({
        delivery_note_id: noteId,
        order_id: "ord-2",
        line_count: 1,
        total_weight_grams: 1000,
        total_weight_kg: 1,
        complete: true,
        missing_product_weights: false,
      })),
    ),
}))

vi.mock("@/lib/delivery-notes/api", () => ({
  listVerifiedOrdersWithoutDn: () => Promise.resolve([]),
  createAndSendDeliveryNote: vi.fn(),
  createDeliveryNote: vi.fn(),
  checkPlanOrderAvailability: vi.fn(),
  checkPlanOrdersAvailability: () => Promise.resolve([]),
  getDeliveryNotes: () => Promise.resolve([]),
  deliveryNoteIdempotencyKey: (prefix: string) => `${prefix}-test-key-0001`,
}))

vi.mock("@/lib/masters/api", () => ({
  loadRows: (...args: unknown[]) => masters.loadRows(...args),
  loadRowsIfPresent: (...args: unknown[]) => masters.loadRowsIfPresent(...args),
}))

/** A working day at least two days ahead, so it is always a valid delivery date. */
function futureWorkingDay() {
  let day = addDays(businessToday(), 2)
  if (isSunday(day)) day = addDays(day, 1)
  return day
}

const DAY = futureWorkingDay()

const waitingRow = {
  delivery_note_id: "dn-1",
  delivery_note_number: "DN-1",
  version: 4,
  branch_id: "g1",
  order_id: "ord-1",
  order_number: "SO-1",
  shop_id: "shop-1",
  shop_name: "Haritha Stores",
  sent_at: "2026-12-01T10:00:00+00:00",
  total_cases: 12,
  delivery_date: null,
  delivery_route_id: null,
  delivery_route_name: null,
  delivery_person_id: null,
  delivery_person_name: null,
  run_id: null,
  run_number: null,
  run_status: null,
}

const scheduledRow = {
  ...waitingRow,
  delivery_note_id: "dn-2",
  delivery_note_number: "DN-2",
  order_number: "SO-2",
  shop_id: "shop-2",
  shop_name: "A M Store",
  delivery_date: DAY,
  delivery_route_id: "route-1",
  delivery_route_name: "Ernakulam",
  delivery_person_id: "p-liji",
  delivery_person_name: "Liji",
}

function runDetail(overrides: Record<string, unknown> = {}, noteOverrides: Record<string, unknown> = {}) {
  return {
    run: {
      id: "run-1",
      run_number: "DR-1",
      branch_id: "g1",
      delivery_date: DAY,
      delivery_person_id: "p-liji",
      status: "draft",
      version: 2,
      created_at: "2026-12-04T05:00:00+00:00",
      sent_at: null,
      acknowledged_at: null,
      cancelled_at: null,
      delivery_person_name: "Liji",
      godown_name: "Main",
      ...overrides,
    },
    notes: [
      {
        run_note_id: "rn-1",
        stop_sequence: 1,
        allocation_status: "pending",
        allocation_message: null,
        delivery_note_id: "dn-2",
        delivery_note_number: "DN-2",
        order_id: "ord-2",
        order_number: "SO-2",
        shop_id: "shop-2",
        shop_name: "A M Store",
        shop_address: null,
        shop_phone: null,
        route_name: "Ernakulam",
        total_cases: 5,
        picking: null,
        lines: [{ product_id: "pr-1", sku: "SKU-1", product_name: "Soap", requested_cases: 5 }],
        ...noteOverrides,
      },
    ],
    products: [{ product_id: "pr-1", sku: "SKU-1", product_name: "Soap", total_cases: 5 }],
    events: [],
  }
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/delivery-plan", element: <DeliverySchedulePage /> },
      { path: "/delivery-plan/runs/:runId", element: <DeliveryRunDetailPage /> },
    ],
    { initialEntries: [path] },
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  access.permissions = [
    "delivery_notes.schedule",
    "delivery_runs.manage",
    "delivery_notes.issue",
  ]
  api.listDeliverySchedule.mockResolvedValue([waitingRow, scheduledRow])
  api.listDeliveryRuns.mockResolvedValue([])
  api.listDeliveryPersons.mockResolvedValue([
    { id: "p-tom", full_name: "Tom" },
    { id: "p-liji", full_name: "Liji" },
  ])
  api.listRouteDeliveryPersons.mockResolvedValue([
    {
      route_list: "Liji",
      route_count: 1,
      delivery_person_id: "p-liji",
      delivery_person_name: "Liji",
    },
  ])
  const dayName = WEEKDAY_NAMES[weekdayIndex(DAY)]
  masters.loadRowsIfPresent.mockImplementation(async (table: string) => {
    if (table === "sales_routes") {
      return [
        {
          id: "route-1",
          code: "ernakulam",
          name: "Ernakulam",
          weekday: dayName,
          sort_order: 1,
          is_active: true,
          route_list: "Liji",
        },
      ]
    }
    if (table === "shop_sales_route_memberships") {
      return [{ shop_id: "shop-2", route_id: "route-1", visit_sequence: 1 }]
    }
    return []
  })
  masters.loadRows.mockImplementation(async (table: string) => {
    if (table === "shops") {
      return [{ id: "shop-2", name: "A M Store", is_active: true }]
    }
    return []
  })
  api.getDeliveryScheduleSuggestion.mockResolvedValue({
    earliest_date: DAY,
    routes: [
      {
        route_id: "route-1",
        route_name: "Ernakulam",
        route_list: "Liji",
        weekday: dayName,
        next_date: DAY,
        delivery_person_id: "p-liji",
        delivery_person_name: "Liji",
      },
    ],
    suggested: {
      route_id: "route-1",
      route_name: "Ernakulam",
      route_list: "Liji",
      weekday: dayName,
      next_date: DAY,
      delivery_person_id: "p-liji",
      delivery_person_name: "Liji",
    },
    reason: null,
  })
})

describe("Office Manager delivery plan", () => {
  it("shows the Plan tab with week strip and attention banner when notes wait", async () => {
    renderAt("/delivery-plan")
    expect(await screen.findByRole("tab", { name: "Plan" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Orders pool" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Godown notes" })).toBeInTheDocument()
    expect(screen.getByRole("listbox", { name: "Delivery week" })).toBeInTheDocument()
    expect(await screen.findByText(/note needs a route decision/i)).toBeInTheDocument()
  })

  it("lists the scheduled route when the matching delivery day is selected", async () => {
    renderAt("/delivery-plan")
    const dateInput = await screen.findByLabelText("Delivery date")
    fireEvent.change(dateInput, { target: { value: DAY } })
    expect(await screen.findByText("Ernakulam")).toBeInTheDocument()
  })

  it("lets the Office Manager choose the delivery person of each route list", async () => {
    api.listRouteDeliveryPersons.mockResolvedValue([
      { route_list: "Liji", route_count: 3, delivery_person_id: null, delivery_person_name: null },
    ])
    api.setRouteListDeliveryPerson.mockResolvedValue([])
    renderAt("/delivery-plan")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("tab", { name: "Route delivery people" }))
    await user.selectOptions(await screen.findByLabelText("Delivery person for Liji"), "p-liji")
    await waitFor(() => expect(api.setRouteListDeliveryPerson).toHaveBeenCalledWith("Liji", "p-liji"))
  })
})

describe("Store Keeper run sheets", () => {
  beforeEach(() => {
    access.permissions = ["delivery_runs.receive", "picking.allocate"]
  })

  it("shows only godown notes, with no planning tabs", async () => {
    api.listDeliveryRuns.mockResolvedValue([
      {
        id: "run-1",
        run_number: "DR-1",
        branch_id: "g1",
        delivery_date: DAY,
        delivery_person_id: "p-liji",
        status: "sent",
        version: 3,
        created_at: "2026-12-04T05:00:00+00:00",
        sent_at: "2026-12-05T05:00:00+00:00",
        acknowledged_at: null,
        cancelled_at: null,
        delivery_person_name: "Liji",
        godown_name: "Main",
        note_count: 4,
        total_cases: 40,
        blocked_count: 0,
      },
    ])
    renderAt("/delivery-plan")
    expect(await screen.findByRole("heading", { name: "Godown notes" })).toBeInTheDocument()
    expect(await screen.findByText("DR-1")).toBeInTheDocument()
    const card = screen.getByRole("link", { name: /DR-1/ })
    expect(card).toHaveTextContent("To be acknowledged")
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()
    expect(api.listDeliverySchedule).not.toHaveBeenCalled()
  })

  it("lets the Store Keeper accept a sent run sheet", async () => {
    api.getDeliveryRun.mockResolvedValue(runDetail({ status: "sent", version: 3 }))
    api.acknowledgeDeliveryRun.mockResolvedValue(runDetail({ status: "acknowledged", version: 4 }))
    access.permissions = ["delivery_runs.receive", "picking.allocate"]
    renderAt("/delivery-plan/runs/run-1")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Accept order" }))
    await user.click(screen.getByRole("button", { name: "Confirm accept" }))
    await waitFor(() =>
      expect(api.acknowledgeDeliveryRun).toHaveBeenCalledWith({
        runId: "run-1",
        expectedVersion: 3,
        idempotencyKey: "dr-action-test-key-0001",
      }),
    )
  })

  it("shows godown products for the driver and skips packing", async () => {
    api.getDeliveryRun.mockResolvedValue(
      runDetail(
        { status: "acknowledged", version: 4 },
        {
          allocation_status: "allocated",
          picking: { id: "pick-1", request_number: "PK-1", status: "ready_for_dispatch" },
        },
      ),
    )
    access.permissions = ["delivery_runs.receive", "picking.allocate", "dispatch.confirm"]
    renderAt("/delivery-plan/runs/run-1")
    expect(await screen.findByRole("heading", { name: "Godown products for the driver" })).toBeInTheDocument()
    expect(screen.getAllByText("Soap").length).toBeGreaterThan(0)
    expect(screen.queryByRole("link", { name: /Start packing/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Pack each stop before dispatch/)).not.toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: "Open dispatch" })[0]).toHaveAttribute(
      "href",
      "/dispatch",
    )
  })
})

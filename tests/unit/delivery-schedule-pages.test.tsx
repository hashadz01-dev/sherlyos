/**
 * Screens for the Office Manager delivery plan and the Godown Manager's run sheets.
 * The RPC layer is mocked; these tests check what each role sees and which calls it makes.
 */
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryRouter, RouterProvider } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DeliveryRunDetailPage } from "@/features/delivery-schedule/DeliveryRunDetailPage"
import { DeliverySchedulePage } from "@/features/delivery-schedule/DeliverySchedulePage"
import { addDays, businessToday, isSunday } from "@/lib/delivery-schedule/rules"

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

vi.mock("@/lib/delivery-schedule/api", () => ({
  deliveryScheduleKeys: {
    schedule: ["delivery-schedule"],
    runs: (from: string, to: string, status: string) => ["delivery-runs", from, to, status],
    runsAll: ["delivery-runs"],
    run: (id: string) => ["delivery-run", id],
    suggestion: (id: string) => ["delivery-schedule-suggestion", id],
    routePeople: ["route-delivery-persons"],
    persons: ["delivery-persons"],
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
  access.permissions = ["delivery_notes.schedule", "delivery_runs.manage"]
  api.listDeliverySchedule.mockResolvedValue([waitingRow, scheduledRow])
  api.listDeliveryRuns.mockResolvedValue([])
  api.listDeliveryPersons.mockResolvedValue([
    { id: "p-tom", full_name: "Tom" },
    { id: "p-liji", full_name: "Liji" },
  ])
  api.listRouteDeliveryPersons.mockResolvedValue([])
  api.getDeliveryScheduleSuggestion.mockResolvedValue({
    earliest_date: DAY,
    routes: [
      {
        route_id: "route-1",
        route_name: "Ernakulam",
        route_list: "Liji",
        weekday: "Tuesday",
        next_date: DAY,
        delivery_person_id: "p-liji",
        delivery_person_name: "Liji",
      },
    ],
    suggested: {
      route_id: "route-1",
      route_name: "Ernakulam",
      route_list: "Liji",
      weekday: "Tuesday",
      next_date: DAY,
      delivery_person_id: "p-liji",
      delivery_person_name: "Liji",
    },
    reason: null,
  })
})

describe("Office Manager delivery plan", () => {
  it("lists notes waiting for a date apart from scheduled ones", async () => {
    renderAt("/delivery-plan")
    expect(await screen.findByText("Needs a route decision")).toBeInTheDocument()
    expect(screen.getByText("DN-1")).toBeInTheDocument()
    expect(screen.getByText("DN-2")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Set delivery date" })).toBeInTheDocument()
    // DN-2 is already scheduled; its person bucket should show under Route-day buckets.
    expect(screen.getByText("Route-day buckets")).toBeInTheDocument()
    expect(screen.getByText("Liji")).toBeInTheDocument()
  })

  it("pre-fills the delivery date and person from the shop's route and saves them", async () => {
    api.scheduleDeliveryNote.mockResolvedValue({})
    renderAt("/delivery-plan")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Set delivery date" }))

    // Date and person come from the route suggestion, with no typing.
    await waitFor(() => expect(screen.getByLabelText("Delivery date")).toHaveValue(DAY))
    await waitFor(() => expect(screen.getByLabelText("Delivery person")).toHaveValue("p-liji"))
    expect(screen.getByText(/Filled in from route list Liji/)).toBeInTheDocument()

    // The Office Manager can change the person from the dropdown.
    await user.selectOptions(screen.getByLabelText("Delivery person"), "p-tom")
    expect(screen.getByText(/Different from the route's usual person \(Liji\)/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Schedule delivery" }))
    await waitFor(() =>
      expect(api.scheduleDeliveryNote).toHaveBeenCalledWith({
        noteId: "dn-1",
        expectedVersion: 4,
        deliveryOn: DAY,
        deliveryPerson: "p-tom",
        deliveryRoute: "route-1",
        idempotencyKey: "dn-schedule-test-key-0001",
      }),
    )
  })

  it("blocks scheduling when no delivery person is chosen", async () => {
    api.getDeliveryScheduleSuggestion.mockResolvedValue({
      earliest_date: DAY,
      routes: [],
      suggested: null,
      reason: "This shop is not on any route. Choose a date.",
    })
    renderAt("/delivery-plan")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Set delivery date" }))
    expect(await screen.findByText(/not on any route/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Schedule delivery" })).toBeDisabled()
  })

  it("builds the run sheets for a delivery day", async () => {
    api.buildDeliveryRuns.mockResolvedValue({ run_ids: ["run-1"], added: 1 })
    renderAt("/delivery-plan")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: /Add 1 to run sheets/ }))
    await waitFor(() => expect(api.buildDeliveryRuns).toHaveBeenCalledWith(DAY))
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

describe("Godown Manager run sheets", () => {
  beforeEach(() => {
    access.permissions = ["delivery_runs.receive", "picking.allocate"]
  })

  it("shows only run sheets, with no planning tabs", async () => {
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
    expect(await screen.findByRole("heading", { name: "Run sheets" })).toBeInTheDocument()
    expect(await screen.findByText("DR-1")).toBeInTheDocument()
    // The status filter lists the same words, so look for the badge on the card itself.
    const card = screen.getByRole("link", { name: /DR-1/ })
    expect(card).toHaveTextContent("With Godown Manager")
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()
    expect(api.listDeliverySchedule).not.toHaveBeenCalled()
  })

  it("accepts a sent run sheet", async () => {
    api.getDeliveryRun.mockResolvedValue(runDetail({ status: "sent", version: 3 }))
    api.acknowledgeDeliveryRun.mockResolvedValue(runDetail({ status: "acknowledged", version: 4 }))
    renderAt("/delivery-plan/runs/run-1")
    const user = userEvent.setup()
    expect(await screen.findByText("Products to prepare")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Accept and hold stock" }))
    await user.click(await screen.findByRole("button", { name: "Confirm accept" }))
    await waitFor(() =>
      expect(api.acknowledgeDeliveryRun).toHaveBeenCalledWith({
        runId: "run-1",
        expectedVersion: 3,
        idempotencyKey: "dr-action-test-key-0001",
      }),
    )
  })

  it("does not offer send or cancel to the Godown Manager", async () => {
    api.getDeliveryRun.mockResolvedValue(runDetail({ status: "draft" }))
    renderAt("/delivery-plan/runs/run-1")
    expect(await screen.findByText("Products to prepare")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Send to Godown Manager" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel run sheet" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Accept and hold stock" })).not.toBeInTheDocument()
  })

  it("flags an order that could not be allocated and links to the allocation page", async () => {
    api.getDeliveryRun.mockResolvedValue(
      runDetail(
        { status: "acknowledged", acknowledged_at: "2026-12-05T06:00:00+00:00" },
        { allocation_status: "blocked", allocation_message: "Not enough stock for Soap" },
      ),
    )
    renderAt("/delivery-plan/runs/run-1")
    expect(await screen.findByText("Not enough stock for Soap")).toBeInTheDocument()
    expect(screen.getByText("Needs attention")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Allocate stock" })).toHaveAttribute(
      "href",
      "/picking/allocate/ord-2",
    )
  })
})

describe("Office Manager run sheet actions", () => {
  it("sends a draft run sheet", async () => {
    api.getDeliveryRun.mockResolvedValue(runDetail({ status: "draft", version: 2 }))
    api.sendDeliveryRun.mockResolvedValue(runDetail({ status: "sent", version: 3 }))
    renderAt("/delivery-plan/runs/run-1")
    const user = userEvent.setup()
    await user.click(await screen.findByRole("button", { name: "Send to Godown Manager" }))
    await user.click(await screen.findByRole("button", { name: "Confirm send" }))
    await waitFor(() =>
      expect(api.sendDeliveryRun).toHaveBeenCalledWith({
        runId: "run-1",
        expectedVersion: 2,
        idempotencyKey: "dr-action-test-key-0001",
      }),
    )
  })
})

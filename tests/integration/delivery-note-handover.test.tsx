import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryRouter, RouterProvider } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DeliveriesPage } from "@/features/delivery-notes/DeliveriesPage"
import { NewDeliveryNotePage } from "@/features/delivery-notes/NewDeliveryNotePage"

const access = vi.hoisted(() => ({
  roles: ["office_manager"] as string[],
  permissions: ["delivery_notes.issue", "office_manager.godowns.all"] as string[],
}))

const dnApi = vi.hoisted(() => ({
  listDeliveryNotes: vi.fn(),
  listVerifiedOrdersWithoutDn: vi.fn(),
  createDeliveryNote: vi.fn(),
}))

const ordersApi = vi.hoisted(() => ({
  getOrder: vi.fn(),
  loadOrderShops: vi.fn(),
  loadOrderBranches: vi.fn(),
  loadOrderProducts: vi.fn(),
  loadOrderLineRows: vi.fn(),
}))

const godownScope = vi.hoisted(() => ({
  loadOwnAssignedBranchIds: vi.fn(),
}))

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: access.roles,
    permissions: access.permissions,
    can: (permission: string) => access.permissions.includes(permission),
  }),
}))

vi.mock("@/lib/delivery-notes/api", () => ({
  listDeliveryNotes: (...args: unknown[]) => dnApi.listDeliveryNotes(...args),
  listVerifiedOrdersWithoutDn: () => dnApi.listVerifiedOrdersWithoutDn(),
  createDeliveryNote: (...args: unknown[]) => dnApi.createDeliveryNote(...args),
  checkPlanOrderAvailability: () =>
    Promise.resolve({
      order_id: "ord-1",
      order_number: "SO-1",
      can_pack: true,
      blocker_message: null,
      picking_operational: true,
      lines: [],
    }),
  checkPlanOrdersAvailability: () =>
    Promise.resolve([
      {
        order_id: "ord-1",
        order_number: "SO-1",
        can_pack: true,
        blocker_message: null,
        picking_operational: true,
        lines: [],
      },
    ]),
  // The one-click create button builds its idempotency key while rendering.
  deliveryNoteIdempotencyKey: (prefix: string) => `${prefix}-test-key`,
}))

vi.mock("@/lib/orders/api", () => ({
  getOrder: (...args: unknown[]) => ordersApi.getOrder(...args),
  loadOrderShops: () => ordersApi.loadOrderShops(),
  loadOrderBranches: () => ordersApi.loadOrderBranches(),
  loadOrderProducts: () => ordersApi.loadOrderProducts(),
  loadOrderLineRows: (...args: unknown[]) => ordersApi.loadOrderLineRows(...args),
}))

vi.mock("@/lib/access/godown-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/access/godown-scope")>()
  return {
    ...actual,
    loadOwnAssignedBranchIds: () => godownScope.loadOwnAssignedBranchIds(),
  }
})

const verifiedOrder = {
  id: "ord-1",
  order_number: "SO-20261030-000025",
  shop_id: "shop-1",
  branch_id: "g1",
  source: "salesperson",
  status: "verified",
  version: 3,
  verified_at: "2026-11-02T06:48:26+00:00",
  created_at: "2026-10-30T13:11:49+00:00",
  created_by: "user-1",
}


// A verified order can still have no fulfilment godown, so branch_id may be null.
type VerifiedOrder = Omit<typeof verifiedOrder, "branch_id"> & { branch_id: string | null }

function orderDetail(order: VerifiedOrder, openNote: null | { id: string; delivery_note_number: string; status: string } = null) {
  return {
    order,
    lines: [
      {
        id: "line-1",
        order_id: order.id,
        product_id: "prod-1",
        requested_cases: 2,
        created_at: order.created_at,
      },
    ],
    events: [],
    open_delivery_note: openNote
      ? {
          id: openNote.id,
          delivery_note_number: openNote.delivery_note_number,
          status: openNote.status,
          version: 1,
          acknowledged_at: null,
          acknowledged_by: null,
        }
      : null,
    open_picking_request: null,
    open_shipment: null,
    linked_backorder: null,
    picking_cutover: null,
  }
}

function catalogs() {
  ordersApi.loadOrderShops.mockResolvedValue([{ id: "shop-1", name: "Haritha Thevara", is_active: true }])
  ordersApi.loadOrderBranches.mockResolvedValue([
    { id: "g1", code: "G1", name: "Godown-1", is_active: true },
  ])
  ordersApi.loadOrderProducts.mockResolvedValue([
    { id: "prod-1", sku: "GOODLIFE-MILK-500ML", name: "Goodlife Milk 500ml", is_active: true },
  ])
  ordersApi.loadOrderLineRows.mockResolvedValue([{ order_id: "ord-1", requested_cases: 2 }])
}

function renderPath(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/deliveries", element: <DeliveriesPage /> },
      { path: "/deliveries/new", element: <NewDeliveryNotePage /> },
      { path: "/deliveries/:noteId", element: <p>Delivery note detail</p> },
    ],
    { initialEntries: [path] },
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

beforeEach(() => {
  access.roles = ["office_manager"]
  access.permissions = ["delivery_notes.issue", "office_manager.godowns.all"]
  catalogs()
  dnApi.listDeliveryNotes.mockResolvedValue([])
  dnApi.listVerifiedOrdersWithoutDn.mockResolvedValue([])
  dnApi.createDeliveryNote.mockReset()
  ordersApi.getOrder.mockReset()
  godownScope.loadOwnAssignedBranchIds.mockResolvedValue(["g1"])
})

describe("DN waiting queue states", () => {
  it("shows a verified order with shop, godown, cases, and create action", async () => {
    dnApi.listVerifiedOrdersWithoutDn.mockResolvedValue([verifiedOrder])
    renderPath("/deliveries")

    expect(
      await screen.findByRole("heading", { name: "Verified orders awaiting delivery note" }),
    ).toBeInTheDocument()
    expect(await screen.findByText("SO-20261030-000025")).toBeInTheDocument()
    expect(screen.getAllByText(/Haritha Thevara/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Godown 1/).length).toBeGreaterThan(0)
    expect(await screen.findByText("2")).toBeInTheDocument()
    // One-click action: a button, not a link to an intermediate confirm page.
    expect(screen.getByRole("button", { name: "Create Delivery Note" })).toBeEnabled()
    expect(screen.queryByRole("link", { name: "Create Delivery Note" })).not.toBeInTheDocument()
  })

  it("creates the note in one click and opens it without an intermediate page", async () => {
    const user = userEvent.setup()
    dnApi.listVerifiedOrdersWithoutDn.mockResolvedValue([verifiedOrder])
    dnApi.createDeliveryNote.mockResolvedValue({ delivery_note: { id: "note-1" } })
    const router = renderPath("/deliveries")

    await user.click(await screen.findByRole("button", { name: "Create Delivery Note" }))

    // Created once for this order, using the stable idempotency key.
    expect(dnApi.createDeliveryNote).toHaveBeenCalledTimes(1)
    expect(dnApi.createDeliveryNote).toHaveBeenCalledWith("ord-1", "dn-create-test-key")
    expect(await screen.findByText("Delivery note detail")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/deliveries/note-1")
  })

  it("shows the server message and stays put when creation is refused", async () => {
    const user = userEvent.setup()
    dnApi.listVerifiedOrdersWithoutDn.mockResolvedValue([verifiedOrder])
    dnApi.createDeliveryNote.mockRejectedValue(new Error("order already has an active delivery note"))
    const router = renderPath("/deliveries")

    await user.click(await screen.findByRole("button", { name: "Create Delivery Note" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("already has an active delivery note")
    expect(router.state.location.pathname).toBe("/deliveries")
  })

  it("treats an empty queue as empty when Office Manager has company-wide godown access", async () => {
    godownScope.loadOwnAssignedBranchIds.mockResolvedValue([])
    renderPath("/deliveries")

    expect(await screen.findByText("No verified orders waiting")).toBeInTheDocument()
    expect(screen.queryByText("No godown assignment")).not.toBeInTheDocument()
  })

  it("still explains a missing assignment when company-wide godown access is absent", async () => {
    access.roles = ["salesperson"]
    access.permissions = ["delivery_notes.issue"]
    godownScope.loadOwnAssignedBranchIds.mockResolvedValue([])
    renderPath("/deliveries")

    expect(await screen.findByText("No godown assignment")).toBeInTheDocument()
    expect(screen.queryByText("No verified orders waiting")).not.toBeInTheDocument()
  })

  it("shows a genuine empty waitlist only after a godown assignment is loaded", async () => {
    renderPath("/deliveries")
    expect(await screen.findByText("No verified orders waiting")).toBeInTheDocument()
  })

  it("shows a queue error instead of an empty waitlist", async () => {
    dnApi.listVerifiedOrdersWithoutDn.mockRejectedValue(new Error("not authorized"))
    renderPath("/deliveries")
    expect(await screen.findByRole("alert")).toHaveTextContent("not authorized")
    expect(screen.queryByText("No verified orders waiting")).not.toBeInTheDocument()
  })
})

describe("New delivery note confirmation", () => {
  it("shows the deep-linked order with no picker dropdown", async () => {
    ordersApi.getOrder.mockResolvedValue(orderDetail(verifiedOrder))
    renderPath("/deliveries/new?orderId=ord-1")

    expect(await screen.findByText("2 cases")).toBeInTheDocument()
    expect(screen.queryByLabelText("Verified order")).not.toBeInTheDocument()
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
    expect(screen.getAllByText("SO-20261030-000025").length).toBeGreaterThan(0)
    expect(screen.getByText(/GOODLIFE-MILK-500ML/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create delivery note" })).toBeEnabled()
  })

  it("creates for a deep-linked order when fulfilment godown is still unset", async () => {
    const deferred = { ...verifiedOrder, branch_id: null as string | null }
    ordersApi.getOrder.mockResolvedValue(orderDetail(deferred))
    dnApi.createDeliveryNote.mockResolvedValue({
      delivery_note: { id: "dn-new" },
    })
    renderPath("/deliveries/new?orderId=ord-1")

    expect(await screen.findByText("2 cases")).toBeInTheDocument()
    expect(screen.queryByLabelText("Verified order")).not.toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Create delivery note" }))
    expect(dnApi.createDeliveryNote).toHaveBeenCalledWith("ord-1", expect.any(String))
  })

  it("asks the user to pick an order when orderId is missing", async () => {
    renderPath("/deliveries/new")
    expect(await screen.findByText("Choose a verified order first")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create delivery note" })).not.toBeInTheDocument()
  })

  it("fails safely for an invalid order id and does not enable create", async () => {
    ordersApi.getOrder.mockRejectedValue(new Error("This order is not available."))
    renderPath("/deliveries/new?orderId=missing-id")
    expect(await screen.findByRole("alert")).toHaveTextContent("This order is not available.")
    expect(screen.getByRole("button", { name: "Create delivery note" })).toBeDisabled()
  })

  it("shows the existing note and blocks a second create", async () => {
    ordersApi.getOrder.mockResolvedValue(
      orderDetail(verifiedOrder, { id: "dn-1", delivery_note_number: "DN-1", status: "draft" }),
    )
    renderPath("/deliveries/new?orderId=ord-1")
    expect(await screen.findByRole("link", { name: "Open delivery note" })).toHaveAttribute("href", "/deliveries/dn-1")
    expect(screen.getByText(/already has an active delivery note \(DN-1\)/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create delivery note" })).toBeDisabled()
  })

  it("shows sent and acknowledged delivery notes in the godown inbox", async () => {
    access.roles = ["store_keeper"]
    // The Store Keeper no longer acknowledges notes one by one; he receives run sheets.
    access.permissions = ["delivery_runs.receive", "store_keeper.godowns.all"]
    dnApi.listDeliveryNotes.mockResolvedValue([
      {
        id: "dn-16",
        delivery_note_number: "DN-20261105-000016",
        order_id: "ord-1",
        shop_id: "shop-1",
        branch_id: "g1",
        status: "sent",
        version: 3,
        idempotency_key: "key-1",
        created_by: "user-1",
        generated_at: "2026-11-05T10:30:00+00:00",
        generated_by: "user-1",
        sent_at: "2026-11-05T10:35:33+00:00",
        sent_by: "user-1",
        acknowledged_at: null,
        acknowledged_by: null,
        voided_at: null,
        voided_by: null,
        void_reason: null,
        created_at: "2026-11-05T10:20:00+00:00",
        updated_at: "2026-11-05T10:35:33+00:00",
        order_number: "SO-20261105-000028",
        shop_name: "Haritha Thevara",
        total_cases: 1,
      },
      {
        id: "dn-20",
        delivery_note_number: "DN-20261111-000020",
        order_id: "ord-2",
        shop_id: "shop-1",
        branch_id: "g1",
        status: "acknowledged",
        version: 1,
        idempotency_key: "key-2",
        created_by: "user-1",
        generated_at: "2026-11-11T10:30:00+00:00",
        generated_by: "user-1",
        sent_at: "2026-11-11T10:35:33+00:00",
        sent_by: "user-1",
        acknowledged_at: "2026-11-11T11:00:00+00:00",
        acknowledged_by: "user-gm",
        voided_at: null,
        voided_by: null,
        void_reason: null,
        created_at: "2026-11-11T10:20:00+00:00",
        updated_at: "2026-11-11T11:00:00+00:00",
        order_number: "SO-20261111-000034",
        shop_name: "A M STORE",
        total_cases: 5,
      },
    ])
    renderPath("/deliveries")

    expect(await screen.findByText("Inbox & history")).toBeInTheDocument()
    expect(screen.getByText("DN-20261105-000016")).toBeInTheDocument()
    expect(screen.getByText("DN-20261111-000020")).toBeInTheDocument()
    expect(screen.getByText("sent")).toBeInTheDocument()
    expect(screen.getByText("acknowledged")).toBeInTheDocument()
    expect(screen.getByText(/Accepted by Store Keeper 2026-11-11 11:00:00/)).toBeInTheDocument()
    expect(dnApi.listDeliveryNotes).toHaveBeenCalledWith(
      expect.objectContaining({ status: "all" }),
    )
  })

  it("offers create when Office Manager has company-wide godown access without an assignment", async () => {
    godownScope.loadOwnAssignedBranchIds.mockResolvedValue([])
    ordersApi.getOrder.mockResolvedValue(orderDetail(verifiedOrder))
    renderPath("/deliveries/new?orderId=ord-1")
    expect(await screen.findByText("2 cases")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create delivery note" })).toBeEnabled()
  })
})


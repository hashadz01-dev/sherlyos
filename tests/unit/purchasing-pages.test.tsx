import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { PurchasingOverviewPage } from "@/features/purchasing/PurchasingOverviewPage"
import { TicketDetailPage } from "@/features/purchasing/TicketDetailPage"
import { EditTicketPage, NewTicketPage } from "@/features/purchasing/TicketEditorPage"
import { TicketsPage } from "@/features/purchasing/TicketsPage"

const getTicketFormContext = vi.fn()
const listTickets = vi.fn()
const getTicket = vi.fn()
const saveTicket = vi.fn()
const submitTicket = vi.fn()
const cancelTicket = vi.fn()

// Keep the real payload and filter builders. Only the network calls are replaced.
vi.mock("@/lib/purchasing/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/purchasing/api")>("@/lib/purchasing/api")
  return {
    ...actual,
    getTicketFormContext: (...args: unknown[]) => getTicketFormContext(...args),
    listTickets: (...args: unknown[]) => listTickets(...args),
    getTicket: (...args: unknown[]) => getTicket(...args),
    saveTicket: (...args: unknown[]) => saveTicket(...args),
    submitTicket: (...args: unknown[]) => submitTicket(...args),
    cancelTicket: (...args: unknown[]) => cancelTicket(...args),
    addTicketComment: vi.fn(),
    saveCategory: vi.fn(),
    uploadTicketAttachment: vi.fn(),
    getAttachmentUrl: vi.fn(),
  }
})

let granted = new Set<string>()
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({ loading: false, can: (permission: string) => granted.has(permission) }),
}))

vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => undefined }))

const context = {
  categories: [
    { id: "cat-1", code: "godown_equipment", name: "Godown equipment", is_active: true },
    { id: "cat-2", code: "old", name: "Old category", is_active: false },
  ],
  godowns: [{ id: "g1", code: "G1", name: "Main godown" }],
  can_create: true,
  can_office: false,
  can_manage_categories: false,
  role_code: "store_keeper",
}

function ticketRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "t1",
    ticket_no: "PCT-000001",
    title: "Replace trolley wheels",
    status: "submitted",
    priority: "high",
    category_id: "cat-1",
    category_name: "Godown equipment",
    subcategory: null,
    scope_kind: "godown",
    branch_id: "g1",
    branch_name: "Main godown",
    branch_code: "G1",
    requester_id: "u1",
    requester_name: "Asha Manager",
    requester_role_code: "store_keeper",
    assignee_id: null,
    assignee_name: null,
    is_financial: true,
    estimated_amount: "4500.30",
    approved_amount: null,
    required_by: null,
    submitted_at: "2026-12-02T10:00:00Z",
    created_at: "2026-12-02T09:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    version: 2,
    attachment_count: 0,
    comment_count: 0,
    ...overrides,
  }
}

function detail(overrides: { capabilities?: Record<string, boolean>; ticket?: Record<string, unknown> } = {}) {
  const { attachment_count: _a, comment_count: _c, ...header } = ticketRow({
    status: "draft",
    version: 1,
    submitted_at: null,
    ...overrides.ticket,
  })
  return {
    ticket: { ...header, description: "Four wheels worn", justification: "Unsafe to use", suggested_payee: null, kind: "purchase" },
    items: [
      {
        id: "i1",
        line_no: 1,
        description: "Wheel",
        quantity: "3.000",
        unit: "pcs",
        estimated_unit_cost: "1500.10",
        estimated_total: "4500.30",
      },
    ],
    comments: [],
    attachments: [],
    events: [
      { id: "e1", action: "created", previous_status: null, next_status: "draft", reason: null, version: 1, actor_id: "u1", actor_name: "Asha Manager", created_at: "2026-12-02T09:00:00Z" },
    ],
    capabilities: {
      can_edit: true,
      can_submit: true,
      can_cancel: true,
      can_comment: true,
      can_attach: true,
      ...overrides.capabilities,
    },
  }
}

function renderApp(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/purchasing" element={<PurchasingOverviewPage />} />
          <Route path="/purchasing/tickets" element={<TicketsPage />} />
          <Route path="/purchasing/tickets/new" element={<NewTicketPage />} />
          <Route path="/purchasing/tickets/:ticketId/edit" element={<EditTicketPage />} />
          <Route path="/purchasing/tickets/:ticketId" element={<TicketDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  for (const mock of [getTicketFormContext, listTickets, getTicket, saveTicket, submitTicket, cancelTicket]) {
    mock.mockReset()
  }
  granted = new Set(["purchasing.access", "purchasing.ticket.create"])
  getTicketFormContext.mockResolvedValue(context)
})

/** Fills the fields a ticket needs before it can be submitted. */
async function fillTicket(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Title"), "Replace trolley wheels")
  await user.selectOptions(screen.getByLabelText("Category"), "cat-1")
  await user.type(screen.getByLabelText("Notes"), "Four wheels are worn. Unsafe to use.")
  await user.type(screen.getByLabelText("Estimated expenditure"), "4500.00")
}

describe("Tickets list", () => {
  it("lists tickets with exact formatted amounts and the creator action", async () => {
    listTickets.mockResolvedValue({ items: [ticketRow()], total: 1, page: 1, page_size: 25 })
    renderApp("/purchasing/tickets")
    expect(await screen.findByRole("link", { name: "PCT-000001" })).toBeInTheDocument()
    expect(screen.getByText("₹4,500.30")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "New ticket" })).toBeInTheDocument()
    // Admin-only control stays hidden for a requester.
    expect(screen.queryByRole("button", { name: "Categories" })).not.toBeInTheDocument()
  })

  it("shows an honest empty state, not sample tickets", async () => {
    listTickets.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 25 })
    renderApp("/purchasing/tickets")
    expect(await screen.findByText("No tickets")).toBeInTheDocument()
  })

  it("offers Categories to Admin and no New ticket button without the grant", async () => {
    getTicketFormContext.mockResolvedValue({ ...context, can_create: false, can_manage_categories: true })
    listTickets.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 25 })
    renderApp("/purchasing/tickets")
    expect(await screen.findByRole("button", { name: "Categories" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "New ticket" })).not.toBeInTheDocument()
  })

  it("asks the server for My tickets and for the board in one large page", async () => {
    listTickets.mockResolvedValue({ items: [ticketRow()], total: 1, page: 1, page_size: 25 })
    const user = userEvent.setup()
    renderApp("/purchasing/tickets")
    await screen.findByRole("link", { name: "PCT-000001" })
    await user.click(screen.getByRole("button", { name: "My tickets" }))
    await waitFor(() => expect(listTickets).toHaveBeenLastCalledWith(expect.objectContaining({ view: "mine" })))
    await user.click(screen.getByRole("button", { name: "Board" }))
    await waitFor(() => expect(listTickets).toHaveBeenLastCalledWith(expect.objectContaining({ pageSize: 200, page: 1 })))
    const column = await screen.findByRole("region", { name: "Awaiting Admin" })
    expect(within(column).getByText("Replace trolley wheels")).toBeInTheDocument()
  })
})

describe("New ticket", () => {
  it("blocks an incomplete form without calling the server", async () => {
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/new")
    await screen.findByLabelText("Title")
    await user.click(screen.getByRole("button", { name: "Save draft" }))
    expect(await screen.findByText("Enter a title of at least 3 characters.")).toBeInTheDocument()
    expect(saveTicket).not.toHaveBeenCalled()
  })

  it("saves with one idempotency key, then submits at the saved version", async () => {
    saveTicket.mockResolvedValue({ id: "t9", ticket_no: "PCT-000009", status: "draft", version: 1 })
    submitTicket.mockResolvedValue({ id: "t9", ticket_no: "PCT-000009", status: "submitted", version: 2 })
    getTicket.mockResolvedValue(detail({ ticket: { id: "t9", status: "submitted" }, capabilities: { can_edit: false, can_submit: false, can_cancel: false } }))
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/new")
    await fillTicket(user)
    await user.click(screen.getByRole("button", { name: "Save and submit for review" }))
    await waitFor(() => expect(submitTicket).toHaveBeenCalledWith("t9", 1))
    const call = saveTicket.mock.calls[0][0]
    expect(call.ticketId).toBeNull()
    expect(call.idempotencyKey).toMatch(/^pc-ticket-/)
    expect(call.draft.estimatedAmount).toBe("4500.00")
    // The user lands on the ticket after a successful submit.
    expect(await screen.findByText(/PCT-000001 · Replace trolley wheels|Replace trolley wheels/)).toBeInTheDocument()
  })

  it("ignores a second click while the first save is still running", async () => {
    let finish: (value: unknown) => void = () => undefined
    saveTicket.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    getTicket.mockResolvedValue(detail())
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/new")
    await fillTicket(user)
    const button = screen.getByRole("button", { name: "Save draft" })
    await user.click(button)
    await user.click(button)
    expect(saveTicket).toHaveBeenCalledTimes(1)
    finish({ id: "t9", ticket_no: "PCT-000009", status: "draft", version: 1 })
  })

  it("keeps the saved draft when submit fails, and retries as an edit, not a second ticket", async () => {
    saveTicket
      .mockResolvedValueOnce({ id: "t9", ticket_no: "PCT-000009", status: "draft", version: 1 })
      .mockResolvedValueOnce({ id: "t9", ticket_no: "PCT-000009", status: "draft", version: 2 })
    submitTicket.mockRejectedValueOnce(new Error("add the justification before submitting"))
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/new")
    await fillTicket(user)
    await user.click(screen.getByRole("button", { name: "Save and submit for review" }))
    expect(await screen.findByText(/Your draft was saved, but it was not submitted/)).toBeInTheDocument()

    submitTicket.mockResolvedValueOnce({ id: "t9", ticket_no: "PCT-000009", status: "submitted", version: 3 })
    getTicket.mockResolvedValue(detail())
    await user.click(screen.getByRole("button", { name: "Save and submit for review" }))
    await waitFor(() => expect(saveTicket).toHaveBeenCalledTimes(2))
    const second = saveTicket.mock.calls[1][0]
    expect(second.ticketId).toBe("t9")
    expect(second.expectedVersion).toBe(1)
    expect(second.idempotencyKey).toBeNull()
  })

  it("tells a requester with no godown and no office scope why they cannot raise a ticket", async () => {
    getTicketFormContext.mockResolvedValue({ ...context, godowns: [], can_office: false })
    renderApp("/purchasing/tickets/new")
    expect(await screen.findByText(/not assigned to a godown/i)).toBeInTheDocument()
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument()
  })

  it("sends non-financial tickets with no money", async () => {
    saveTicket.mockResolvedValue({ id: "t9", ticket_no: "PCT-000009", status: "draft", version: 1 })
    getTicket.mockResolvedValue(detail())
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/new")
    await user.type(await screen.findByLabelText("Title"), "Fix the gate latch")
    await user.selectOptions(screen.getByLabelText("Category"), "cat-1")
    await user.click(screen.getByLabelText("This request involves spending money"))
    expect(screen.queryByLabelText("Estimated expenditure")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save draft" }))
    await waitFor(() => expect(saveTicket).toHaveBeenCalled())
    expect(saveTicket.mock.calls[0][0].draft.isFinancial).toBe(false)
  })
})

describe("Ticket detail", () => {
  it("shows exact item totals and that nothing is approved yet", async () => {
    getTicket.mockResolvedValue(detail())
    renderApp("/purchasing/tickets/t1")
    expect(await screen.findByText("Not approved yet")).toBeInTheDocument()
    expect(screen.getAllByText("₹4,500.30").length).toBeGreaterThan(0)
    expect(screen.getByText("3 pcs")).toBeInTheDocument()
    // Older tickets stored two fields; the page now shows them together as Notes.
    expect(screen.getByRole("heading", { name: "Notes" })).toBeInTheDocument()
    expect(screen.getByText(/Four wheels worn/)).toBeInTheDocument()
    expect(screen.getByText(/Unsafe to use/)).toBeInTheDocument()
    expect(screen.queryByText("What is needed")).not.toBeInTheDocument()
    expect(screen.queryByText("Why it is needed")).not.toBeInTheDocument()
  })

  it("offers only the actions the server allows", async () => {
    getTicket.mockResolvedValue(
      detail({ capabilities: { can_edit: false, can_submit: false, can_cancel: false, can_attach: false }, ticket: { status: "submitted" } }),
    )
    renderApp("/purchasing/tickets/t1")
    await screen.findByText("Not approved yet")
    expect(screen.queryByRole("button", { name: "Submit for review" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Edit draft" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cancel ticket" })).not.toBeInTheDocument()
    expect(screen.queryByLabelText("File")).not.toBeInTheDocument()
  })

  it("submits at the version the page loaded, and only once for a double click", async () => {
    getTicket.mockResolvedValue(detail())
    let finish: (value: unknown) => void = () => undefined
    submitTicket.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/t1")
    const button = await screen.findByRole("button", { name: "Submit for review" })
    await user.click(button)
    await user.click(button)
    expect(submitTicket).toHaveBeenCalledTimes(1)
    expect(submitTicket).toHaveBeenCalledWith("t1", 1)
    finish({ id: "t1", ticket_no: "PCT-000001", status: "submitted", version: 2 })
  })

  it("requires a reason before cancelling", async () => {
    getTicket.mockResolvedValue(detail())
    cancelTicket.mockResolvedValue({ id: "t1", ticket_no: "PCT-000001", status: "cancelled", version: 2 })
    const user = userEvent.setup()
    renderApp("/purchasing/tickets/t1")
    await user.click(await screen.findByRole("button", { name: "Cancel ticket" }))
    const dialog = await screen.findByRole("dialog")
    const confirm = within(dialog).getByRole("button", { name: "Cancel ticket" })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog).getByLabelText("Cancellation reason"), "Raised by mistake")
    expect(confirm).toBeEnabled()
    await user.click(confirm)
    await waitFor(() => expect(cancelTicket).toHaveBeenCalledWith("t1", 1, "Raised by mistake"))
  })

  it("offers Unhold, and not Approve, while the request is on hold", async () => {
    getTicket.mockResolvedValue(
      detail({
        ticket: { status: "on_hold" },
        capabilities: {
          can_edit: false,
          can_submit: false,
          can_cancel: false,
          can_attach: false,
          can_approve: false,
          can_reject: false,
          can_hold: false,
          can_unhold: true,
        },
      }),
    )
    renderApp("/purchasing/tickets/t1")
    expect(await screen.findByRole("button", { name: "Unhold" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Hold" })).not.toBeInTheDocument()
    expect(screen.getByText("Unhold this request before you approve or reject it.")).toBeInTheDocument()
  })

  it("redirects away from the edit screen when the draft can no longer be edited", async () => {
    getTicket.mockResolvedValue(detail({ capabilities: { can_edit: false }, ticket: { status: "submitted" } }))
    renderApp("/purchasing/tickets/t1/edit")
    expect(await screen.findByText("Not approved yet")).toBeInTheDocument()
  })
})

describe("Overview", () => {
  it("shows no totals on the overview", async () => {
    renderApp("/purchasing")
    expect(await screen.findByText("No spending figures yet")).toBeInTheDocument()
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "New ticket" })).toBeInTheDocument()
  })
})

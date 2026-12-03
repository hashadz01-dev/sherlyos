import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { EmailInboxPage } from "@/features/emails/EmailInboxPage"

const listGmailInbox = vi.fn()
const classifyGmailMessages = vi.fn()
const sendGmailMessage = vi.fn()
const getGmailThread = vi.fn()
const getGmailMessage = vi.fn()
const loadRows = vi.fn()

// Keep the real error class and types. Only the network calls are replaced.
vi.mock("@/lib/emails/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/emails/api")>("@/lib/emails/api")
  return {
    ...actual,
    listGmailInbox: (...args: unknown[]) => listGmailInbox(...args),
    classifyGmailMessages: (...args: unknown[]) => classifyGmailMessages(...args),
    getGmailMessage: (...args: unknown[]) => getGmailMessage(...args),
    getGmailThread: (...args: unknown[]) => getGmailThread(...args),
    sendGmailMessage: (...args: unknown[]) => sendGmailMessage(...args),
  }
})

vi.mock("@/lib/masters/api", () => ({
  loadRows: (...args: unknown[]) => loadRows(...args),
}))

let granted = new Set<string>()
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({ loading: false, can: (permission: string) => granted.has(permission) }),
}))

vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => undefined }))
vi.mock("@/lib/utilities/notify", () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

/** A list row as the Edge Function returns it. */
function mail(
  id: string,
  subject: string,
  isOrder: boolean | null,
  date = "2026-12-02T08:30:00Z",
) {
  return {
    id,
    threadId: id,
    from: "Shop <shop@example.com>",
    to: "jeffin@hashadz.com",
    subject,
    date,
    snippet: "snippet",
    unread: false,
    hasAttachments: false,
    orderCheck:
      isOrder === null ? null : { isOrder, products: [], shop: null, reason: "test" },
  }
}

const suppliers = [
  { id: "s1", name: "AVT", email: "orders@avt.in", is_active: true },
  { id: "s2", name: "Kera", email: null, is_active: true },
  { id: "s3", name: "Old Supplier", email: "old@x.com", is_active: false },
]

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <EmailInboxPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  granted = new Set(["suppliers.read"])
  listGmailInbox.mockResolvedValue({
    messages: [
      mail("m1", "Please send 10 cartons", true),
      mail("m2", "Newsletter", false),
      mail("m3", "Another order", true),
      // An order from before 1 Dec 2026 must never appear in the Order view.
      mail("m4", "Old order from November", true, "2026-11-20T08:30:00Z"),
    ],
    nextPageToken: null,
    resultSizeEstimate: 3,
  })
  classifyGmailMessages.mockResolvedValue({ checks: {} })
  loadRows.mockResolvedValue(suppliers)
  sendGmailMessage.mockResolvedValue({ sent: true, id: "x", threadId: "y" })
})

describe("Email inbox views", () => {
  it("offers Order, Restock, Send and All inbox as a filter box, Order selected first", async () => {
    renderPage()
    const group = screen.getByRole("group", { name: "Show" })
    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Order",
      "Restock",
      "Send",
      "All inbox",
    ])
    expect(within(group).getByRole("button", { name: "Order" })).toHaveAttribute("aria-pressed", "true")
    await screen.findByText("Please send 10 cartons")
  })

  it("reads the Sent label for Send and the Inbox label elsewhere", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText("Please send 10 cartons")
    expect(listGmailInbox).toHaveBeenLastCalledWith(expect.objectContaining({ label: "INBOX" }))

    await user.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() =>
      expect(listGmailInbox).toHaveBeenLastCalledWith(expect.objectContaining({ label: "SENT" })),
    )
  })

  it("shows every message in All inbox and only orders in Order", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText("Please send 10 cartons")

    // Order is the default view, so the Order filter is already applied.
    expect(screen.getByText("Please send 10 cartons")).toBeInTheDocument()
    expect(screen.getByText("Another order")).toBeInTheDocument()
    expect(screen.queryByText("Newsletter")).not.toBeInTheDocument()
    // Orders before 1 Dec 2026 are not shown, and nothing older is asked for.
    expect(screen.queryByText("Old order from November")).not.toBeInTheDocument()
    expect(listGmailInbox).toHaveBeenCalledWith(
      expect.objectContaining({ query: "after:2026/11/30", label: "INBOX" }),
    )

    await user.click(screen.getByRole("button", { name: "All inbox" }))
    expect(screen.getByText("Newsletter")).toBeInTheDocument()
    // All inbox still shows older mail.
    expect(screen.getByText("Old order from November")).toBeInTheDocument()
  })

  it("shows active suppliers as tiles in Restock and reads no mail there", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText("Please send 10 cartons")
    listGmailInbox.mockClear()

    await user.click(screen.getByRole("button", { name: "Restock" }))
    expect(await screen.findByRole("button", { name: /AVT/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Kera/ })).toBeInTheDocument()
    // Inactive suppliers are not offered.
    expect(screen.queryByText("Old Supplier")).not.toBeInTheDocument()
    expect(screen.getByText("No email on file")).toBeInTheDocument()
    expect(screen.queryByLabelText("Search mail")).not.toBeInTheDocument()
    expect(listGmailInbox).not.toHaveBeenCalled()
  })
})

describe("Send view", () => {
  it("lists sent mail in the inbox table layout, one row per conversation", async () => {
    const user = userEvent.setup()
    // Two company messages in one conversation, and one in another.
    const latest = { ...mail("s2", "Paid Promotion", null, "2026-12-02T09:00:00Z"), threadId: "t1", to: "parith@x.com", snippet: "Thanks for your reply" }
    const earlier = { ...mail("s1", "Paid Promotion", null, "2026-12-01T09:00:00Z"), threadId: "t1", to: "parith@x.com", snippet: "Hi, promotion" }
    const other = { ...mail("s3", "Monthly report", null, "2026-11-30T09:00:00Z"), threadId: "t2", to: "accounts@x.com", snippet: "Report attached" }
    listGmailInbox.mockImplementation(async ({ label }: { label?: string }) =>
      label === "SENT"
        ? { messages: [latest, earlier, other], nextPageToken: null, resultSizeEstimate: 3 }
        : { messages: [], nextPageToken: null, resultSizeEstimate: 0 },
    )

    renderPage()
    await user.click(screen.getByRole("button", { name: "Send" }))

    // Same table as All inbox, with the recipient where the sender was.
    const link = await screen.findByRole("link", { name: "Paid Promotion" })
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["To", "Subject", "Sent"])
    // Two sent messages in one conversation make one row, opening the newest message.
    expect(screen.getAllByRole("link", { name: "Paid Promotion" })).toHaveLength(1)
    expect(link).toHaveAttribute("href", "/emails/s2")
    expect(screen.getByRole("link", { name: "Monthly report" })).toBeInTheDocument()
    expect(screen.getByText("parith@x.com", { selector: "a" })).toBeInTheDocument()
    // No dropdown: nothing is fetched until a row is opened.
    expect(getGmailThread).not.toHaveBeenCalled()
  })
})
describe("Restock search", () => {
  it("shows a search box in Restock that narrows the tiles by name or email", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "Restock" }))
    await screen.findByRole("button", { name: /AVT/ })

    const search = screen.getByLabelText("Search suppliers")
    await user.type(search, "kera")
    expect(screen.getByRole("button", { name: /Kera/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /AVT/ })).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "orders@avt")
    expect(screen.getByRole("button", { name: /AVT/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Kera/ })).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "zzz")
    expect(screen.getByText("No supplier matches this search.")).toBeInTheDocument()
  })
})

describe("Compose", () => {
  it("asks inside the window before discarding a typed message", async () => {
    const user = userEvent.setup()
    // The browser's own popup must not be used.
    const confirm = vi.spyOn(window, "confirm")
    renderPage()
    await user.click(screen.getByRole("button", { name: "Compose" }))

    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Subject"), "Draft")
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))

    expect(within(dialog).getByText(/Discard this message\?/)).toBeInTheDocument()
    // Keep editing returns to the form with the text intact.
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }))
    expect(within(dialog).getByLabelText("Subject")).toHaveValue("Draft")

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await user.click(within(dialog).getByRole("button", { name: "Discard" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(confirm).not.toHaveBeenCalled()
  })

  it("closes an untouched message without asking", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "Compose" }))

    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("opens addressed to the supplier when its email is saved", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "Restock" }))
    await user.click(await screen.findByRole("button", { name: /AVT/ }))

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("Message to AVT")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("To")).toHaveValue("orders@avt.in")
  })

  it("leaves To empty when the supplier has no email", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "Restock" }))
    await user.click(await screen.findByRole("button", { name: /Kera/ }))

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByLabelText("To")).toHaveValue("")
  })

  it("sends the typed message with its attachment", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "Restock" }))
    await user.click(await screen.findByRole("button", { name: /AVT/ }))

    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Subject"), "Restock request")
    await user.type(within(dialog).getByLabelText("Message"), "Please send 20 cartons.")
    const file = new File(["hello"], "po.txt", { type: "text/plain" })
    await user.upload(dialog.querySelector('input[type="file"]') as HTMLInputElement, file)
    expect(within(dialog).getByText("po.txt")).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Send" }))

    await waitFor(() => expect(sendGmailMessage).toHaveBeenCalledTimes(1))
    expect(sendGmailMessage).toHaveBeenCalledWith({
      to: "orders@avt.in",
      cc: "",
      subject: "Restock request",
      text: "Please send 20 cartons.",
      attachments: [{ filename: "po.txt", mimeType: "text/plain", data: "aGVsbG8=" }],
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("does not send without a valid recipient", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole("button", { name: "Compose" }))

    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Subject"), "Hello")
    await user.click(within(dialog).getByRole("button", { name: "Send" }))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/at least one recipient/)
    expect(sendGmailMessage).not.toHaveBeenCalled()
  })
})

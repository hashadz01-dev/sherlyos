import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { EmailDetailPage } from "@/features/emails/EmailDetailPage"

const getGmailMessage = vi.fn()
const getGmailThread = vi.fn()

// Keep the real types and error class. Only the network calls are replaced.
vi.mock("@/lib/emails/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/emails/api")>("@/lib/emails/api")
  return {
    ...actual,
    getGmailMessage: (...args: unknown[]) => getGmailMessage(...args),
    getGmailThread: (...args: unknown[]) => getGmailThread(...args),
  }
})
vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => undefined }))
vi.mock("@/lib/utilities/notify", () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

/** A thread entry as the Edge Function returns it. */
function entry(id: string, from: string, date: string) {
  return {
    id,
    threadId: "t1",
    from,
    to: "parith@x.com",
    subject: "Paid Promotion",
    date,
    snippet: "snippet",
    unread: false,
    hasAttachments: false,
  }
}

/** A full message as the `message` action returns it. */
function full(id: string, from: string, text: string, date: string) {
  return { ...entry(id, from, date), cc: "", replyTo: "", text, html: "", attachments: [], orderCheck: null }
}

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/emails/:emailId" element={<EmailDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  const messages: Record<string, ReturnType<typeof full>> = {
    s1: full("s1", "Jeffin <jeffin@hashadz.com>", "Hi, promotion", "2026-12-01T09:00:00Z"),
    r1: full("r1", "Rakesh Jeni <rakesh@x.com>", "Kindly whatsapp me", "2026-12-01T12:00:00Z"),
    s2: full("s2", "Jeffin <jeffin@hashadz.com>", "Thanks for your reply", "2026-12-02T09:00:00Z"),
  }
  getGmailMessage.mockImplementation(async (id: string) => messages[id])
  getGmailThread.mockResolvedValue({
    messages: [
      entry("s1", "Jeffin <jeffin@hashadz.com>", "2026-12-01T09:00:00Z"),
      entry("r1", "Rakesh Jeni <rakesh@x.com>", "2026-12-01T12:00:00Z"),
      entry("s2", "Jeffin <jeffin@hashadz.com>", "2026-12-02T09:00:00Z"),
    ],
  })
})

describe("Email message page", () => {
  it("opens a message together with its whole conversation, replies included", async () => {
    renderAt("/emails/s2")

    // Oldest first, each message with its own sender card.
    const stack = await screen.findByRole("region", { name: "Conversation" })
    await waitFor(() => expect(stack.querySelectorAll("article")).toHaveLength(3))
    const cards = [...stack.querySelectorAll("article")].map((card) => card.textContent ?? "")
    expect(cards[0]).toContain("Jeffin")
    expect(cards[1]).toContain("Rakesh Jeni")
    expect(cards[2]).toContain("Jeffin")
    expect(screen.getByText("3 messages in this conversation")).toBeInTheDocument()
    // Every body is loaded without a click.
    await waitFor(() => expect(getGmailMessage).toHaveBeenCalledWith("r1"))
    expect(getGmailMessage).toHaveBeenCalledWith("s1")
  })

  it("shows a lone message normally when its conversation has no replies", async () => {
    getGmailThread.mockResolvedValue({
      messages: [entry("s2", "Jeffin <jeffin@hashadz.com>", "2026-12-02T09:00:00Z")],
    })
    renderAt("/emails/s2")

    expect(await screen.findByText("Paid Promotion")).toBeInTheDocument()
    await waitFor(() => expect(getGmailThread).toHaveBeenCalledWith("t1"))
    expect(screen.queryByRole("region", { name: "Conversation" })).not.toBeInTheDocument()
  })
})

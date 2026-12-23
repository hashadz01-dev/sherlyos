import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { helpSections, helpTopics } from "@/features/help/content"
import { HelpManualPage } from "@/features/help/HelpManualPage"
import { adjacentHelpTopics, helpTopicById, searchHelpTopics } from "@/features/help/search"
import { isKnownAppPath } from "@/app/navigation"

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
}))

function renderGuide(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/guide" element={<HelpManualPage />} />
        <Route path="/guide/:topicId" element={<HelpManualPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe("help manual content", () => {
  it("covers every godown module in the table of contents", () => {
    expect(helpSections.map((section) => section.title)).toEqual([
      "Getting started",
      "Order to Delivery",
      "Damage Management",
      "Stock Receiving",
      "Daily Stock Verification",
      "Stock",
    ])
    expect(helpTopics.length).toBeGreaterThan(20)
    expect(helpTopicById("receiving-record")?.title).toMatch(/receipt/i)
    expect(helpTopicById("missing-chapter")).toBeNull()
  })

  it("finds chapters by task words staff would type", () => {
    expect(searchHelpTopics("recount").some((topic) => topic.section === "Daily Stock Verification")).toBe(
      true,
    )
    expect(searchHelpTopics("verify and post").some((topic) => topic.id === "receiving-verify")).toBe(
      true,
    )
    expect(searchHelpTopics("zzzz-no-match")).toEqual([])
  })

  it("keeps previous and next inside the manual", () => {
    expect(adjacentHelpTopics("welcome").previous).toBeNull()
    expect(adjacentHelpTopics("welcome").next?.id).toBe("sign-in")
    expect(adjacentHelpTopics("if-something-fails").next?.id).toBe("otd-overview")
    expect(adjacentHelpTopics("stock-transfers").next).toBeNull()
  })

  it("treats /guide as a signed-in screen", () => {
    expect(isKnownAppPath("/guide")).toBe(true)
    expect(isKnownAppPath("/guide/otd-dispatch")).toBe(true)
  })
})

describe("help manual page", () => {
  it("opens the cover and lets staff move to the next chapter", async () => {
    const user = userEvent.setup()
    renderGuide("/guide")

    expect(screen.getByRole("heading", { name: "SherlysOS — Godown Help Manual" })).toBeTruthy()
    expect(screen.getByRole("navigation", { name: "Help manual contents" })).toBeTruthy()
    expect(screen.queryByText(/You only see screens your role is allowed to open/)).toBeNull()
    expect(screen.queryByRole("heading", { name: "How to find a topic" })).toBeNull()
    expect(screen.queryByText(/If a page says you do not have access/)).toBeNull()
    expect(screen.getByRole("link", { name: "Order to Delivery — overview" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Stock Receiving — overview" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Daily Stock Verification — overview" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "How to use this manual" })).toHaveAttribute(
      "aria-current",
      "page",
    )

    await user.click(screen.getByRole("link", { name: "Next" }))
    expect(screen.getByRole("heading", { name: "Sign in and find your way" })).toBeTruthy()
  })

  it("keeps the contents search after opening another chapter", async () => {
    const user = userEvent.setup()
    renderGuide("/guide/receiving-record")

    await user.type(screen.getByRole("searchbox", { name: "Search the help manual" }), "receipt")
    await user.click(screen.getByRole("link", { name: "Accounts receipt verification" }))

    expect(screen.getByRole("heading", { name: "Accounts receipt verification" })).toBeTruthy()
    expect(screen.getByRole("searchbox", { name: "Search the help manual" })).toHaveValue("receipt")
  })

  it("opens a module chapter from the address", () => {
    renderGuide("/guide/dsv-count")
    expect(
      screen.getByRole("heading", { name: "Start, count, and submit a daily check" }),
    ).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open Start verification" })).toHaveAttribute(
      "href",
      "/stock-verification/new",
    )
  })
})

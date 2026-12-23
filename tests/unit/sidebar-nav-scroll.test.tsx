import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useNavigate } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { SidebarNav } from "@/components/layout/SidebarNav"

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: ["admin"],
    permissions: [],
    can: () => true,
  }),
}))

vi.mock("@/lib/routing/preload-nav", () => ({
  preloadNavRoute: vi.fn(),
  preloadNavRoutesIdle: vi.fn(),
}))

vi.mock("@/lib/notifications/use-nav-notification-counts", () => ({
  useNavNotificationCounts: () => ({
    byPath: {},
    leave: { approvals: 0, apply: 0 },
    deliveryPlan: { plan: 0, pool: 0, godown: 0 },
    emailPo: 0,
  }),
}))

function ReceiptSwitch() {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => navigate("/receiving/receipt-2")}>
      Next receipt
    </button>
  )
}

describe("SidebarNav scroll", () => {
  it("keeps Help manual off the sidebar", () => {
    render(
      <MemoryRouter initialEntries={["/guide"]}>
        <SidebarNav />
      </MemoryRouter>,
    )

    expect(screen.queryByRole("link", { name: "Help manual" })).toBeNull()
  })

  it("does not call scrollIntoView when a nested receiving screen changes", async () => {
    const user = userEvent.setup()
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView

    render(
      <MemoryRouter initialEntries={["/receiving/receipt-1"]}>
        <SidebarNav />
        <Routes>
          <Route path="/receiving/:receiptId" element={<ReceiptSwitch />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole("link", { name: "Receiving" })).toHaveAttribute(
      "aria-current",
      "page",
    )

    await user.click(screen.getByRole("button", { name: "Next receipt" }))

    expect(screen.getByRole("link", { name: "Receiving" })).toHaveAttribute(
      "aria-current",
      "page",
    )
    // Nested receipt URLs share the Receiving item, so the menu must keep its place.
    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})

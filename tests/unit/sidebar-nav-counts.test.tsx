import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { CountBadge } from "@/components/shared/CountBadge"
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
    byPath: { "/alm/leave": 1, "/orders/verification": 2 },
    leave: { approvals: 1, apply: 0 },
    deliveryPlan: { plan: 0, pool: 0, godown: 0 },
    emailPo: 0,
  }),
}))

describe("pending count badges", () => {
  it("hides an empty queue and shows a rounded count", () => {
    const { rerender } = render(<CountBadge count={0} />)
    expect(screen.queryByText("0")).toBeNull()
    rerender(<CountBadge count={1} />)
    expect(screen.getByText("1")).toBeInTheDocument()
    rerender(<CountBadge count={4} />)
    expect(screen.getByText("4")).toBeInTheDocument()
  })

  it("shows the leave and verification counts on the matching sidebar modules", () => {
    render(
      <MemoryRouter initialEntries={["/alm/leave"]}>
        <SidebarNav />
      </MemoryRouter>,
    )

    expect(
      screen.getByRole("link", { name: "Leave & Applications, 1 pending item" }),
    ).toBeInTheDocument()
    expect(screen.getByText("1")).toBeInTheDocument()
    // Operations starts closed on a leave URL, so the summed count sits on the section header.
    expect(
      screen.getByRole("button", { name: "Operations, 2 pending items" }),
    ).toBeInTheDocument()
    expect(screen.getAllByText("2").length).toBeGreaterThan(0)
  })
})

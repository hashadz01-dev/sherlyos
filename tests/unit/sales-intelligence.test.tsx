import { render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { SalesIntelligencePage } from "@/features/sales-intelligence/SalesIntelligencePage"
import { canAny } from "@/lib/reports/access"
import { salesIntelligencePermissions } from "@/lib/sales-intelligence/access"
import { salesIntelligenceKeys } from "@/lib/sales-intelligence/api"

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: ["admin"],
    permissions: ["sales.intelligence.read", "operations.monitor"],
    can: (permission: string) =>
      ["sales.intelligence.read", "operations.monitor"].includes(permission),
  }),
}))

describe("sales intelligence access", () => {
  it("allows sales.intelligence.read or monitor/verify", () => {
    const denied = {
      loading: false,
      roles: [],
      permissions: ["orders.capture"],
      can: (permission: string) => permission === "orders.capture",
    }
    const allowed = {
      ...denied,
      permissions: ["sales.intelligence.read"],
      can: (permission: string) => permission === "sales.intelligence.read",
    }
    expect(canAny(denied, salesIntelligencePermissions)).toBe(false)
    expect(canAny(allowed, salesIntelligencePermissions)).toBe(true)
  })

  it("scopes cached sales queries by signed-in user", () => {
    expect(salesIntelligenceKeys.salesperson("user-a", { page: 1 })).not.toEqual(
      salesIntelligenceKeys.salesperson("user-b", { page: 1 }),
    )
  })
})

describe("sales intelligence hub", () => {
  it("lists report cards without sample figures", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SalesIntelligencePage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByRole("heading", { name: "Sales Intelligence" })).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: /Salesperson performance/ }).length).toBeGreaterThan(
      0,
    )
    expect(screen.getAllByRole("link", { name: /Best-selling products/ }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole("link", { name: /Route \/ area report/ }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole("link", { name: /Shop-wise report/ }).length).toBeGreaterThan(0)
    expect(
      screen.getAllByRole("link", { name: /Best-selling SKU by shop/ }).length,
    ).toBeGreaterThan(0)
    expect(screen.queryByText("ORD-001")).not.toBeInTheDocument()
  })
})

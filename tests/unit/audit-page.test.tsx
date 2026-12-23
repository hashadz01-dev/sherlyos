import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { AuditPage } from "@/features/administration/audit/AuditPage"

const auditRows = [
  {
    id: "log-1",
    occurred_at: "2026-12-23T09:27:19.000Z",
    actor_id: "actor-1",
    action: "assign_user_role",
    entity_table: "user_roles",
    entity_id: "7eb35fd1-a1f2-4e2a-af1c-8856c2f1929a",
    metadata: { role: "accounts" },
  },
  {
    id: "log-2",
    occurred_at: "2026-12-23T09:26:06.000Z",
    actor_id: "actor-1",
    action: "employee.create",
    entity_table: "employees",
    entity_id: "employee-1",
    metadata: { employee_code: "EMP-0065" },
  },
  {
    id: "log-3",
    occurred_at: "2026-12-22T11:31:49.000Z",
    actor_id: "actor-1",
    action: "post_crate_transfer",
    entity_table: "stock_transactions",
    entity_id: "432d389a-1111-2222-3333-444444444444",
    metadata: {
      reason: "retire_legacy_uat_zone",
      quantity: 9,
      dual_write: true,
      product_id: "ba96d333-ebdc-4445-87bb-65915d8f5ebb",
      reference_number: "TR-20261222-000101",
    },
  },
]

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
}))

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    from: (table: string) => {
      if (table === "audit_logs") {
        return {
          select: () => ({
            order: () => ({
              limit: async () => ({ data: auditRows, error: null }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          in: async () => ({
            data: [{ id: "actor-1", full_name: "Jeffin Pappachan", email: "admin@example.com" }],
            error: null,
          }),
        }),
      }
    },
  }),
}))

function renderAudit() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AuditPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("AuditPage", () => {
  it("shows readable event rows instead of raw codes and JSON", async () => {
    renderAudit()

    expect(await screen.findByRole("heading", { name: "Audit history" })).toBeTruthy()
    expect((await screen.findAllByText("Assign user role")).length).toBeGreaterThan(0)
    expect(screen.getAllByText("Employee create").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Jeffin Pappachan").length).toBeGreaterThan(0)
    expect(screen.getAllByText("accounts").length).toBeGreaterThan(0)
    expect(screen.queryByText('{"role":"accounts"}')).toBeNull()
    expect(screen.queryByText("assign_user_role")).toBeNull()
    expect(screen.queryByText("ba96d333-ebdc-4445-87bb-65915d8f5ebb")).toBeNull()
    expect((await screen.findAllByText("Show 2 more")).length).toBeGreaterThan(0)
    expect(screen.getAllByText("TR-20261222-000101").length).toBeGreaterThan(0)
  })

  it("expands the remaining details on a crowded event", async () => {
    const user = userEvent.setup()
    renderAudit()

    expect((await screen.findAllByText("Show 2 more")).length).toBeGreaterThan(0)
    await user.click(screen.getAllByRole("button", { name: "Show 2 more" })[0])
    expect(screen.getAllByText("ba96d333…").length).toBeGreaterThan(0)
    expect(screen.getAllByRole("button", { name: "Show fewer details" }).length).toBeGreaterThan(0)
  })

  it("filters the trail by a readable action or detail", async () => {
    const user = userEvent.setup()
    renderAudit()

    expect((await screen.findAllByText("Assign user role")).length).toBeGreaterThan(0)
    await user.type(screen.getByLabelText("Filter by action"), "employee")

    expect(screen.getAllByText("Employee create").length).toBeGreaterThan(0)
    expect(screen.queryByText("Assign user role")).toBeNull()
  })
})

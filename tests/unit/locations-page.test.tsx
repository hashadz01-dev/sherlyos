import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LocationsPage } from "@/features/masters/locations/LocationsPage"

const access = vi.hoisted(() => ({
  permissions: ["locations.read", "locations.manage"] as string[],
}))

const rows = vi.hoisted(() => ({
  branches: [
    { id: "g1", code: "gd_1", name: "Godown-1", is_active: true },
    { id: "g2", code: "gd_2", name: "Godown-2", is_active: true },
  ],
  zones: [
    {
      id: "z1",
      branch_id: "g1",
      code: "A",
      name: "Zone A",
      description: null,
      is_active: true,
    },
    {
      id: "z2",
      branch_id: "g2",
      code: "B",
      name: "Zone B",
      description: null,
      is_active: true,
    },
  ],
  crates: [
    {
      id: "c1",
      zone_id: "z1",
      code: "C01",
      name: "Crate 01",
      description: null,
      is_active: true,
    },
    {
      id: "c2",
      zone_id: "z2",
      code: "C02",
      name: "Crate 02",
      description: null,
      is_active: true,
    },
  ],
}))

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: ["godown_manager"],
    permissions: access.permissions,
    can: (permission: string) => access.permissions.includes(permission),
  }),
}))

vi.mock("@/lib/masters/api", () => ({
  callRpc: vi.fn(),
  loadRows: vi.fn(async (table: string) => {
    if (table === "branches") return rows.branches
    if (table === "zones") return rows.zones
    if (table === "crates") return rows.crates
    return []
  }),
}))

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
}))

vi.mock("@/lib/utilities/notify", () => ({
  notify: { success: vi.fn(), error: vi.fn() },
}))

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <LocationsPage />
    </QueryClientProvider>,
  )
}

describe("LocationsPage hierarchy", () => {
  beforeEach(() => {
    access.permissions = ["locations.read", "locations.manage"]
  })

  it("lists every authorized godown as selectable items, not a single dropdown", async () => {
    renderPage()

    // People-facing labels from formatGodownLabel (gd_1 → Godown 1).
    expect(await screen.findByRole("button", { name: /Godown 1/i })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Godown 2/i })).toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: /^Godown$/i })).not.toBeInTheDocument()
  })

  it("shows zones and crates for the selected godown", async () => {
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByRole("button", { name: /Zone A/i })).toBeInTheDocument()
    expect(screen.getByText("Crate 01")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /Godown 2/i }))

    expect(await screen.findByRole("button", { name: /Zone B/i })).toBeInTheDocument()
    expect(screen.getByText("Crate 02")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Zone A/i })).not.toBeInTheDocument()
  })
})

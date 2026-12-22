import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, Route, Routes } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CrateCapacityPage } from "@/features/administration/godowns/CrateCapacityPage"
import { GodownZonesPage } from "@/features/administration/godowns/GodownZonesPage"
import { GodownsPage } from "@/features/administration/godowns/GodownsPage"
import { PlannedCratePreviewPage } from "@/features/administration/godowns/PlannedCratePreviewPage"
import { PlannedZonePreviewPage } from "@/features/administration/godowns/PlannedZonePreviewPage"
import { ZoneCratesPage } from "@/features/administration/godowns/ZoneCratesPage"

const access = vi.hoisted(() => ({
  permissions: ["employees.read", "branches.manage"] as string[],
}))

const warehouse = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}))

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: ["admin"],
    permissions: access.permissions,
    can: (permission: string) => access.permissions.includes(permission),
  }),
}))

vi.mock("@/features/administration/godowns/use-warehouse", () => ({
  useWarehouseSnapshot: () => warehouse.current,
}))

const ready = {
  godowns: [
    { id: "g1", code: "gd_1", name: "Godown-1", is_active: true },
    { id: "g7", code: "gd_7", name: "Godown-7", is_active: true },
  ],
  zones: [
    {
      id: "z1",
      branch_id: "g1",
      code: "uat_z1",
      name: "UAT Zone 1",
      location_role: "storage",
      is_active: true,
    },
    {
      id: "zq",
      branch_id: "g1",
      code: "QRN",
      name: "Quarantine",
      location_role: "quarantine",
      is_active: true,
    },
  ],
  crates: [
    {
      id: "c1",
      zone_id: "z1",
      code: "uat_c1",
      name: "UAT Crate 1",
      location_role: "storage",
      is_active: true,
    },
    {
      id: "cq",
      zone_id: "zq",
      code: "QRN-01",
      name: "Quarantine crate",
      location_role: "quarantine",
      is_active: true,
    },
  ],
  balances: [
    {
      godown_id: "g1",
      godown_code: "gd_1",
      godown_name: "Godown-1",
      zone_id: "z1",
      zone_code: "uat_z1",
      zone_name: "UAT Zone 1",
      crate_id: "c1",
      crate_code: "uat_c1",
      crate_name: "UAT Crate 1",
      product_id: "p1",
      product_sku: "AAA",
      product_name: "Alpha",
      quantity: 53,
    },
  ],
  lots: [
    {
      lot_id: "l1",
      product_id: "p1",
      product_sku: "AAA",
      product_name: "Alpha",
      expiry_policy: "non_expiring",
      lot_status: "available",
      lot_origin: "receipt",
      manufacturer_lot_code: "LOT-A",
      manufactured_on: null,
      expiry_date: null,
      received_on: null,
      godown_id: "g1",
      godown_code: "gd_1",
      crate_id: "c1",
      crate_code: "uat_c1",
      quantity: 53,
    },
  ],
  reservations: [],
  holds: [],
  reservationsVisible: true,
  holdsVisible: true,
}

function loaded() {
  warehouse.current = {
    godowns: { data: ready.godowns, isLoading: false, error: null },
    zones: { data: ready.zones, isLoading: false, error: null },
    crates: { data: ready.crates, isLoading: false, error: null },
    balances: { data: ready.balances, isLoading: false, isSuccess: true, error: null },
    lots: { data: ready.lots, isLoading: false, isSuccess: true, error: null },
    reservations: { data: { visible: true, rows: [] }, isLoading: false, error: null },
    holds: { data: { visible: true, rows: [] }, isLoading: false, error: null },
    structureLoading: false,
    structureError: null,
    ready,
  }
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/godowns" element={<GodownsPage />} />
          <Route path="/godowns/:godownId/zones" element={<GodownZonesPage />} />
          <Route
            path="/godowns/:godownId/zones/:zoneId/crates"
            element={<ZoneCratesPage />}
          />
          <Route
            path="/godowns/:godownId/zones/planned/:zoneKey"
            element={<PlannedZonePreviewPage />}
          />
          <Route
            path="/godowns/:godownId/zones/planned/:zoneKey/crates/:slot"
            element={<PlannedCratePreviewPage />}
          />
          <Route
            path="/godowns/:godownId/zones/:zoneId/crates/preview/:slot"
            element={<PlannedCratePreviewPage />}
          />
          <Route
            path="/godowns/:godownId/zones/:zoneId/crates/:crateId"
            element={<CrateCapacityPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  access.permissions = ["employees.read", "branches.manage"]
  loaded()
})

describe("godown visual navigation", () => {
  it("shows reserve classification and hides creation without permission", () => {
    access.permissions = ["employees.read"]
    renderAt("/godowns")
    expect(screen.getByText("Godown 7 (Reserved)")).toBeInTheDocument()
    expect(screen.getByText("Reserve")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create godown" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open zones for Godown 1" })).toHaveAttribute(
      "href",
      "/godowns/gd_1/zones",
    )
  })

  it("opens an off-plan zone from the floor map and keeps its crate stock", async () => {
    const user = userEvent.setup()
    renderAt("/godowns/g1/zones")
    await user.click(screen.getByRole("button", { name: "Zone A, Not set up" }))
    expect(screen.getByRole("link", { name: "Preview layout" })).toHaveAttribute(
      "href",
      "/godowns/gd_1/zones/planned/A",
    )
    await user.click(screen.getByRole("link", { name: /UAT Zone 1 \(uat_z1\)/ }))
    expect(await screen.findByText("uat_c1 · UAT Crate 1")).toBeInTheDocument()
    expect(screen.getByText(/Over capacity by 3 cases/)).toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: "Open capacity for uat_c1" }))
    expect(await screen.findByText(/overflow is 3 cases/)).toBeInTheDocument()
    expect(screen.getAllByRole("gridcell")).toHaveLength(50)
  })

  it("opens the quarantine crate without treating it as Zone F", async () => {
    const user = userEvent.setup()
    renderAt("/godowns/g1/zones")
    await user.click(screen.getByRole("link", { name: /Quarantine \(QRN\)/ }))
    expect(await screen.findByText(/QRN-01/)).toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: "Open capacity for QRN-01" }))
    expect(await screen.findByText(/not available for normal picking/)).toBeInTheDocument()
  })

  it("previews a planned zone and an empty 50-position crate", async () => {
    const user = userEvent.setup()
    renderAt("/godowns/g1/zones")
    await user.click(screen.getByRole("button", { name: "Zone A, Not set up" }))
    await user.click(screen.getByRole("link", { name: "Preview layout" }))
    expect(await screen.findByRole("heading", { name: "Zone A preview" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Preview A-01, not configured" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Preview A-08, not configured" })).toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: "Preview A-01, not configured" }))
    expect(await screen.findByRole("grid")).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: "Back to crates" })[0]).toHaveAttribute(
      "href",
      "/godowns/gd_1/zones/planned/A",
    )
    expect(screen.getAllByRole("gridcell")).toHaveLength(50)
    expect(screen.getByText("Preview occupancy: 0/50. Visualized allocation — not physically mapped.")).toBeInTheDocument()
    await user.click(screen.getByRole("gridcell", { name: /Position 01/ }))
    expect(screen.getByText("Empty capacity — no stock assigned.")).toBeInTheDocument()
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument()
  })

  it("opens the 50-position grid from a code address and from an id address", async () => {
    const user = userEvent.setup()
    const { unmount } = renderAt("/godowns/gd_1/zones/uat_z1/crates/uat_c1")
    expect(await screen.findByRole("grid")).toBeInTheDocument()
    unmount()
    renderAt("/godowns/g1/zones/z1/crates/c1")
    expect(await screen.findByRole("grid")).toBeInTheDocument()
    expect(screen.getAllByRole("gridcell")).toHaveLength(50)
    expect(screen.getAllByText(/Visualized allocation — not physically mapped/).length).toBeGreaterThan(0)
    await user.click(screen.getByRole("gridcell", { name: /Position 01/ }))
    expect(screen.getAllByText(/Alpha/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/LOT-A/).length).toBeGreaterThan(0)
    expect(screen.queryByRole("button", { name: /allocate|move stock/i })).not.toBeInTheDocument()
  })

  it("draws the Godown 1 floor map from live stock and keeps off-plan cases visible", () => {
    renderAt("/godowns/g1/zones")
    expect(
      screen.getByText("Floor plan drawn to scale. Select a crate to see its stock."),
    ).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "Godown floor plan drawn to scale" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Crate A-01, not set up" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Crate G-01, not set up" })).toBeInTheDocument()
    expect(screen.getByText("Not on the floor plan")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /UAT Zone 1 \(uat_z1\).*53 cases/ }),
    ).toBeInTheDocument()
    expect(screen.getByText("Select a crate, zone or shelf to see what it holds.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "List" })).not.toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Floor view" })).not.toBeInTheDocument()
  })

  it("shows eight crate positions on a Godown 1 zone that the floor plan draws with eight", () => {
    const current = warehouse.current as {
      zones: { data: unknown[] }
      crates: { data: unknown[] }
      ready: { zones: unknown[]; crates: unknown[] }
    }
    const zoneB = {
      id: "zb",
      branch_id: "g1",
      code: "B",
      name: "Zone B",
      location_role: "storage",
      is_active: true,
    }
    const crateB = {
      id: "cb1",
      zone_id: "zb",
      code: "B-01",
      name: "B-01",
      location_role: "storage",
      is_active: true,
      capacity_cases: 50,
    }
    const zonesBefore = current.ready.zones
    const cratesBefore = current.ready.crates
    current.zones.data = [...current.zones.data, zoneB]
    current.crates.data = [...current.crates.data, crateB]
    current.ready.zones = [...zonesBefore, zoneB]
    current.ready.crates = [...cratesBefore, crateB]
    try {
      renderAt("/godowns/gd_1/zones/B/crates")
      expect(screen.getByText(/This zone follows the floor plan: 8 crate positions/)).toBeInTheDocument()
      expect(screen.getByRole("link", { name: "Open capacity for B-01" })).toBeInTheDocument()
      expect(
        screen.getByRole("link", { name: "Preview crate 05, not configured" }),
      ).toHaveAttribute("href", "/godowns/gd_1/zones/B/crates/preview/5")
      expect(screen.getByRole("heading", { name: "Crate 08" })).toBeInTheDocument()
    } finally {
      current.ready.zones = zonesBefore
      current.ready.crates = cratesBefore
    }
  })

  it("keeps the floor map when an old list address is opened", () => {
    renderAt("/godowns/g1/zones?view=list")
    expect(screen.getByRole("img", { name: "Godown floor plan drawn to scale" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "List" })).not.toBeInTheDocument()
    expect(screen.queryByText("Not configured")).not.toBeInTheDocument()
  })

  it("draws the same floor map for Godown 7", () => {
    renderAt("/godowns/g7/zones")
    expect(screen.getByRole("img", { name: "Godown floor plan drawn to scale" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Zone A, Not set up" })).toBeInTheDocument()
    expect(screen.queryByText("Not configured")).not.toBeInTheDocument()
  })

  it("keeps Zone D on the four floor-plan crates and shows live stock", () => {
    const current = warehouse.current as {
      zones: { data: unknown[] }
      crates: { data: unknown[] }
      balances: { data: unknown[] }
      lots: { data: unknown[] }
      ready: {
        zones: unknown[]
        crates: unknown[]
        balances: unknown[]
        lots: unknown[]
      }
    }
    const zoneD = {
      id: "zd",
      branch_id: "g1",
      code: "D",
      name: "Zone D",
      location_role: "storage",
      is_active: true,
    }
    const crateD = {
      id: "cd1",
      zone_id: "zd",
      code: "D-01",
      name: "Crate 01",
      location_role: "storage",
      is_active: true,
      capacity_cases: 50,
    }
    const balanceD = {
      godown_id: "g1",
      godown_code: "gd_1",
      godown_name: "Godown-1",
      zone_id: "zd",
      zone_code: "D",
      zone_name: "Zone D",
      crate_id: "cd1",
      crate_code: "D-01",
      crate_name: "Crate 01",
      product_id: "p2",
      product_sku: "TEA",
      product_name: "Tea",
      quantity: 19,
    }
    const lotD = {
      lot_id: "l2",
      product_id: "p2",
      product_sku: "TEA",
      product_name: "Tea",
      expiry_policy: "non_expiring",
      lot_status: "available",
      lot_origin: "receipt",
      manufacturer_lot_code: "LOT-D",
      manufactured_on: null,
      expiry_date: null,
      received_on: null,
      godown_id: "g1",
      godown_code: "gd_1",
      crate_id: "cd1",
      crate_code: "D-01",
      quantity: 19,
    }
    const zonesBefore = current.ready.zones
    const cratesBefore = current.ready.crates
    const balancesBefore = current.ready.balances
    const lotsBefore = current.ready.lots
    current.zones.data = [...current.zones.data, zoneD]
    current.crates.data = [...current.crates.data, crateD]
    current.balances.data = [...current.balances.data, balanceD]
    current.lots.data = [...current.lots.data, lotD]
    current.ready.zones = [...zonesBefore, zoneD]
    current.ready.crates = [...cratesBefore, crateD]
    current.ready.balances = [...balancesBefore, balanceD]
    current.ready.lots = [...lotsBefore, lotD]
    try {
      renderAt("/godowns/gd_1/zones/D/crates")
      expect(screen.getByText(/This zone follows the floor plan: 4 crate positions/)).toBeInTheDocument()
      expect(screen.getByRole("heading", { name: "Crate 04" })).toBeInTheDocument()
      expect(screen.queryByRole("heading", { name: "Crate 05" })).not.toBeInTheDocument()
      expect(screen.getByText("19 cases")).toBeInTheDocument()
      expect(screen.getByText("19/50")).toBeInTheDocument()
    } finally {
      current.ready.zones = zonesBefore
      current.ready.crates = cratesBefore
      current.ready.balances = balancesBefore
      current.ready.lots = lotsBefore
    }
  })

  it("previews Zone G with eight crates and the rack with sixteen shelves", async () => {
    const user = userEvent.setup()
    const zonePreview = renderAt("/godowns/gd_1/zones/planned/G")
    expect(await screen.findByRole("heading", { name: "Zone G preview" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Preview G-08, not configured" })).toBeInTheDocument()
    zonePreview.unmount()
    const rackPreview = renderAt("/godowns/gd_1/zones/planned/R")
    expect(await screen.findByRole("heading", { name: "Rack preview" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Preview R-A1, not configured" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Preview R-D4, not configured" })).toBeInTheDocument()
    rackPreview.unmount()
    renderAt("/godowns/g1/zones")
    await user.click(screen.getByRole("button", { name: "Zone G, Not set up" }))
    expect(screen.getByRole("link", { name: "Preview layout" })).toHaveAttribute(
      "href",
      "/godowns/gd_1/zones/planned/G",
    )
    await user.click(screen.getByRole("button", { name: "Rack" }))
    expect(screen.getByRole("link", { name: "Preview rack" })).toHaveAttribute(
      "href",
      "/godowns/gd_1/zones/planned/R",
    )
  })
})

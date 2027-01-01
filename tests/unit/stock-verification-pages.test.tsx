import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createMemoryRouter, RouterProvider } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { StartVerificationPage } from "@/features/stock-verification/StartVerificationPage"
import { StockVerificationPage } from "@/features/stock-verification/StockVerificationPage"
import { VerificationDetailPage } from "@/features/stock-verification/VerificationDetailPage"
import { closeStockVerification } from "@/lib/verification/api"

type Row = Record<string, unknown> & {
  id: string
  expected_cases: number
  counted_cases: number | null
  recount_cases: number | null
  line_version: number
}

const server = vi.hoisted(() => ({
  status: "counting",
  lines: [] as Row[],
  photo: false,
  openCount: true,
  permissions: [] as string[],
  start: vi.fn(),
  count: vi.fn(),
}))

const godowns = [
  { id: "g1", code: "gd_1", name: "Godown-1", is_active: true },
  { id: "g2", code: "gd_2", name: "Godown-2", is_active: true },
]
const zones = [{ id: "za", branch_id: "g1", code: "A", name: "Zone A", is_active: true }]
const crates = ["A-01", "A-02", "A-03"].map((code) => ({
  id: code,
  zone_id: "za",
  code,
  name: null,
  is_active: true,
}))

function row(crate: string, sku: string, expected: number): Row {
  return {
    id: `line-${crate}`,
    crate_id: crate,
    crate_code: crate,
    zone_code: "A",
    zone_name: "Zone A",
    product_id: sku,
    sku,
    product_name: `Product ${sku}`,
    product_active: true,
    crate_active: true,
    zone_active: true,
    expected_cases: expected,
    counted_cases: null,
    recount_cases: null,
    line_version: 1,
    recount_requested: false,
    movement_ids: [],
    acknowledged_ledger_ids: [],
    movements: [],
    reviewed_at: null,
    variance_reason_code: null,
    variance_reason_note: null,
  }
}

const variance = (line: Row) => {
  const physical = line.recount_cases ?? line.counted_cases
  return physical === null ? null : physical - line.expected_cases
}

vi.mock("@/lib/verification/api", () => ({
  listVerificationOptions: async () => ({ godowns, zones, crates, products: [] }),
  previewVerificationScope: async () => ({
    crate_count: 3,
    product_count: 2,
    expected_cases: 15,
    lines: server.lines,
  }),
  startStockVerification: server.start,
  listStockVerifications: async () => ({
    verifications: [
      {
        id: "v1",
        verification_number: "DV-1",
        godown_id: "g1",
        godown_name: "Godown-1",
        business_date: "2026-12-31",
        status: "counting",
        started_by_name: "Keeper",
        line_count: 2,
        counted_count: 1,
        discrepancy_count: 0,
        scope_codes: "A-01",
      },
    ],
    indicators: godowns.map((godown) => ({
      godown_id: godown.id,
      godown_name: godown.name,
      last_verification_date: null,
      missing_today: true,
      open_verification_id: server.openCount && godown.id === "g1" ? "v1" : null,
    })),
  }),
  listDailyStockVerificationSummary: async () => [],
  getStockVerification: async () => ({
    verification: {
      id: "v1",
      verification_number: "DV-1",
      godown_id: "g1",
      godown_name: "Godown-1",
      business_date: "2026-12-31",
      status: server.status,
    },
    scopes: crates.map((crate) => ({
      id: `scope-${crate.id}`,
      zone_id: "za",
      zone_code: "A",
      crate_id: crate.id,
      crate_code: crate.code,
      crate_active: true,
      zone_active: true,
    })),
    lines: server.lines.map((line) => ({ ...line, final_variance_cases: variance(line) })),
    evidence: server.photo
      ? [{ id: "e1", uploaded_by_name: "Keeper", uploaded_at: "2026-12-31T04:00:00Z", verified_at: "x" }]
      : [],
    unassigned_movements: [],
    products: [],
    closure: {
      shortages: server.lines.filter((line) => (variance(line) ?? 0) < 0).length,
      overages: 0,
      blockers: [
        ...(server.lines.some((line) => variance(line) && !line.reviewed_at)
          ? ["movement must be reconciled"]
          : []),
      ],
    },
  }),
  saveVerificationCount: async (id: string, cases: number, version: number) => {
    server.count(id, cases, version)
    server.lines = server.lines.map((line) =>
      line.id === id ? { ...line, counted_cases: cases, line_version: version + 1 } : line,
    )
  },
  submitStockVerification: async () => {
    server.status = "submitted"
  },
  saveVerificationRecount: vi.fn(),
  setVerificationVarianceReason: vi.fn(),
  addVerificationFoundProduct: vi.fn(),
  reviewVerificationDiscrepancy: vi.fn(),
  requestVerificationRecount: vi.fn(),
  returnStockVerification: vi.fn(),
  reportStockDiscrepancy: vi.fn(),
  reviewVerificationInactiveObject: vi.fn(),
  closeStockVerification: vi.fn(),
  uploadVerificationPhoto: vi.fn(),
  verificationPhotoPreview: async () =>
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
}))
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({ can: (code: string) => server.permissions.includes(code) }),
}))
vi.mock("@/features/administration/godowns/use-warehouse", () => ({
  useWarehouseSnapshot: () => ({
    balances: { isSuccess: true },
    lots: { isSuccess: true },
    ready: {
      godowns,
      zones,
      crates,
      lots: [],
      reservations: [],
      holds: [],
      reservationsVisible: true,
      holdsVisible: true,
      balances: [],
    },
  }),
}))
vi.mock("@/lib/masters/product-search", () => ({
  getProduct: async () => ({ billed_units_per_case: 24, billing_unit: "nos" }),
}))
vi.mock("@/features/stock-verification/VerificationGeoCamera", () => ({
  VerificationGeoCamera: () => null,
}))

function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: "/stock-verification", element: <StockVerificationPage /> },
      { path: "/stock-verification/new", element: <StartVerificationPage /> },
      { path: "/stock-verification/:verificationId", element: <VerificationDetailPage /> },
    ],
    { initialEntries: [path] },
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

beforeEach(() => {
  server.status = "counting"
  server.photo = false
  server.openCount = true
  server.permissions = ["stock.verify", "stock.count_assist", "stock.count.start"]
  server.lines = [row("A-01", "TEA", 5), row("A-03", "OIL", 10)]
  server.start.mockReset().mockResolvedValue("v1")
  server.count.mockReset()
  vi.mocked(closeStockVerification).mockReset().mockResolvedValue(null)
})

describe("daily count pages", () => {
  it("offers to continue an open count and to start the others", async () => {
    open("/stock-verification")
    expect(await screen.findByRole("link", { name: "Continue count in Godown 1" })).toHaveAttribute(
      "href",
      "/stock-verification/v1",
    )
    expect(
      screen.getByRole("link", { name: "Start count in Godown 2" }).getAttribute("href"),
    ).toContain("/stock-verification/new?godown=g2")
  })

  it("starts a count with every crate of the chosen godown", async () => {
    const user = userEvent.setup()
    server.openCount = false
    const router = open("/stock-verification/new?godown=g1&date=2026-12-31")
    const start = await screen.findByRole("button", { name: "Start count" })
    await waitFor(() => expect(start).toBeEnabled())
    await user.click(start)
    await waitFor(() => expect(router.state.location.pathname).toBe("/stock-verification/v1"))
    expect(server.start.mock.calls[0]?.[0]).toMatchObject({
      target_godown: "g1",
      verification_date: "2026-12-31",
      crate_ids: ["A-01", "A-02", "A-03"],
    })
  })

  it("points to the open count instead of starting a second one", async () => {
    open("/stock-verification/new?godown=g1&date=2026-12-31")
    expect(await screen.findByRole("link", { name: "Continue count" })).toHaveAttribute(
      "href",
      "/stock-verification/v1",
    )
    expect(screen.queryByRole("button", { name: "Start count" })).toBeNull()
  })

  it("saves a matching count and opens the next crate with stock", async () => {
    const user = userEvent.setup()
    open("/stock-verification/v1")
    await user.type(await screen.findByLabelText("Count TEA"), "5{Enter}")
    expect(await screen.findByRole("heading", { name: "Crate A-03" })).toBeTruthy()
    expect(server.count).toHaveBeenCalledWith("line-A-01", 5, 1)
  })

  it("reads a different figure back before saving it", async () => {
    const user = userEvent.setup()
    open("/stock-verification/v1")
    await user.type(await screen.findByLabelText("Count TEA"), "537{Enter}")
    const question = (await screen.findByText(/You entered/)).closest("[role=alert]") as HTMLElement
    expect(server.count).not.toHaveBeenCalled()
    await user.click(within(question).getByRole("button", { name: "Change it" }))
    await user.clear(screen.getByLabelText("Count TEA"))
    await user.type(screen.getByLabelText("Count TEA"), "4{Enter}")
    await user.click(await screen.findByRole("button", { name: "Save 4" }))
    await waitFor(() => expect(server.count).toHaveBeenCalledWith("line-A-01", 4, 1))
  })

  it("lets a Store Keeper who verifies send a real difference for review", async () => {
    const user = userEvent.setup()
    server.photo = true
    server.lines = [
      { ...row("A-01", "TEA", 5), counted_cases: 4, recount_cases: 4, variance_reason_code: "other" },
      { ...row("A-03", "OIL", 10), counted_cases: 10 },
    ]
    open("/stock-verification/v1")
    const send = await screen.findByRole("button", { name: "Send for review" })
    expect(screen.queryByRole("button", { name: "Close count" })).toBeNull()
    await user.click(send)
    expect(await screen.findByText("Waiting for review")).toBeTruthy()
  })

  it("opens the godown photo in a dialog instead of on the page", async () => {
    const user = userEvent.setup()
    server.photo = true
    server.lines = server.lines.map((line) => ({ ...line, counted_cases: line.expected_cases }))
    open("/stock-verification/v1")
    expect(await screen.findByRole("button", { name: "View godown photo" })).toBeTruthy()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByAltText("Verification evidence")).toBeNull()
    await user.click(screen.getByRole("button", { name: "View godown photo" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("img", { name: "Godown photo" })).toBeTruthy()
  })

  it("asks yes or no before closing a matched count", async () => {
    const user = userEvent.setup()
    server.photo = true
    server.lines = server.lines.map((line) => ({ ...line, counted_cases: line.expected_cases }))
    open("/stock-verification/v1")
    await user.click(await screen.findByRole("button", { name: "Close count" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("heading", { name: "Close Godown 1 stock verification?" })).toBeTruthy()
    expect(
      within(dialog).getByText(
        "Are you sure you want to close this stock verification? The counted cases match, and this count will be saved.",
      ),
    ).toBeTruthy()
    expect(within(dialog).queryByText(/Inventory balances will not change/)).toBeNull()
    expect(within(dialog).queryByLabelText("Closure result")).toBeNull()
    expect(within(dialog).queryByLabelText("Closure note")).toBeNull()
    await user.click(within(dialog).getByRole("button", { name: "No" }))
    expect(closeStockVerification).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Close count" }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Yes" }))
    await waitFor(() =>
      expect(closeStockVerification).toHaveBeenCalledWith("v1", "matched", ""),
    )
  })

  it("records a remaining difference and a found product when the count is closed", async () => {
    const user = userEvent.setup()
    server.photo = true
    server.lines = [
      {
        ...row("A-01", "TEA", 5),
        counted_cases: 4,
        recount_cases: 4,
        variance_reason_code: "other",
        reviewed_at: "2026-12-31T05:00:00Z",
      },
      {
        ...row("A-03", "OIL", 0),
        counted_cases: 2,
        recount_cases: 2,
        variance_reason_code: "other",
        reviewed_at: "2026-12-31T05:00:00Z",
      },
    ]
    open("/stock-verification/v1")
    expect(await screen.findByText(/A-01, Product TEA/)).toBeTruthy()
    expect(screen.getByText(/A-03, Product OIL \(OIL\): 2 cases/)).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Close count" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("Product found")).toBeTruthy()
    expect(
      within(dialog).getByText(
        "Are you sure you want to close this stock verification? The difference in cases and any product found will be saved on this count.",
      ),
    ).toBeTruthy()
    await user.click(within(dialog).getByRole("button", { name: "Yes" }))
    await waitFor(() =>
      expect(closeStockVerification).toHaveBeenCalledWith("v1", "variance_recorded", ""),
    )
  })

  it("keeps sending blocked until the photo is attached", async () => {
    server.permissions = ["stock.count_assist", "stock.count.submit"]
    server.lines = server.lines.map((line) => ({ ...line, counted_cases: line.expected_cases }))
    open("/stock-verification/v1")
    expect(await screen.findByRole("button", { name: "Send for review" })).toBeDisabled()
  })
})

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CommissionBattaPage } from "@/features/commission-batta/CommissionBattaPage"
import type { CommissionMonth } from "@/lib/commission-batta/api"

const getCommissionMonth = vi.fn()
const listCommissionEmployees = vi.fn()

vi.mock("@/lib/commission-batta/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/commission-batta/api")>(
    "@/lib/commission-batta/api",
  )
  return {
    ...actual,
    getCommissionMonth: (...args: unknown[]) => getCommissionMonth(...args),
    listCommissionEmployees: (...args: unknown[]) => listCommissionEmployees(...args),
  }
})

vi.mock("@/features/alm/use-staff-photos", () => ({
  useStaffPhotoMap: () => new Map<string, string>(),
}))

const employeeId = "2b65414f-4f19-4493-978a-3c008991ef12"

function monthPayload(): CommissionMonth {
  return {
    year_month: "2026-12",
    can_manage: true,
    totals: {
      sales: 0,
      collection: 42,
      delivery: 0,
      overtime: 39529.15,
      batta: 775,
      negative_sales: 0,
    },
    employees: [
      {
        employee_id: employeeId,
        employee_name: "Ambady P Ajith",
        sales: 0,
        collection: 0,
        delivery: 0,
        overtime: 0,
        batta: 775,
        negative: 0,
        payable: 0,
      },
    ],
    entries: [
      {
        id: "batta-1",
        employee_id: employeeId,
        employee_name: "Ambady P Ajith",
        entry_type: "batta",
        amount: 775,
        payable_amount: 775,
        detail: "short route driver batta",
        occurred_on: "2026-12-19",
        occurred_at: null,
        party_name: "S T M",
        source_amount: 775,
        source_kind: "dispatch_batta",
        link_path: "/dispatch/b3c18d8a-e527-4604-a1b7-a60fadc34f2e",
      },
    ],
  }
}

function renderPage(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <CommissionBattaPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("Commission and batta tabs", () => {
  beforeEach(() => {
    getCommissionMonth.mockReset()
    listCommissionEmployees.mockReset()
    getCommissionMonth.mockResolvedValue(monthPayload())
    listCommissionEmployees.mockResolvedValue([
      {
        id: employeeId,
        full_name: "Ambady P Ajith",
        employee_code: "EMP-0048",
        designation: "Driver",
        photo_path: null,
      },
    ])
  })

  it("shows commission on the Commission tab and route batta on the Batta tab", async () => {
    const user = userEvent.setup()
    renderPage(`/commission-batta?emp=${employeeId}&tab=commission`)

    expect(await screen.findByRole("navigation", { name: "Commission and batta" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Commission" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Batta" })).toBeTruthy()
    expect(await screen.findByText("Audit")).toBeTruthy()
    expect(screen.getByText("₹42.00")).toBeTruthy()
    expect(screen.queryByText("Route batta for Ambady P Ajith in December 2026.")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Batta" }))

    expect(await screen.findByText("Route batta for Ambady P Ajith in December 2026.")).toBeTruthy()
    expect(screen.getByText("S T M")).toBeTruthy()
    expect(screen.getByText("short route driver batta")).toBeTruthy()
    expect(screen.queryByText("Audit")).toBeNull()
    expect(screen.getAllByText("₹775.00").length).toBeGreaterThan(0)

    await user.click(screen.getByRole("button", { name: "Commission" }))
    await waitFor(() => {
      expect(screen.getByText("Audit")).toBeTruthy()
    })
    expect(screen.queryByText("short route driver batta")).toBeNull()
  })
})

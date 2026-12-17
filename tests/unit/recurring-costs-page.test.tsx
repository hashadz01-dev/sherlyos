import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { RecurringCostsPage } from "@/features/purchasing/RecurringCostsPage"

const getRecurringCostsOverview = vi.fn()
const listRecurringCosts = vi.fn()
const saveRecurringCost = vi.fn()
const setRecurringCostStatus = vi.fn()
const recordRecurringPayment = vi.fn()

vi.mock("@/lib/purchasing/recurring-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/purchasing/recurring-api")>(
    "@/lib/purchasing/recurring-api",
  )
  return {
    ...actual,
    getRecurringCostsOverview: (...args: unknown[]) => getRecurringCostsOverview(...args),
    listRecurringCosts: (...args: unknown[]) => listRecurringCosts(...args),
    saveRecurringCost: (...args: unknown[]) => saveRecurringCost(...args),
    setRecurringCostStatus: (...args: unknown[]) => setRecurringCostStatus(...args),
    recordRecurringPayment: (...args: unknown[]) => recordRecurringPayment(...args),
  }
})

vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => undefined }))

const overview = {
  today: "2026-12-17",
  can_write: true,
  active_count: 0,
  due_count: 0,
  overdue_count: 0,
  categories: [
    { id: "cat-rent", code: "rent", name: "Rent" },
    { id: "cat-other", code: "other", name: "Other" },
  ],
  branches: [{ id: "gd-1", code: "gd_1", name: "Godown-1" }],
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RecurringCostsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  for (const mock of [
    getRecurringCostsOverview,
    listRecurringCosts,
    saveRecurringCost,
    setRecurringCostStatus,
    recordRecurringPayment,
  ]) {
    mock.mockReset()
  }
  getRecurringCostsOverview.mockResolvedValue(overview)
  listRecurringCosts.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    page_size: 25,
    today: "2026-12-17",
  })
})

describe("Recurring costs page", () => {
  it("shows an empty register and an Add button for writers", async () => {
    renderPage()
    expect(await screen.findByRole("button", { name: "Add" })).toBeInTheDocument()
    expect(await screen.findByText("No recurring costs yet")).toBeInTheDocument()
    expect(screen.queryByText("Recurring costs are not available yet")).not.toBeInTheDocument()
  })

  it("hides Add when the signed-in user can only read", async () => {
    getRecurringCostsOverview.mockResolvedValue({ ...overview, can_write: false })
    renderPage()
    expect(await screen.findByText("No recurring costs yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument()
  })

  it("saves a new recurring cost from the Add form", async () => {
    saveRecurringCost.mockResolvedValue({
      id: "rc-1",
      cost_no: "RC-0001",
      name: "Office rent",
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole("button", { name: "Add" }))
    await user.type(screen.getByLabelText("Name"), "Office rent")
    await user.type(screen.getByLabelText("Amount"), "25000.00")
    await user.selectOptions(screen.getByLabelText("Category"), "cat-rent")
    await user.type(screen.getByLabelText("Payee"), "City landlord")
    await user.click(screen.getByRole("button", { name: "Save cost" }))
    await waitFor(() =>
      expect(saveRecurringCost).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Office rent",
          amount: "25000.00",
          category_id: "cat-rent",
          payee: "City landlord",
          frequency: "monthly",
        }),
      ),
    )
  })

  it("moves next due with the start date on a new plan", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole("button", { name: "Add" }))
    fireEvent.change(screen.getByLabelText("Start date"), {
      target: { value: "2026-12-01" },
    })
    expect(screen.getByLabelText("Next due")).toHaveValue("2026-12-01")
    expect(screen.getAllByText("1 Dec 2026").length).toBeGreaterThan(0)
  })

  it("blocks save when next due is after the end date", async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole("button", { name: "Add" }))
    fireEvent.change(screen.getByLabelText("Start date"), {
      target: { value: "2026-12-01" },
    })
    fireEvent.change(screen.getByLabelText("Next due"), {
      target: { value: "2027-01-01" },
    })
    fireEvent.change(screen.getByLabelText("End date"), {
      target: { value: "2026-12-31" },
    })
    expect(
      await screen.findByText("Next due date cannot be after the end date."),
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save cost" })).toBeDisabled()
    expect(saveRecurringCost).not.toHaveBeenCalled()
  })
})

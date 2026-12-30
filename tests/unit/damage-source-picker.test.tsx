import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DamageSourcePicker } from "@/features/damage/components/DamageSourcePicker"
import { listDamageReportSources } from "@/lib/damage/api"

vi.mock("@/lib/damage/api", () => ({
  listDamageReportSources: vi.fn(),
}))

const listSources = vi.mocked(listDamageReportSources)

/** Eleven assigned dispatches so page two holds the leftover transit. */
function transitRows(page: number) {
  const all = Array.from({ length: 11 }, (_, index) => ({
    id: `d${index + 1}`,
    kind: "dispatch_consumed" as const,
    label: `DS-${String(index + 1).padStart(2, "0")}`,
    godown_id: "g1",
    dispatch_id: `d${index + 1}`,
    status: "delivered",
    lines: [],
  }))
  const start = (page - 1) * 10
  return all.slice(start, start + 10)
}

function renderTransitPicker() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <DamageSourcePicker
        scenario="transit"
        godownId="g1"
        selectedId=""
        onSelect={() => undefined}
      />
    </QueryClientProvider>,
  )
}

describe("transit source pagination", () => {
  beforeEach(() => {
    listSources.mockReset()
    listSources.mockImplementation(async (input) => {
      const page = input.page ?? 1
      return {
        total: 11,
        page,
        page_size: 10,
        items: transitRows(page),
        catalogs: {},
      }
    })
  })

  it("requests ten transits and moves the leftover dispatch to the next page", async () => {
    const user = userEvent.setup()
    renderTransitPicker()

    expect(await screen.findByRole("table", { name: "Sources" })).toBeInTheDocument()
    expect(await screen.findByText("DS-01")).toBeInTheDocument()
    expect(screen.getByText("DS-10")).toBeInTheDocument()
    expect(screen.queryByText("DS-11")).not.toBeInTheDocument()
    expect(screen.getByText("11 transits. Page 1 of 2. 10 per page.")).toBeInTheDocument()
    expect(listSources).toHaveBeenCalledWith(
      expect.objectContaining({
        scenario: "transit",
        targetGodown: "g1",
        page: 1,
        pageSize: 10,
      }),
    )

    await user.click(screen.getByRole("button", { name: "Next" }))

    await waitFor(() => {
      expect(listSources).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2, pageSize: 10 }),
      )
    })
    expect(await screen.findByText("DS-11")).toBeInTheDocument()
    expect(screen.queryByText("DS-01")).not.toBeInTheDocument()
    expect(screen.getByText("11 transits. Page 2 of 2. 10 per page.")).toBeInTheDocument()
  })
})

/** Eleven posted receipts so the unloading table pages at ten. */
function receiptRows(page: number) {
  const all = Array.from({ length: 11 }, (_, index) => ({
    id: `r${index + 1}`,
    kind: "receipt" as const,
    label: `RC-${String(index + 1).padStart(2, "0")}`,
    godown_id: "g1",
    receipt_id: `r${index + 1}`,
    supplier_name: "AVT",
    received_date: "2026-12-11",
    status: "posted",
    lines: [],
  }))
  const start = (page - 1) * 10
  return all.slice(start, start + 10)
}

describe("unloading source table pagination", () => {
  beforeEach(() => {
    listSources.mockReset()
    listSources.mockImplementation(async (input) => {
      const page = input.page ?? 1
      return {
        total: 11,
        page,
        page_size: 10,
        items: receiptRows(page),
        catalogs: {},
      }
    })
  })

  it("shows ten receipt rows and moves the leftover receipt to the next page", async () => {
    const user = userEvent.setup()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <DamageSourcePicker
          scenario="unloading"
          godownId="g1"
          selectedId=""
          onSelect={() => undefined}
        />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole("table", { name: "Sources" })).toBeInTheDocument()
    expect(screen.getByText("RC-01")).toBeInTheDocument()
    expect(screen.getByText("RC-10")).toBeInTheDocument()
    expect(screen.queryByText("RC-11")).not.toBeInTheDocument()
    expect(
      screen.getByText("11 sources. Page 1 of 2. 10 per page."),
    ).toBeInTheDocument()
    expect(listSources).toHaveBeenCalledWith(
      expect.objectContaining({
        scenario: "unloading",
        page: 1,
        pageSize: 10,
      }),
    )

    await user.click(screen.getByRole("button", { name: "Next" }))

    expect(await screen.findByText("RC-11")).toBeInTheDocument()
    expect(screen.queryByText("RC-01")).not.toBeInTheDocument()
    expect(
      screen.getByText("11 sources. Page 2 of 2. 10 per page."),
    ).toBeInTheDocument()
  })
})

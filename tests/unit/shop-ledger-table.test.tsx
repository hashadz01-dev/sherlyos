import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ShopLedgerTable } from "@/features/masters/shops/ShopLedgerTable"
import type { CollectionOrderRow, ShopCollectionDetail } from "@/lib/collections/api"

const getShopCollection = vi.fn()

vi.mock("@/lib/collections/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/collections/api")>(
    "@/lib/collections/api",
  )
  return {
    ...actual,
    getShopCollection: (...args: unknown[]) => getShopCollection(...args),
  }
})

function deliveredOrder(index: number): CollectionOrderRow {
  const serial = String(index).padStart(2, "0")
  return {
    dispatch_id: `d${serial}`,
    order_id: `o${serial}`,
    order_number: `SO-20261218-0000${serial}`,
    delivered_at: "2026-12-18T20:09:45.783701+00:00",
    delivery_date: "2026-12-21",
    invoice_note_id: `i${serial}`,
    invoice_note_number: `IN-20261218-0000${serial}`,
    invoice_status: "draft",
    amount: "2400",
    amount_available: true,
    on_ledger: true,
  }
}

function ledgerDetail(orderCount: number): ShopCollectionDetail {
  return {
    can_record: false,
    shop: {
      id: "shop-1",
      name: "STM",
      phone: null,
      address: null,
      is_active: true,
      route_name: null,
      route_list: null,
    },
    summary: {
      delivered_amount: 2400 * orderCount,
      delivered_amount_available: true,
      delivered_count: orderCount,
      missing_amount_count: 0,
      unposted_delivered_amount: 0,
      collected_amount: 0,
      ledger_balance: 2400 * orderCount,
      tab_balance: 2400 * orderCount,
      yet_to_collect: 2400 * orderCount,
      tab_cleared: false,
    },
    orders: Array.from({ length: orderCount }, (_, index) => deliveredOrder(index + 1)),
    receipts: [],
  }
}

function renderLedger() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ShopLedgerTable shopId="shop-1" />
    </QueryClientProvider>,
  )
}

describe("shop ledger table", () => {
  beforeEach(() => {
    getShopCollection.mockReset()
  })

  it("shows the full bill amount, collected amount, and shop tab", async () => {
    getShopCollection.mockResolvedValue(ledgerDetail(2))
    renderLedger()

    expect(await screen.findByText("Shop tab")).toBeInTheDocument()
    expect(screen.getByText("Yet to collect")).toBeInTheDocument()
    expect(screen.getAllByText("₹4,800.00").length).toBeGreaterThan(0)
    expect(screen.getAllByText("₹0.00").length).toBeGreaterThan(0)
    expect(screen.getByRole("table", { name: "Shop ledger" })).toBeInTheDocument()
    expect(screen.getByText("Page 1 of 1 · 2 rows · 10 per page")).toBeInTheDocument()
  })

  it("keeps ten ledger rows on the first page and the rest on the next page", async () => {
    getShopCollection.mockResolvedValue(ledgerDetail(12))
    renderLedger()

    const table = await screen.findByRole("table", { name: "Shop ledger" })
    expect(within(table).getByText("Delivered order SO-20261218-000001")).toBeInTheDocument()
    expect(within(table).getByText("Delivered order SO-20261218-000010")).toBeInTheDocument()
    expect(within(table).queryByText("Delivered order SO-20261218-000011")).not.toBeInTheDocument()
    expect(screen.getByText("Page 1 of 2 · 12 rows · 10 per page")).toBeInTheDocument()
    expect(screen.getAllByText("₹28,800.00").length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole("button", { name: "Next" }))

    expect(within(table).getByText("Delivered order SO-20261218-000011")).toBeInTheDocument()
    expect(within(table).getByText("Delivered order SO-20261218-000012")).toBeInTheDocument()
    expect(within(table).queryByText("Delivered order SO-20261218-000001")).not.toBeInTheDocument()
    expect(screen.getByText("Page 2 of 2 · 12 rows · 10 per page")).toBeInTheDocument()
  })
})

import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { StatutoryConfigPage } from "@/features/administration/statutory/StatutoryConfigPage"

const { callRpc, ownership } = vi.hoisted(() => ({
  callRpc: vi.fn(),
  ownership: { rows: [] as Record<string, unknown>[] },
}))
vi.mock("@/lib/masters/api", async (original) => ({
  ...(await original<object>()),
  callRpc,
  loadRows: async () => [],
}))
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    can: (code: string) => code === "statutory.config.prepare",
  }),
}))
vi.mock("@/components/forms/ProductSearchField", () => ({
  ProductSearchField: () => null,
}))
vi.mock("@/features/administration/statutory/GstSetup", () => ({
  GstSetup: () => null,
}))

function renderPage() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <StatutoryConfigPage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  callRpc.mockReset()
  callRpc.mockImplementation(async (name: string) =>
    name === "list_statutory_operating_ownership"
      ? ownership.rows
      : name === "assess_invoice_finalization_readiness"
        ? { ready: false, blockers: [] }
        : [],
  )
})

describe("statutory configuration page", () => {
  it("asks for the business code first and holds the seller until it exists", async () => {
    ownership.rows = []
    renderPage()
    expect(
      await screen.findByRole("button", { name: "Save business code" }),
    ).toBeEnabled()
    expect(
      screen.getByRole("button", { name: "Save seller draft" }),
    ).toBeDisabled()
  })

  it("saves the phone and bank details printed on the bill", async () => {
    ownership.rows = [
      {
        id: "o1",
        ownership_code: "SHERLYS",
        version: 1,
        status: "draft",
        effective_from: "2026-04-01",
      },
    ]
    renderPage()
    await screen.findByText("SHERLYS")
    fireEvent.change(screen.getByLabelText("Phone"), {
      target: { value: "0484 000000" },
    })
    fireEvent.change(screen.getByLabelText("Bank IFSC"), {
      target: { value: "SBIN0000001" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save seller draft" }))
    await waitFor(() =>
      expect(callRpc).toHaveBeenCalledWith(
        "upsert_statutory_seller_identity",
        expect.objectContaining({
          p_ownership_code: "SHERLYS",
          p_contact_phone: "0484 000000",
          p_bank_ifsc: "SBIN0000001",
        }),
      ),
    )
  })
})

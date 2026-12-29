import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeEach, expect, it, vi } from "vitest"
import { GstSetup } from "@/features/administration/statutory/GstSetup"
import { financialYearStart, readPastedGst } from "@/lib/statutory/gst-setup"

const { callRpc } = vi.hoisted(() => ({ callRpc: vi.fn() }))
vi.mock("@/lib/masters/api", () => ({ callRpc }))
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    can: (code: string) => code === "statutory.config.prepare",
  }),
}))

const products = [
  { id: "1", sku: "MILK-180", name: "Milk 180ml" },
  { id: "2", sku: "RICE-5", name: "Rice 5kg" },
  { id: "3", sku: "RICE-50", name: "Rice" },
  { id: "4", sku: "RICE-1", name: "Rice" },
]
const setup = {
  business_code: "SHERLYS",
  seller_ready: true,
  pricing: null,
  waiting: 0,
  products: products.map((row) => ({
    ...row,
    hsn: null,
    gst_rate: null,
    status: "missing",
  })),
  shops: [
    {
      id: "s",
      name: "True Bell",
      address: null,
      state_code: null,
      gstin: null,
      status: "missing",
    },
  ],
}

beforeEach(() => {
  callRpc.mockReset()
  callRpc.mockResolvedValue(setup)
})

it("reads rows copied from Excel and never guesses a product", () => {
  const { matched, unmatched } = readPastedGst(
    [
      "Name\tHSN\tGST",
      "MILK 180ML\t1111\t0%",
      "rice-5\t10063010\tnos\t5 %",
      "Rice\t10063010\t0",
      "Rice 5kg loose\t10063010\t0",
      "Milk 180ml\t1111\t",
    ].join("\n"),
    products,
  )
  expect(matched).toEqual([
    { id: "1", hsn: "1111", rate: "0" },
    { id: "2", hsn: "10063010", rate: "5" },
  ])
  // Headings, a name two products share, a different product, and a missing rate.
  expect(unmatched).toHaveLength(4)
})

it("starts from the financial year in Indian time", () => {
  expect(financialYearStart(new Date("2026-12-29T00:00:00Z"))).toBe(
    "2026-04-01",
  )
  expect(financialYearStart(new Date("2027-03-31T18:29:00Z"))).toBe(
    "2026-04-01",
  )
  expect(financialYearStart(new Date("2027-03-31T18:31:00Z"))).toBe(
    "2027-04-01",
  )
})

it("saves pasted products, the price answer, and the shop's state together", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GstSetup />
    </QueryClientProvider>,
  )
  fireEvent.change(await screen.findByLabelText("Pasted products"), {
    target: { value: "MILK-180\t1111\t0%" },
  })
  fireEvent.click(screen.getByText("Fill in the table"))
  expect(screen.getByLabelText("HSN of Milk 180ml")).toHaveValue("1111")
  fireEvent.click(screen.getByLabelText("No, GST is added on top"))
  fireEvent.click(screen.getByText("Set shops without a state to Kerala"))
  fireEvent.change(screen.getByLabelText("Address of True Bell"), {
    target: { value: "Thevara" },
  })
  fireEvent.change(screen.getByLabelText("Details apply from"), {
    target: { value: "2026-04-01" },
  })
  fireEvent.click(screen.getByText("Save and send to Admin"))
  await waitFor(() =>
    expect(callRpc).toHaveBeenCalledWith("save_gst_setup", {
      p_effective_from: "2026-04-01",
      p_prices_include_gst: false,
      p_products: [{ product_id: "1", hsn: "1111", gst_rate: "0" }],
      p_shops: [
        { shop_id: "s", address: "Thevara", state_code: "32", gstin: "" },
      ],
    }),
  )
})

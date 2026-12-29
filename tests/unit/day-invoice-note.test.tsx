import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ConsolidatedInvoiceNote } from "@/features/invoices/ConsolidatedInvoiceNote"
import { DayInvoiceNote } from "@/features/invoices/DayInvoiceNote"
import { listDeliveryNotes } from "@/lib/delivery-notes/api"
import { getDeliveryRun, listDeliveryRuns } from "@/lib/delivery-schedule/api"
import {
  getInvoiceNote,
  listInvoiceNotes,
  type InvoiceNoteDetail,
} from "@/lib/invoices/api"
import {
  dayInvoiceFrom,
  dayTotal,
  loadDayInvoiceNote,
} from "@/lib/invoices/day-invoice-note"
import { getTallyInvoiceReference } from "@/lib/invoices/tally-invoice"
import {
  getInvoiceTaxPreview,
  previewInvoiceTax,
} from "@/lib/invoices/tax-preview"

vi.mock("@/lib/delivery-notes/api", () => ({
  listDeliveryNotes: vi.fn(),
  getDeliveryNotes: vi.fn(),
}))
vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    can: (code: string) =>
      ["delivery_notes.issue", "invoices.review"].includes(code),
  }),
}))
vi.mock("@/lib/delivery-schedule/api", () => ({
  deliveryScheduleKeys: { crew: (date: string) => ["crew", date] },
  listRouteDayCrew: vi.fn(),
  getDeliveryRun: vi.fn(),
  listDeliveryRuns: vi.fn(),
  listDeliverySchedule: vi.fn(),
}))
vi.mock("@/lib/invoices/api", () => ({
  getInvoiceNote: vi.fn(),
  listInvoiceNotes: vi.fn(),
}))
vi.mock("@/lib/invoices/tally-invoice", () => ({
  getTallyInvoiceReference: vi.fn(),
}))
vi.mock("@/lib/invoices/tax-preview", () => ({
  getInvoiceTaxPreview: vi.fn(),
  previewInvoiceTax: vi.fn(),
}))

const note = (id: string, status = "reviewed") =>
  ({
    id: `in-${id}`,
    note_number: `IN-${id}`,
    order_id: id,
    order_number: `SO-${id}`,
    status,
    as_of_date: "2026-12-27",
    billed_cases: 5,
    billed_quantity: 216,
    grand_total: "2520.00",
    shop: { name: `Shop ${id}`, address: "Thevara, Kochi 682013" },
    company: {},
    lines: [
      {
        id: `${id}-1`,
        product_name: "Milk",
        product_sku: "MILK",
        shipped_cases: 2,
        billed_quantity: "72.0000",
        billing_unit: "nos",
        unit_amount: "15.00",
        line_amount: "1080.00",
      },
      {
        id: `${id}-2`,
        product_name: "Powder",
        product_sku: "POWDER",
        shipped_cases: 3,
        billed_quantity: "144.0000",
        billing_unit: "nos",
        unit_amount: "10.00",
        line_amount: "1440.00",
      },
    ],
  }) as unknown as InvoiceNoteDetail

/** Milk 0 %, powder 5 %, as the server returns it. */
const taxed = (id: string, more = {}) =>
  ({
    calculated: true,
    stale: false,
    supply_kind: "intra_state",
    pricing_treatment: "exclusive",
    taxable_value: "2520.00",
    cgst_amount: "36.00",
    sgst_amount: "36.00",
    igst_amount: "0",
    tax_amount: "72.00",
    invoice_total: "2592.00",
    lines: [
      {
        invoice_note_line_id: `${id}-1`,
        hsn_sac_code: "1111",
        cgst_rate: 0,
        sgst_rate: 0,
        taxable_value: "1080.00",
        cgst_amount: "0",
        sgst_amount: "0",
        tax_amount: "0",
      },
      {
        invoice_note_line_id: `${id}-2`,
        hsn_sac_code: "2222",
        cgst_rate: 2.5,
        sgst_rate: 2.5,
        taxable_value: "1440.00",
        cgst_amount: "36.00",
        sgst_amount: "36.00",
        tax_amount: "72.00",
      },
    ],
    ...more,
  }) as never

const delivery = (id: string, more = {}) => ({
  order_id: id,
  shop_id: `shop-${id}`,
  shop_name: `Shop ${id}`,
  delivery_note_number: `DN-${id}`,
  status: "acknowledged",
  delivery_date: "2026-12-28",
  delivery_person_id: "driver",
  delivery_person_name: "Driver",
  delivery_route_name: "Thevara",
  ...more,
})
const row = (id: string, status = "reviewed") => ({
  id: `in-${id}`,
  order_id: id,
  status,
})
const accounts = { deliveries: true, runs: false, tax: true }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getInvoiceNote).mockImplementation(async (id) =>
    note(id.replace("in-", "")),
  )
  vi.mocked(getInvoiceTaxPreview).mockResolvedValue({
    calculated: false,
  } as never)
  vi.mocked(previewInvoiceTax).mockResolvedValue({
    calculated: false,
    blockers: [{ code: "product_hsn_missing", message: "HSN missing: MILK" }],
  } as never)
  vi.mocked(getTallyInvoiceReference).mockResolvedValue(null)
  vi.mocked(listDeliveryNotes).mockResolvedValue([
    delivery("b"),
    delivery("a"),
    delivery("c"),
    delivery("voided", { status: "voided" }),
    delivery("later", { delivery_date: "2026-12-29" }),
    delivery("other", { delivery_person_id: "someone" }),
  ] as never)
  vi.mocked(listInvoiceNotes).mockResolvedValue([
    row("a"),
    row("b"),
    row("c", "cancelled"),
    row("later"),
    row("other"),
  ] as never)
})

describe("invoices on the consolidated invoice note", () => {
  it("lists the same day and driver, and names shops without an invoice", async () => {
    const day = await loadDayInvoiceNote(note("b"), accounts)
    expect(day.invoices.map((invoice) => invoice.customerName)).toEqual([
      "Shop a",
      "Shop b",
    ])
    expect(day.missing).toEqual(["Shop c"])
    expect(day).toMatchObject({
      single: false,
      date: "2026-12-28",
      driverName: "Driver",
      routes: ["Thevara"],
    })
    expect(listDeliveryRuns).not.toHaveBeenCalled()
  })

  it("follows the visit order when the run sheet can be opened", async () => {
    vi.mocked(listDeliveryRuns).mockResolvedValue([
      { id: "run", delivery_person_id: "driver", status: "sent" },
    ] as never)
    vi.mocked(getDeliveryRun).mockResolvedValue({
      notes: [
        { order_id: "a", stop_sequence: 2 },
        { order_id: "b", stop_sequence: 1 },
      ],
    } as never)
    const day = await loadDayInvoiceNote(note("a"), { ...accounts, runs: true })
    expect(day.invoices.map((invoice) => invoice.number)).toEqual([
      "IN-b",
      "IN-a",
    ])
  })

  it("asks shop by shop when the server's list is cut at 100", async () => {
    vi.mocked(listInvoiceNotes).mockImplementation(async ({ shopId }) =>
      shopId
        ? ([row(shopId.replace("shop-", ""))] as never)
        : (Array.from({ length: 100 }, (_, i) => row(`new-${i}`)) as never),
    )
    const day = await loadDayInvoiceNote(note("a"), accounts)
    expect(day.invoices).toHaveLength(3)
    expect(day.missing).toEqual([])
  })

  it("works before the Tally migration is live, but not on other errors", async () => {
    vi.mocked(getTallyInvoiceReference).mockRejectedValue(
      new Error("This module is not available on the connected database yet."),
    )
    const day = await loadDayInvoiceNote(note("a"), accounts)
    expect(day.invoices[0].number).toBe("IN-a")
    vi.mocked(getTallyInvoiceReference).mockRejectedValue(new Error("offline"))
    await expect(loadDayInvoiceNote(note("a"), accounts)).rejects.toThrow(
      "offline",
    )
  })

  it("lists the invoice alone until its delivery has a day and driver", async () => {
    vi.mocked(listDeliveryNotes).mockResolvedValue([
      delivery("a", { delivery_date: null }),
    ] as never)
    const day = await loadDayInvoiceNote(note("a"), accounts)
    expect(day.single).toBe(true)
    expect(day.invoices).toHaveLength(1)
  })
})

describe("GST on the invoice note", () => {
  it("works GST out when nobody has yet, and only then", async () => {
    vi.mocked(previewInvoiceTax).mockResolvedValue(taxed("a"))
    vi.mocked(listDeliveryNotes).mockResolvedValue([delivery("a")] as never)
    const day = await loadDayInvoiceNote(note("a"), accounts)
    expect(day.invoices[0].lines.map((l) => [l.hsn, l.gstRate])).toEqual([
      ["1111", "0 %"],
      ["2222", "5 %"],
    ])
    expect(day.invoices[0].total).toBe("2,592.00")

    vi.mocked(previewInvoiceTax).mockClear()
    vi.mocked(getInvoiceTaxPreview).mockResolvedValue(taxed("a"))
    await loadDayInvoiceNote(note("a"), accounts)
    expect(previewInvoiceTax).not.toHaveBeenCalled()
    vi.mocked(getInvoiceTaxPreview).mockResolvedValue(
      taxed("a", { stale: true }),
    )
    await loadDayInvoiceNote(note("a"), accounts)
    expect(previewInvoiceTax).toHaveBeenCalledOnce()
  })

  it("says what is missing instead of failing", async () => {
    const day = await loadDayInvoiceNote(note("a"), accounts)
    expect(day.invoices[0].gstMissing).toEqual(["HSN missing: MILK"])
    vi.mocked(getInvoiceTaxPreview).mockRejectedValue(new Error("no access"))
    const denied = await loadDayInvoiceNote(note("a"), accounts)
    expect(denied.invoices[0].gstMissing).toEqual(["GST of IN-a: no access"])
    const draft = await loadDayInvoiceNote(note("a", "submitted"), accounts)
    expect(draft.invoices[0].gstMissing[0]).toMatch(/reviewed by Accounts/)
  })

  it("shows prices without GST when they include it", () => {
    const invoice = dayInvoiceFrom(
      note("a"),
      taxed("a", {
        pricing_treatment: "inclusive",
        lines: [
          {
            invoice_note_line_id: "a-2",
            hsn_sac_code: "2222",
            cgst_rate: 2.5,
            sgst_rate: 2.5,
            taxable_value: "1371.43",
            cgst_amount: "34.29",
            sgst_amount: "34.28",
            tax_amount: "68.57",
          },
        ],
      }),
      null,
    )
    expect(invoice.lines[1]).toMatchObject({ rate: "9.52", amount: "1,371.43" })
  })
})

it("uses Tally's number and total once recorded", () => {
  const invoice = dayInvoiceFrom(note("a"), null, {
    invoice_number: "SDI/26-27/1",
    invoice_total: "2646.00",
    tax_snapshot: {
      supply_kind: "intra_state",
      tax_amount: 126,
      cgst_amount: 63,
      sgst_amount: 63,
      invoice_total: 2646,
      lines: [],
    },
  } as never)
  expect(invoice.number).toBe("SDI/26-27/1")
  expect(invoice.total).toBe("2,646.00")
  expect(invoice.adjustments).toEqual([
    { label: "CGST", amount: "63.00" },
    { label: "SGST", amount: "63.00" },
  ])
})

it("does not print a day total when one invoice has no price", () => {
  expect(dayTotal([{ total: "1,00,000.10" }, { total: "0.20" }])).toBe(100000.3)
  expect(dayTotal([{ total: "10.00" }, { total: null }])).toBeNull()
})

it("prints each shop's total and one day total", () => {
  const invoices = [
    dayInvoiceFrom(note("a"), taxed("a"), null),
    dayInvoiceFrom(note("b"), null, null),
  ]
  render(
    <ConsolidatedInvoiceNote
      seller={{ name: "Sherly's Distributors & Agents", lines: [] }}
      vehicles={["Benz (B) · KL-43-F-948"]}
      routes={["Thevara"]}
      helpers={[]}
      driverName="Driver"
      date="2026-12-28"
      invoices={invoices}
      missing={["Shop c"]}
    />,
  )
  expect(screen.getByText("2,592.00")).toBeInTheDocument()
  expect(screen.getAllByText("36.00")).toHaveLength(2)
  expect(screen.getAllByRole("table")).toHaveLength(1)
  expect(
    screen.getByText("GST not worked out yet for: Shop b"),
  ).toBeInTheDocument()
  expect(
    screen.getByRole("row", {
      name: "Day Total (2 invoices) 10 cases ₹ 5,112.00",
    }),
  ).toBeInTheDocument()
  expect(
    screen.getByText("Not included, no invoice yet: Shop c"),
  ).toBeInTheDocument()
})

it("loads the page's sheet for Accounts, who cannot read the plan", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DayInvoiceNote
          note={note("a")}
          vehicleLabel="Benz (B) · KL-43-F-948"
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByText("SALES INVOICE NOTE")).toBeInTheDocument()
  expect(screen.getAllByText("HSN missing: MILK")).toHaveLength(1)
  expect(screen.getByText("KL-43-F-948")).toBeInTheDocument()
  expect(screen.getByText("Shop b")).toBeInTheDocument()
})

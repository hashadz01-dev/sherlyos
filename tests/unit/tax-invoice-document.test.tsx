import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { InvoiceTaxDocument } from "@/features/invoices/InvoiceTaxDocument"
import type { InvoiceNoteDetail } from "@/lib/invoices/api"
import {
  INVOICE_DRAFT_WATERMARK,
  TALLY_E_INVOICE_WATERMARK,
} from "@/lib/invoices/rules"
import { buildInvoiceTaxDocumentPdf } from "@/lib/invoices/tax-invoice-pdf"
import { rupeesInWords } from "@/lib/invoices/bill-sheet"
import { buildTaxInvoiceView } from "@/lib/invoices/tax-invoice-view"
import type { TallyInvoiceReference } from "@/lib/invoices/tally-invoice"
import type { InvoiceTaxPreview } from "@/lib/invoices/tax-preview"

function line(
  id: string,
  overrides: Partial<InvoiceNoteDetail["lines"][number]> = {},
) {
  return {
    id,
    line_no: 1,
    order_line_id: "ol",
    product_id: `product-${id}`,
    lot_id: "lot",
    crate_id: "crate",
    product_sku: "KERA-COIL-500ML-PCH",
    product_name: "Kera Coconut Oil 500ml Pouch",
    shipped_cases: 1,
    billing_unit: "nos",
    billed_units_per_case: "40.0000",
    billed_quantity: "40.0000",
    unit_amount: "10.0000",
    line_amount: "400.00",
    ...overrides,
  }
}

const note: InvoiceNoteDetail = {
  id: "note-1",
  note_number: "IN-20261221-000015",
  status: "reviewed",
  version: 1,
  idempotency_key: "key",
  dispatch_id: "d1",
  dispatch_number: "DS-20261221-000011",
  order_id: "o1",
  order_number: "SO-20261221-000043",
  shop_id: "s1",
  shop: { id: "s1", name: "VARIETY", address: null },
  branch_id: "g1",
  as_of_date: "2026-12-21",
  dispatch_confirmed_at: "2026-12-21T20:00:00Z",
  currency_code: "INR",
  billed_cases: 3,
  billed_quantity: "136",
  subtotal_amount: "1360.00",
  tax_amount: "0",
  grand_total: "1360.00",
  amount_in_words: "RUPEES 1360 ONLY",
  remarks: null,
  watermark: INVOICE_DRAFT_WATERMARK,
  legal_issuance_blocked: true,
  has_legal_seal: false,
  company: {
    ready: true,
    legal_name: "Sherly's Distributors & Agents",
    registered_address: "20/191, Kochupally Road, Thoppumpady\nKochi 682 005",
    tax_id: "32ADUPT5554F1Z4",
  },
  statutory: {
    ready: false,
    legal_issuance_blocked: true,
    currency_code: "INR",
    blockers: [],
  },
  submitted_at: null,
  reviewed_at: null,
  cancelled_at: null,
  cancellation_reason: null,
  created_at: "2026-12-21T07:00:00Z",
  lines: [
    line("a"),
    line("b", {
      product_name: "Kera Coconut Milk Powder 100g",
      product_sku: "KERA-CMPOW-100G",
      shipped_cases: 2,
      billed_quantity: "96.0000",
      line_amount: "960.00",
    }),
  ],
  events: [],
  credit_note_candidates: [],
}

const previewLine = {
  cgst_rate: "2.50",
  sgst_rate: "2.50",
  igst_rate: "0.00",
  igst_amount: "0.00",
}
const taxPreview: InvoiceTaxPreview = {
  watermark: "",
  calculated: true,
  stale: false,
  ready: true,
  legal_issuance_blocked: true,
  supply_kind: "intra_state",
  taxable_value: "1360.00",
  cgst_amount: "67.60",
  sgst_amount: "67.60",
  igst_amount: "0.00",
  tax_amount: "135.20",
  invoice_total: "1495.20",
  // Deliberately not in note order: the server sorts these by line total.
  lines: [
    {
      ...previewLine,
      invoice_note_line_id: "b",
      product_id: "product-b",
      hsn_sac_code: "2106",
      cgst_rate: "6.00",
      sgst_rate: "6.00",
      taxable_value: "960.00",
      cgst_amount: "57.60",
      sgst_amount: "57.60",
      tax_amount: "115.20",
      line_total: "1075.20",
    },
    {
      ...previewLine,
      invoice_note_line_id: "a",
      product_id: "product-a",
      hsn_sac_code: "1513",
      taxable_value: "400.00",
      cgst_amount: "10.00",
      sgst_amount: "10.00",
      tax_amount: "20.00",
      line_total: "420.00",
    },
  ],
}

const zeroRated: InvoiceTaxPreview = {
  ...taxPreview,
  supply_kind: "intra_state",
  cgst_amount: "0.00",
  sgst_amount: "0.00",
  tax_amount: "0.00",
  invoice_total: "1360.00",
  lines: taxPreview.lines?.map((row) => ({
    ...row,
    cgst_rate: "0.00",
    sgst_rate: "0.00",
    cgst_amount: "0.00",
    sgst_amount: "0.00",
    tax_amount: "0.00",
    line_total: row.taxable_value,
  })),
}

const tally = {
  id: "t1",
  invoice_note_id: "note-1",
  invoice_number: "SDI/26-27/19656",
  invoice_date: "2026-12-22",
  invoice_total: "1495.00",
  is_e_invoice: false,
  tax_snapshot: taxPreview,
  seller_snapshot: { legal_name: "Frozen seller", bank_name: "Axis Bank" },
  shop_tax_snapshot: { billing_name: "Frozen shop" },
} as TallyInvoiceReference

describe("rupeesInWords", () => {
  it.each([
    ["1360.00", "Indian Rupees One Thousand Three Hundred Sixty Only"],
    [47900, "Indian Rupees Forty Seven Thousand Nine Hundred Only"],
    [
      "12345678.05",
      "Indian Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight And Five Paise Only",
    ],
    [0, "Indian Rupees Zero Only"],
    [0.999, "Indian Rupees One Only"],
    [undefined, "—"],
  ])("%s", (value, words) => expect(rupeesInWords(value)).toBe(words))
})

describe("tax invoice view", () => {
  it("leaves the production bill without the draft mark", () => {
    expect(buildTaxInvoiceView({ note }).watermark).toBeNull()
  })

  it("lists goods before tax, then the server's GST, then the taxed total", () => {
    const view = buildTaxInvoiceView({ note, taxPreview })
    expect(view.rows[0]).toMatchObject({
      hsn: "1513",
      gstRate: "5 %",
      shipped: "1 case",
      billed: "40 nos",
      amount: "400.00",
    })
    expect(view.rows[1].gstRate).toBe("12 %")
    expect(view.adjustments).toEqual([
      { label: "CGST", amount: "67.60" },
      { label: "SGST", amount: "67.60" },
    ])
    expect(view.totals).toMatchObject({
      shipped: "3 cases",
      billed: "136 nos",
      amount: "1,495.20",
      words:
        "Indian Rupees One Thousand Four Hundred Ninety Five And Twenty Paise Only",
    })
  })

  it("adds up GST per HSN code", () => {
    const [b, a] = taxPreview.lines!
    const view = buildTaxInvoiceView({
      note,
      taxPreview: {
        ...taxPreview,
        lines: [
          b,
          {
            ...b,
            ...a,
            hsn_sac_code: "2106",
            cgst_rate: "6.00",
            sgst_rate: "6.00",
          },
        ],
      },
    })
    expect(view.taxSummary?.rows).toEqual([
      {
        hsn: "2106",
        taxable: "1,360.00",
        taxes: [
          { rate: "6 %", amount: "67.60" },
          { rate: "6 %", amount: "67.60" },
        ],
        total: "135.20",
      },
    ])
    expect(
      buildTaxInvoiceView({ note, taxPreview }).taxSummary?.rows.map(
        (row) => row.hsn,
      ),
    ).toEqual(["1513", "2106"])
  })

  it("ignores a stale tax preview", () => {
    const view = buildTaxInvoiceView({
      note,
      taxPreview: { ...taxPreview, stale: true },
    })
    expect(view.note).toMatch(/GST has not been calculated/)
    expect(view.rows[0].gstRate).toBeNull()
    expect(view.adjustments).toEqual([])
    expect(view.totals.amount).toBe("1,360.00")
  })

  it("prints a 0% bill the way Tally does", () => {
    const view = buildTaxInvoiceView({ note, taxPreview: zeroRated })
    expect(view.rows[0].gstRate).toBe("0 %")
    expect(view.adjustments).toEqual([])
    expect(view.taxSummary?.kinds).toEqual([])
    expect(view.taxWords).toBe("NIL")
  })

  it("prints IGST alone for another state", () => {
    const view = buildTaxInvoiceView({
      note,
      taxPreview: {
        ...taxPreview,
        supply_kind: "inter_state",
        igst_amount: "135.20",
      },
    })
    expect(view.adjustments).toEqual([{ label: "IGST", amount: "135.20" }])
  })
})

describe("bill with a Tally invoice number", () => {
  it("prints Tally's number, date, and rounded total without the draft mark", () => {
    const view = buildTaxInvoiceView({ note, taxPreview: null, tally })
    expect(view.watermark).toBeNull()
    expect(view.number).toBe("SDI/26-27/19656")
    expect(view.dated).toBe("22-Dec-26")
    expect(view.party.name).toBe("Frozen shop")
    expect(view.adjustments.at(-1)).toEqual({
      label: "Round Off",
      amount: "-0.20",
    })
    expect(view.totals).toMatchObject({
      amount: "1,495.00",
      words: "Indian Rupees One Thousand Four Hundred Ninety Five Only",
    })
  })

  it("keeps an e-invoice marked as a reference copy", () => {
    const view = buildTaxInvoiceView({
      note,
      tally: { ...tally, is_e_invoice: true },
    })
    expect(view.watermark).toBe(TALLY_E_INVOICE_WATERMARK)
  })
})

describe("tax invoice document", () => {
  it("adds a transporter copy and the bank's payment QR", () => {
    render(
      <InvoiceTaxDocument
        note={note}
        tally={tally}
        billDetails={{
          bank_branch: "THOPPUMPADY",
          payment_qr: "upi://pay?pa=test@bank",
        }}
      />,
    )
    expect(screen.getByText("(ORIGINAL FOR RECIPIENT)")).toBeInTheDocument()
    expect(screen.getByText("(DUPLICATE FOR TRANSPORTER)")).toBeInTheDocument()
    expect(
      screen.getAllByRole("img", { name: "Payment QR code" }),
    ).toHaveLength(2)
    expect(screen.queryByText(INVOICE_DRAFT_WATERMARK)).not.toBeInTheDocument()
  })

  it("prints the tax invoice without the draft mark, and leaves the number blank until Tally issues one", () => {
    render(<InvoiceTaxDocument note={note} />)
    const original = within(screen.getAllByRole("article")[0])
    expect(original.getByText("TAX INVOICE")).toBeInTheDocument()
    expect(original.getByText("SO-20261221-000043")).toBeInTheDocument()
    expect(original.queryByText("IN-20261221-000015")).not.toBeInTheDocument()
    expect(screen.queryByText(INVOICE_DRAFT_WATERMARK)).not.toBeInTheDocument()
    expect(screen.queryByText(/NOT A TAX INVOICE/)).not.toBeInTheDocument()
    expect(
      original.getByText(/GST has not been calculated/),
    ).toBeInTheDocument()
    expect(
      original.getByRole("img", { name: "Payment QR code" }),
    ).toBeInTheDocument()
  })

  it("builds two copies, each paged for a long bill", () => {
    const lines = Array.from({ length: 60 }, (_, index) => line(`l${index}`))
    const pages = (value: InvoiceNoteDetail) =>
      new TextDecoder("latin1")
        .decode(buildInvoiceTaxDocumentPdf({ note: value }))
        .match(/\/Type \/Page\b(?!s)/g)?.length
    expect(pages(note)).toBe(2)
    expect(pages({ ...note, lines })).toBeGreaterThan(3)
    const pdf = new TextDecoder("latin1").decode(
      buildInvoiceTaxDocumentPdf({ note }),
    )
    expect(pdf).not.toContain("NOT A TAX INVOICE")
    expect(pdf).not.toContain("DRAFT INVOICE")
  })
})

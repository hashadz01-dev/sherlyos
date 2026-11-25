import { describe, expect, it } from "vitest"
import { formatInr } from "@/lib/invoices/rules"
import { parseShopStatement, type ShopStatementPayload } from "@/lib/shops/api"
import {
  SHOP_STATEMENT_PERMISSION,
  billedMoney,
  dedupeStatementEntries,
  invoiceNoteParticulars,
  shopStatementFlagsUnchanged,
  summarizeStatement,
  unavailableMoney,
  type ShopStatementEntry,
} from "@/lib/shops/rules"
import { shopStatementPdfFilename } from "@/lib/shops/statement-pdf"

function entry(
  overrides: Partial<ShopStatementEntry> &
    Pick<ShopStatementEntry, "sourceType" | "sourceId" | "transactionDate" | "referenceNumber">,
): ShopStatementEntry {
  return {
    id: `${overrides.sourceType}:${overrides.sourceId}`,
    particulars: invoiceNoteParticulars(),
    billAmount: billedMoney("100"),
    amountReceived: unavailableMoney(),
    runningBalance: unavailableMoney(),
    acknowledgement: null,
    remarks: null,
    status: "reviewed",
    statusLabel: "Posted to shop ledger",
    href: null,
    onLedger: false,
    ...overrides,
  }
}

describe("shop sales ledger statement", () => {
  it("does not treat a missing payment as zero-paid", () => {
    expect(unavailableMoney().display).toBe("Unavailable")
    expect(unavailableMoney().amount).toBeNull()
    expect(unavailableMoney().available).toBe(false)
    expect(formatInr(null)).toBe("₹0.00")
    expect(unavailableMoney().display).not.toBe(formatInr(null))
    expect(unavailableMoney().display).not.toBe(formatInr(0))
  })

  it("keeps one row per source document and preserves ledger money", () => {
    const rows = dedupeStatementEntries([
      entry({
        sourceType: "invoice_note",
        sourceId: "same",
        transactionDate: "2026-10-02",
        referenceNumber: "IN-1",
        onLedger: true,
        amountReceived: unavailableMoney(),
        runningBalance: billedMoney("100"),
      }),
      entry({
        sourceType: "invoice_note",
        sourceId: "same",
        transactionDate: "2026-10-02",
        referenceNumber: "IN-1-dup",
        amountReceived: billedMoney("10"),
      }),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.runningBalance.display).toBe(formatInr(100))
  })

  it("does not merge the same name on two shops", () => {
    const payload: ShopStatementPayload = {
      shop: { id: "s1", name: "PRIME", phone: null, address: null, is_active: true },
      watermark: "preview",
      payment_accounting: {
        available: true,
        received_available: true,
        outstanding_available: true,
        reason: "ledger live",
      },
      entries: [],
      summary: {
        invoice_note_count: 0,
        delivery_note_count: 0,
        credit_adjustment_count: 0,
        debit_note_count: 0,
        payment_receipt_count: 0,
        reviewed_note_total: null,
        submitted_note_total: null,
        draft_note_total: null,
        credit_adjustment_preview_total: null,
        debit_note_total: null,
        amount_received_total: 0,
        outstanding_total: 0,
      },
    }
    const thevara = parseShopStatement(payload)
    const thripunithura = parseShopStatement({
      ...payload,
      shop: { ...payload.shop, id: "s2" },
    })
    expect(thevara.shop.id).not.toBe(thripunithura.shop.id)
    expect(thevara.summary.outstanding.display).toBe(formatInr(0))
  })

  it("shows cash received and running balance when the ledger payload marks them available", () => {
    const view = parseShopStatement({
      shop: { id: "s1", name: "Family supermarket", phone: null, address: null, is_active: true },
      watermark: "",
      payment_accounting: {
        available: true,
        received_available: true,
        outstanding_available: true,
        reason: "Operational shop ledger",
      },
      entries: [
        {
          source_type: "invoice_note",
          source_id: "n1",
          transaction_date: "2026-10-01",
          particulars: "",
          reference_number: "IN-1",
          bill_amount: "80",
          bill_amount_available: true,
          amount_received: null,
          amount_received_available: false,
          running_balance: "80",
          running_balance_available: true,
          acknowledgement: null,
          remarks: null,
          status: "invoice_note_reviewed",
          status_label: "",
          href: "/invoices/n1",
          on_ledger: true,
        },
        {
          source_type: "payment_receipt",
          source_id: "p1",
          transaction_date: "2026-10-05",
          particulars: "Cash received (cash)",
          reference_number: "RCPT-000001",
          bill_amount: null,
          bill_amount_available: false,
          amount_received: "80",
          amount_received_available: true,
          running_balance: "0",
          running_balance_available: true,
          acknowledgement: null,
          remarks: null,
          status: "payment_receipt",
          status_label: "",
          href: null,
          on_ledger: true,
        },
      ],
      summary: {
        invoice_note_count: 1,
        delivery_note_count: 0,
        credit_adjustment_count: 0,
        debit_note_count: 0,
        payment_receipt_count: 1,
        reviewed_note_total: 80,
        submitted_note_total: null,
        draft_note_total: null,
        credit_adjustment_preview_total: null,
        debit_note_total: null,
        amount_received_total: 80,
        outstanding_total: 0,
      },
    })
    expect(view.entries[0]?.particulars).toBe(invoiceNoteParticulars())
    expect(view.entries[0]?.runningBalance.display).toBe(formatInr(80))
    expect(view.entries[1]?.amountReceived.display).toBe(formatInr(80))
    expect(view.summary.amountReceived.display).toBe(formatInr(80))
    expect(view.summary.outstanding.display).toBe(formatInr(0))
    expect(shopStatementPdfFilename(view)).toMatch(/Family-supermarket-sales-statement-preview\.pdf/)
  })

  it("includes debit notes in the shop ledger summary", () => {
    const summary = summarizeStatement([
      entry({
        sourceType: "debit_note",
        sourceId: "dn1",
        transactionDate: "2026-11-24",
        referenceNumber: "DN-1",
        particulars: "Debit note (shop return)",
        billAmount: billedMoney("40"),
        status: "issued",
        statusLabel: "Posted debit note",
        onLedger: true,
      }),
    ])
    expect(summary.debitNoteCount).toBe(1)
    expect(summary.debitNoteTotal.display).toBe(formatInr(40))
  })

  it("keeps statement permission distinct and flags unchanged", () => {
    expect(SHOP_STATEMENT_PERMISSION).toBe("shops.statement.read")
    expect(shopStatementFlagsUnchanged()).toBe(true)
  })
})

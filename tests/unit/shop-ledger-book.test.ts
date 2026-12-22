import { describe, expect, it } from "vitest"
import { buildShopLedgerRows } from "@/lib/shops/ledger-book"
import type { CollectionOrderRow, CollectionReceiptRow } from "@/lib/collections/api"

const delivered: CollectionOrderRow = {
  dispatch_id: "d1",
  order_id: "o1",
  order_number: "SO-20261218-000042",
  delivered_at: "2026-12-18T20:09:45.783701+00:00",
  delivery_date: "2026-12-21",
  invoice_note_id: "i1",
  invoice_note_number: "IN-20261218-000014",
  invoice_status: "draft",
  amount: "2400",
  amount_available: true,
  on_ledger: true,
}

const receipt: CollectionReceiptRow = {
  id: "r1",
  receipt_number: "RCPT-000003",
  payment_method: "cash",
  amount: "2400",
  received_on: "2026-12-22",
  reference_text: null,
  notes: null,
  posted_at: "2026-12-22T08:00:00+00:00",
  posted_by_name: "Test Salesperson",
}

describe("shop ledger book", () => {
  it("writes the delivered date and pending amount for a delivered order", () => {
    const rows = buildShopLedgerRows({ orders: [delivered], receipts: [] })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.deliveredDate).toBe("2026-12-19")
    expect(rows[0]).not.toHaveProperty("deliveryDate")
    expect(rows[0]?.billNo).toBe("IN-20261218-000014")
    expect(rows[0]?.billAmount).toBe("₹2,400.00")
    expect(rows[0]?.amountCollected).toBe("")
    expect(rows[0]?.amountPending).toBe("₹2,400.00")
  })

  it("writes amount collected and clears pending after cash is posted", () => {
    const rows = buildShopLedgerRows({ orders: [delivered], receipts: [receipt] })
    expect(rows).toHaveLength(2)
    expect(rows[1]?.particulars).toBe("Amount Collected (Cash)")
    expect(rows[1]?.amountCollected).toBe("₹2,400.00")
    expect(rows[1]?.amountPending).toBe("₹0.00")
    expect(rows[1]?.billAmount).toBe("")
  })

  it("names a UPI collection Amount Collected (UPI)", () => {
    const rows = buildShopLedgerRows({
      orders: [delivered],
      receipts: [{ ...receipt, payment_method: "upi" }],
    })
    expect(rows[1]?.particulars).toBe("Amount Collected (UPI)")
  })
})

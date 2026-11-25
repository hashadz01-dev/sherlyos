import { describe, expect, it } from "vitest"
import {
  canSendStatementDocument,
  dispatchStatusLabel,
  latestDispatchBySource,
  type ShopDocumentDispatch,
} from "@/lib/shops/document-send"

describe("shop document send rules", () => {
  it("allows reviewed invoice notes and issued debit notes only", () => {
    expect(canSendStatementDocument("invoice_note", "reviewed")).toBe(true)
    expect(canSendStatementDocument("invoice_note", "draft")).toBe(false)
    expect(canSendStatementDocument("debit_note", "issued")).toBe(true)
    expect(canSendStatementDocument("debit_note", "draft")).toBe(false)
    expect(canSendStatementDocument("delivery_note", "acknowledged")).toBe(false)
    expect(canSendStatementDocument("credit_adjustment", "preview")).toBe(false)
  })

  it("keeps the latest dispatch per source document", () => {
    const rows: ShopDocumentDispatch[] = [
      {
        id: "d2",
        shop_id: "s1",
        source_type: "invoice_note",
        source_id: "n1",
        channel: "email",
        status: "sent",
        recipient: "a@example.com",
        subject: "Invoice",
        reference_number: "IN-1",
        error_message: null,
        provider_message_id: "re_1",
        sent_at: "2026-11-25T10:00:00Z",
        created_at: "2026-11-25T10:00:00Z",
      },
      {
        id: "d1",
        shop_id: "s1",
        source_type: "invoice_note",
        source_id: "n1",
        channel: "email",
        status: "failed",
        recipient: "a@example.com",
        subject: "Invoice",
        reference_number: "IN-1",
        error_message: "bounce",
        provider_message_id: null,
        sent_at: null,
        created_at: "2026-11-24T10:00:00Z",
      },
    ]
    const map = latestDispatchBySource(rows)
    expect(map.get("invoice_note:n1")?.id).toBe("d2")
    expect(dispatchStatusLabel("failed")).toBe("Failed")
  })
})

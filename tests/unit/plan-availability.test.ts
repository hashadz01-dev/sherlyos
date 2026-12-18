import { describe, expect, it } from "vitest"
import {
  describePlanPackLine,
  parsePlanOrderAvailability,
  planOrderPackSummary,
} from "@/lib/delivery-notes/plan-availability"

describe("plan order availability", () => {
  it("names expired lots on a blocked coffee line", () => {
    const snapshot = parsePlanOrderAvailability({
      order_id: "ord-1",
      order_number: "SO-20261218-000042",
      can_pack: false,
      picking_operational: true,
      blocker_message:
        "SO-20261218-000042 cannot be packed. AVT-COFFEE-100G needs 2, 118 on hand, 0 eligible. Lot 3221 expired 2026-12-08 (118 cases)",
      lines: [
        {
          product_id: "p-coffee",
          sku: "AVT-COFFEE-100G",
          name: "AVT Coffee Powder 100g",
          requested_cases: 2,
          on_hand_cases: 118,
          eligible_cases: 0,
          shortfall_cases: 2,
          eligible: false,
          blockers: ["Insufficient eligible FEFO stock."],
          lots: [
            {
              manufacturer_lot_code: "3221",
              expiry_date: "2026-12-08",
              status: "available",
              cases: 118,
              expired: true,
            },
          ],
        },
      ],
    })

    expect(snapshot.can_pack).toBe(false)
    expect(planOrderPackSummary(snapshot)).toMatch(/Lot 3221 expired 2026-12-08/)
    expect(describePlanPackLine(snapshot.lines[0]!)).toMatch(/eligible 0/)
  })

  it("returns no summary when every line can pack", () => {
    const snapshot = parsePlanOrderAvailability({
      order_id: "ord-2",
      order_number: "SO-OK",
      can_pack: true,
      picking_operational: true,
      blocker_message: null,
      lines: [
        {
          product_id: "p-blend",
          sku: "AVT-CATER-BLEND-1KG",
          requested_cases: 1,
          on_hand_cases: 27,
          eligible_cases: 1,
          shortfall_cases: 0,
          eligible: true,
          blockers: [],
          lots: [],
        },
      ],
    })
    expect(planOrderPackSummary(snapshot)).toBeNull()
  })
})

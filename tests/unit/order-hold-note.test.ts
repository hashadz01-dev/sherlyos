import { describe, expect, it } from "vitest"
import { latestHoldNote } from "@/lib/orders/verification"

/** Minimal event factory; only the fields latestHoldNote reads. */
const event = (event_type: string, note: string | null, created_at: string) => ({
  event_type,
  note,
  created_at,
})

describe("latestHoldNote", () => {
  it("returns the reason while the order is held", () => {
    const events = [
      event("submitted", null, "2026-12-04T05:18:00Z"),
      event("held", "  No stock for Select 100g.  ", "2026-12-04T05:50:00Z"),
    ]
    expect(latestHoldNote("held", events)).toBe("No stock for Select 100g.")
  })

  it("uses the newest hold when an order was held more than once", () => {
    const events = [
      event("held", "First reason", "2026-12-04T05:50:00Z"),
      event("submitted", null, "2026-12-04T06:10:00Z"),
      event("held", "Second reason", "2026-12-04T06:30:00Z"),
    ]
    expect(latestHoldNote("held", events)).toBe("Second reason")
  })

  it("does not trust server ordering", () => {
    const events = [
      event("held", "Newer", "2026-12-04T06:30:00Z"),
      event("held", "Older", "2026-12-04T05:50:00Z"),
    ]
    expect(latestHoldNote("held", events)).toBe("Newer")
  })

  it("hides a stale reason once the order has moved on", () => {
    const events = [event("held", "Old reason", "2026-12-04T05:50:00Z")]
    expect(latestHoldNote("submitted", events)).toBeNull()
    expect(latestHoldNote("verified", events)).toBeNull()
  })

  it("returns null when a held order has no recorded reason", () => {
    expect(latestHoldNote("held", [event("held", "   ", "2026-12-04T05:50:00Z")])).toBeNull()
    expect(latestHoldNote("held", [])).toBeNull()
  })
})

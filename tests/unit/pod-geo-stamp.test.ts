import { describe, expect, it } from "vitest"
import { geoStampNote, planGeoStamp } from "@/features/dispatch/pod-geo-stamp"

describe("geo stamp layout", () => {
  it("keeps the address, coordinates, and time inside a 1280 by 720 photo", () => {
    const plan = planGeoStamp(1280, 720, 2)
    const top = 720 - plan.bandHeight
    // Descenders sit a little below the baseline, so the last line needs room under it.
    const lastInk = top + plan.clockY + Math.round(plan.smallSize * 0.3)

    expect(plan.detailYs).toHaveLength(2)
    expect(top + plan.headingY).toBeGreaterThan(top)
    expect(plan.placeY).toBeGreaterThan(plan.headingY)
    expect(plan.detailYs[0]).toBeGreaterThan(plan.placeY)
    expect(plan.coordsY).toBeGreaterThan(plan.detailYs[1] ?? 0)
    expect(plan.clockY).toBeGreaterThan(plan.coordsY)
    expect(top + plan.clockY).toBeLessThanOrEqual(720 - plan.pad)
    expect(lastInk).toBeLessThanOrEqual(720)
    expect(plan.bandHeight).toBeLessThan(720)
  })

  it("still fits the stamp on a short phone frame", () => {
    const plan = planGeoStamp(720, 480, 2)
    const top = 480 - plan.bandHeight
    expect(top + plan.clockY).toBeLessThan(480)
    expect(plan.bandHeight).toBeLessThanOrEqual(480)
  })

  it("writes the place, coordinates, and time as readable geo-tag text", () => {
    const note = geoStampNote(
      {
        latitude: 10.123456,
        longitude: 76.123456,
        accuracyM: 12,
        capturedAt: "2027-01-01T17:18:00.000Z",
      },
      {
        title: "Kalady, Kerala, India",
        detail: "Kaippattoor, Mekkalady Road, Kalady",
      },
      "Godown verification",
    )
    expect(note).toContain("Kalady, Kerala, India")
    expect(note).toContain("Kaippattoor, Mekkalady Road, Kalady")
    expect(note).toContain("Lat 10.123456, Long 76.123456, accuracy ±12 m")
    expect(note.length).toBeLessThanOrEqual(500)
  })
})

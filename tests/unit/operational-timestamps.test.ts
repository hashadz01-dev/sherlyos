import { describe, expect, it } from "vitest"
import { formatOperationalStamp, stampRows } from "@/lib/operations/timestamps"

describe("operational timestamps", () => {
  it("renders a dash when a stamp is not set yet", () => {
    expect(formatOperationalStamp(null)).toBe("—")
    expect(formatOperationalStamp(undefined)).toBe("—")
  })

  it("formats a set stamp for display", () => {
    const display = formatOperationalStamp("2026-11-25T10:15:30.000Z")
    expect(display).not.toBe("—")
    expect(display.length).toBeGreaterThan(8)
  })

  it("maps stamp rows with set flags", () => {
    const rows = stampRows([
      { label: "Godown dispatch time", at: "2026-11-25T10:15:30.000Z" },
      { label: "Shop delivery time", at: null },
    ])
    expect(rows[0]?.set).toBe(true)
    expect(rows[1]?.display).toBe("—")
    expect(rows[1]?.set).toBe(false)
  })
})

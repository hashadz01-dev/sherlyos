import { describe, expect, it } from "vitest"
import {
  filterOrdersForDeliveryDay,
  groupOrdersBySalesperson,
  weekdayNameFromIso,
  type PriorDayQueueOrder,
} from "@/lib/delivery-notes/prior-day"

function row(partial: Partial<PriorDayQueueOrder> & Pick<PriorDayQueueOrder, "id">): PriorDayQueueOrder {
  return {
    order_number: partial.order_number ?? `SO-${partial.id}`,
    shop_id: partial.shop_id ?? "shop-1",
    branch_id: partial.branch_id ?? null,
    status: "verified",
    verified_at: "2026-12-14T04:00:00Z",
    created_at: "2026-12-14T03:00:00Z",
    ...partial,
  }
}

describe("prior-day delivery note helpers", () => {
  it("maps ISO days to sales_routes weekday names", () => {
    // 2026-12-15 is a Monday in the calendar (UTC day arithmetic).
    expect(weekdayNameFromIso("2026-12-15")).toBe("monday")
    expect(weekdayNameFromIso("2026-12-16")).toBe("tuesday")
  })

  it("prefers due_tomorrow from the queue payload", () => {
    const rows = [
      row({ id: "a", due_tomorrow: true, route_weekday: "friday" }),
      row({ id: "b", due_tomorrow: false, route_weekday: "monday" }),
    ]
    expect(filterOrdersForDeliveryDay(rows, "2026-12-15").map((r) => r.id)).toEqual(["a"])
  })

  it("falls back to matching route_weekday when due_tomorrow is absent", () => {
    const rows = [
      row({ id: "a", route_weekday: "monday" }),
      row({ id: "b", route_weekday: "tuesday" }),
    ]
    expect(filterOrdersForDeliveryDay(rows, "2026-12-15").map((r) => r.id)).toEqual(["a"])
  })

  it("groups one DN per order under each salesperson", () => {
    const groups = groupOrdersBySalesperson([
      row({
        id: "1",
        salesperson_id: "u1",
        salesperson_name: "Test Salesperson",
      }),
      row({
        id: "2",
        salesperson_id: "u1",
        salesperson_name: "Test Salesperson",
      }),
      row({
        id: "3",
        salesperson_id: "u2",
        salesperson_name: "Other Sales",
      }),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0]?.salespersonName).toBe("Other Sales")
    expect(groups[0]?.orders).toHaveLength(1)
    expect(groups[1]?.salespersonName).toBe("Test Salesperson")
    expect(groups[1]?.orders).toHaveLength(2)
  })
})

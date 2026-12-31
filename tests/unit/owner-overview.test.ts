import { describe, expect, it } from "vitest"
import {
  beforeShiftStart,
  deliveredFullRate,
  deliveredPeriodLabel,
  deliveredValueDisplay,
  evenDayTicks,
  expiryGroupsAddUp,
  formatOwnerDay,
  generalShiftStart,
  orderFullyDelivered,
  ownerIstDay,
  ownerOrderStep,
  ownerPeriod,
  payrollNotCalculated,
  previousOwnerPeriod,
  spendBars,
  staffDayCounts,
  staffNoPunch,
} from "@/lib/reports/owner-overview"
import {
  collectedInWindow,
  deliveredInWindow,
  expiryBuckets,
  moneyChart,
} from "@/lib/reports/owner-overview-fallback"

describe("owner overview helpers", () => {
  it("keeps 1:00 AM IST on that IST day", () => {
    // 2026-12-30 19:30 UTC is 2026-12-31 01:00 IST.
    expect(ownerIstDay(new Date("2026-12-30T19:30:00.000Z"))).toBe("2026-12-31")
  })

  it("builds the previous period of equal length", () => {
    const period = ownerPeriod("30", "2026-12-31")
    expect(period.from).toBe("2026-12-02")
    expect(period.to).toBe("2026-12-31")
    expect(previousOwnerPeriod(period)).toEqual({ from: "2026-11-02", to: "2026-12-01" })
  })

  it("does not show a missing delivered amount as zero", () => {
    expect(
      deliveredValueDisplay({ amount: 0, missingPrice: 2, pricedDeliveries: 0 }),
    ).toEqual({
      text: "Not available",
      reason: "2 deliveries have no price.",
    })
    expect(
      deliveredValueDisplay({ amount: 8400, missingPrice: 1, pricedDeliveries: 1 }).text,
    ).toBe("₹8,400")
  })

  it("does not count a verified, packed, and delivered order as open", () => {
    expect(
      ownerOrderStep({
        status: "verified",
        fullyDelivered: true,
        hasException: false,
        dispatchStatuses: ["delivered"],
        pickingStatuses: ["ready_for_dispatch"],
      }),
    ).toBeNull()
  })

  it("adds expiry groups up to lot stock on hand", () => {
    expect(
      expiryGroupsAddUp({
        expired: 1,
        within_30: 2,
        days_31_60: 3,
        days_61_90: 4,
        over_90: 5,
        no_date: 6,
        lot_on_hand: 21,
      }),
    ).toBe(true)
    expect(
      expiryGroupsAddUp({
        expired: 1,
        within_30: 0,
        days_31_60: 0,
        days_61_90: 0,
        over_90: 0,
        no_date: 0,
        lot_on_hand: 2,
      }),
    ).toBe(false)
  })

  it("does not count approved leave as no punch", () => {
    expect(
      staffNoPunch({
        staff: 10,
        present: 7,
        onLeaveWithoutPunch: 2,
        attendanceExpected: true,
      }),
    ).toBe(1)
  })

  it("counts delivered value on the IST day and leaves a missing price out of the sum", () => {
    const orders = [
      {
        dispatch_id: "d1",
        order_id: "o1",
        order_number: "SO-1",
        delivered_at: "2026-12-30T19:30:00.000Z",
        delivery_date: "2026-12-31",
        invoice_note_id: null,
        invoice_note_number: null,
        invoice_status: null,
        amount: 1200,
        amount_available: true,
        on_ledger: true,
      },
      {
        dispatch_id: "d2",
        order_id: "o2",
        order_number: "SO-2",
        delivered_at: "2026-12-31T04:00:00.000Z",
        delivery_date: "2026-12-31",
        invoice_note_id: null,
        invoice_note_number: null,
        invoice_status: null,
        amount: null,
        amount_available: false,
        on_ledger: false,
      },
    ]
    expect(deliveredInWindow(orders, "2026-12-31", "2026-12-31")).toEqual({
      amount: 1200,
      missing: 1,
      priced: 1,
    })
  })

  it("builds a running money chart from receipts on each IST day", () => {
    const chart = moneyChart(
      [],
      [
        { id: "r1", amount: 100, received_on: "2026-12-30" },
        { id: "r2", amount: 40, received_on: "2026-12-31" },
      ],
      "2026-12-30",
      "2026-12-31",
    )
    expect(chart).toEqual([
      { day: "2026-12-30", delivered: 0, collected: 100 },
      { day: "2026-12-31", delivered: 0, collected: 140 },
    ])
    expect(collectedInWindow([{ id: "r1", amount: "100", received_on: "2026-12-30" }], "2026-12-30", "2026-12-30")).toBe(100)
  })

  it("groups lot expiry so the buckets add up to lot stock", () => {
    const expiry = expiryBuckets(
      [
        { quantity: 2, expiry_date: "2026-12-30" },
        { quantity: 3, expiry_date: "2027-01-10" },
        { quantity: 4, expiry_date: null },
      ],
      "2026-12-31",
    )
    expect(expiry.expired).toBe(2)
    expect(expiry.within_30).toBe(3)
    expect(expiry.no_date).toBe(4)
    expect(expiry.lot_on_hand).toBe(9)
  })

  it("keeps negative commission out of the spend bars", () => {
    expect(
      spendBars([
        { name: "Fuel", amount: 100 },
        { name: "Negative commission", amount: -40 },
      ]),
    ).toEqual([{ name: "Fuel", amount: 100 }])
  })

  it("counts a verified order with a dispatch on the road as on the road", () => {
    expect(
      orderFullyDelivered({
        dispatchStatuses: ["in_transit"],
        collectionDelivered: false,
      }),
    ).toBe(false)
    expect(
      ownerOrderStep({
        status: "verified",
        fullyDelivered: false,
        hasException: false,
        dispatchStatuses: ["in_transit"],
        pickingStatuses: ["ready_for_dispatch"],
      }),
    ).toBe(6)
  })

  it("divides delivered outcomes by every delivery outcome in the period", () => {
    expect(deliveredFullRate(["delivered", "delivered", "partial", "failed"])).toEqual({
      delivered: 2,
      outcomes: 4,
      rate: 0.5,
      reason: null,
    })
    expect(deliveredFullRate([])).toEqual({
      delivered: 0,
      outcomes: 0,
      rate: null,
      reason: "No delivery outcome in this period.",
    })
    expect(deliveredPeriodLabel(ownerPeriod("30", "2026-12-31"))).toBe("delivered in the last 30 days")
  })

  it("draws a working day with no punches as no attendance records", () => {
    expect(
      staffDayCounts({
        staff: 52,
        present: 0,
        onLeaveWithoutPunch: 0,
        attendanceExpected: true,
        punchRows: 0,
        isToday: false,
      }),
    ).toEqual({ no_punch: 0, not_in_yet: 0, no_records: 52 })
  })

  it("calls missing punches not in yet before today's shift starts", () => {
    expect(generalShiftStart(["08:30:00", "08:30:00", "09:00:00"])).toBe("08:30")
    expect(generalShiftStart([])).toBe("09:00")
    // 3:13 AM IST is 2026-12-30 21:43 UTC.
    expect(beforeShiftStart(new Date("2026-12-30T21:43:00.000Z"), "08:30", "2026-12-31")).toBe(true)
    expect(
      staffDayCounts({
        staff: 52,
        present: 1,
        onLeaveWithoutPunch: 0,
        attendanceExpected: true,
        punchRows: 1,
        isToday: true,
      }),
    ).toEqual({ no_punch: 0, not_in_yet: 51, no_records: 0 })
  })

  it("treats an open or locked payroll run as not calculated", () => {
    expect(payrollNotCalculated("open")).toBe(true)
    expect(payrollNotCalculated("locked")).toBe(true)
    expect(payrollNotCalculated("computed")).toBe(false)
  })

  it("labels chart days as 2 Dec and spaces money ticks back from the last day", () => {
    expect(formatOwnerDay("2026-12-02")).toBe("2 Dec")
    expect(evenDayTicks(["2026-12-29", "2026-12-30", "2026-12-31"], 1)).toEqual([
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ])
    expect(
      evenDayTicks(
        ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"],
        3,
      ),
    ).toEqual(["2026-12-28", "2026-12-31"])
  })
})

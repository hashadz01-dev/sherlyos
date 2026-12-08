/**
 * Unit tests for the delivery-planning rules: date maths, the run sheet "send day" and grouping.
 * Dates are fixed ISO days so the tests do not depend on the machine's time zone or clock.
 */
import { describe, expect, it } from "vitest"
import {
  addDays,
  allocationLabel,
  businessToday,
  deliveryDayProblem,
  earliestDeliveryDay,
  formatDay,
  groupByDeliveryDay,
  groupByDeliveryPerson,
  isIsoDay,
  isSunday,
  notesWaitingForRunSheet,
  runStatusLabel,
  sendDayFor,
  unscheduledRows,
} from "@/lib/delivery-schedule/rules"

describe("calendar helpers", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28")
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29")
  })

  it("recognises real calendar days only", () => {
    expect(isIsoDay("2026-12-08")).toBe(true)
    expect(isIsoDay("2026-02-30")).toBe(false)
    expect(isIsoDay("08/12/2026")).toBe(false)
    expect(isIsoDay("")).toBe(false)
    expect(isIsoDay(null)).toBe(false)
  })

  it("knows Sundays", () => {
    expect(isSunday("2026-12-06")).toBe(true)
    expect(isSunday("2026-12-07")).toBe(false)
  })

  it("formats a day without shifting it through a time zone", () => {
    expect(formatDay("2026-12-08")).toBe("Tue 8 Dec 2026")
    expect(formatDay(null)).toBe("—")
    expect(formatDay("not-a-date")).toBe("not-a-date")
  })

  it("reads today in the business time zone", () => {
    // 20:00 UTC on 3 Dec is already 01:30 on 4 Dec in India.
    expect(businessToday(new Date("2026-12-03T20:00:00Z"))).toBe("2026-12-04")
    expect(earliestDeliveryDay(new Date("2026-12-03T20:00:00Z"))).toBe("2026-12-05")
  })
})

describe("sendDayFor", () => {
  it("sends the day before delivery", () => {
    // Tuesday delivery → Monday send.
    expect(sendDayFor("2026-12-08")).toBe("2026-12-07")
    // Saturday delivery → Friday send.
    expect(sendDayFor("2026-12-12")).toBe("2026-12-11")
  })

  it("sends a Monday delivery on the Saturday before, because Sunday is not worked", () => {
    expect(sendDayFor("2026-12-07")).toBe("2026-12-05")
  })
})

describe("deliveryDayProblem", () => {
  // Friday 4 Dec 2026, 10:00 in India.
  const now = new Date("2026-12-04T04:30:00Z")

  it("accepts tomorrow and later working days", () => {
    expect(deliveryDayProblem("2026-12-05", now)).toBeNull()
    expect(deliveryDayProblem("2026-12-08", now)).toBeNull()
  })

  it("rejects today and the past", () => {
    expect(deliveryDayProblem("2026-12-04", now)).toBe("Delivery must be tomorrow or later.")
    expect(deliveryDayProblem("2026-12-01", now)).toBe("Delivery must be tomorrow or later.")
  })

  it("rejects Sundays", () => {
    expect(deliveryDayProblem("2026-12-06", now)).toBe("No deliveries run on Sunday.")
  })

  it("rejects empty and malformed input", () => {
    expect(deliveryDayProblem("", now)).toBe("Choose a delivery date.")
    expect(deliveryDayProblem("2026-13-01", now)).toBe("Enter a valid delivery date.")
  })
})

describe("grouping", () => {
  const rows = [
    { id: "a", delivery_date: "2026-12-09", delivery_person_id: "p1", run_id: null },
    { id: "b", delivery_date: null, delivery_person_id: null, run_id: null },
    { id: "c", delivery_date: "2026-12-08", delivery_person_id: "p2", run_id: "r1" },
    { id: "d", delivery_date: "2026-12-09", delivery_person_id: "p2", run_id: "r2" },
  ]

  it("separates notes that still need a date", () => {
    expect(unscheduledRows(rows).map((row) => row.id)).toEqual(["b"])
  })

  it("groups scheduled notes by day, earliest first", () => {
    const groups = groupByDeliveryDay(rows)
    expect(groups.map((group) => group.date)).toEqual(["2026-12-08", "2026-12-09"])
    expect(groups[1].rows.map((row) => row.id)).toEqual(["a", "d"])
  })

  it("counts notes that are not on a run sheet yet", () => {
    expect(notesWaitingForRunSheet(rows)).toBe(1)
  })

  it("splits a day into delivery-person buckets", () => {
    const buckets = groupByDeliveryPerson([
      {
        delivery_date: "2026-12-09",
        delivery_person_id: "p1",
        delivery_person_name: "Liji",
      },
      {
        delivery_date: "2026-12-09",
        delivery_person_id: "p2",
        delivery_person_name: "Tom",
      },
      {
        delivery_date: "2026-12-09",
        delivery_person_id: "p1",
        delivery_person_name: "Liji",
      },
    ])
    expect(buckets.map((bucket) => [bucket.personName, bucket.rows.length])).toEqual([
      ["Liji", 2],
      ["Tom", 1],
    ])
  })
})

describe("labels", () => {
  it("uses plain words for run sheet and stock hold states", () => {
    expect(runStatusLabel("draft")).toBe("Not sent yet")
    expect(runStatusLabel("sent")).toBe("With Godown Manager")
    expect(allocationLabel("blocked")).toBe("Needs attention")
  })
})

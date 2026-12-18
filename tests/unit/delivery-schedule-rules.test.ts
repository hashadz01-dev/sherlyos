/**
 * Unit tests for the delivery-planning rules: date maths, the run sheet "send day" and grouping.
 * Dates are fixed ISO days so the tests do not depend on the machine's time zone or clock.
 */
import { describe, expect, it } from "vitest"
import {
  addDays,
  allocationLabel,
  beakerFillRatio,
  businessToday,
  deliveryDayProblem,
  earliestDeliveryDay,
  formatDay,
  groupByDeliveryDay,
  groupByDeliveryPerson,
  isIsoDay,
  isSunday,
  nextWeekdayOnOrAfter,
  notesWaitingForRunSheet,
  packingActionLabel,
  planningBeakerWeek,
  calendarWeekContaining,
  cutoffUrgency,
  planningRouteBeakerBoard,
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

  it("names the next packing step on an accepted run sheet", () => {
    expect(packingActionLabel("allocated")).toBe("Start packing")
    expect(packingActionLabel("picking")).toBe("Continue packing")
    expect(packingActionLabel("picked")).toBe("Finish packing")
  })
})

describe("calendarWeekContaining", () => {
  it("returns Mon–Sun in order for a mid-week anchor", () => {
    // Wednesday 16 Dec 2026 → week Mon 14 … Sun 20.
    expect(calendarWeekContaining("2026-12-16")).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ])
  })

  it("keeps Sunday inside the week that started the previous Monday", () => {
    expect(calendarWeekContaining("2026-12-20")[0]).toBe("2026-12-14")
  })
})

describe("cutoffUrgency", () => {
  it("marks a past send deadline as overdue", () => {
    const result = cutoffUrgency(
      "2026-12-08",
      new Date("2026-12-10T10:00:00+05:30"),
    )
    expect(result.urgency).toBe("overdue")
    expect(result.sendDay).toBe("2026-12-07")
  })
})

describe("planningBeakerWeek", () => {
  // Friday 4 Dec 2026 → earliest delivery is Saturday 5 Dec.
  const now = new Date("2026-12-04T04:30:00Z")

  it("finds the next matching weekday on or after a day", () => {
    expect(nextWeekdayOnOrAfter("2026-12-05", 1)).toBe("2026-12-07") // Monday
    expect(nextWeekdayOnOrAfter("2026-12-05", 6)).toBe("2026-12-05") // Saturday
    expect(nextWeekdayOnOrAfter("2026-12-05", 0)).toBe("2026-12-06") // Sunday
  })

  it("builds Mon–Sun columns with Sunday closed", () => {
    const columns = planningBeakerWeek(
      [
        {
          delivery_date: "2026-12-05",
          delivery_person_id: "p1",
        },
        {
          delivery_date: "2026-12-08",
          delivery_person_id: "p2",
        },
      ],
      now,
    )
    expect(columns.map((column) => column.key)).toEqual([
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ])
    expect(columns.find((column) => column.key === "saturday")?.rows).toHaveLength(1)
    expect(columns.find((column) => column.key === "tuesday")?.date).toBe("2026-12-08")
    expect(columns.find((column) => column.key === "tuesday")?.rows).toHaveLength(1)
    const sunday = columns.find((column) => column.key === "sunday")
    expect(sunday?.closed).toBe(true)
    expect(sunday?.rows).toHaveLength(0)
  })

  it("scales beaker fill against the week peak", () => {
    expect(beakerFillRatio(0, 8)).toBe(0)
    expect(beakerFillRatio(2, 8)).toBe(0.25)
    expect(beakerFillRatio(8, 8)).toBe(1)
    expect(beakerFillRatio(1, 0)).toBe(0.25)
  })
})

describe("planningRouteBeakerBoard", () => {
  const now = new Date("2026-12-04T04:30:00Z")

  it("groups route beakers by route list and weekday like the Routes master", () => {
    const groups = planningRouteBeakerBoard({
      now,
      listOrder: ["Tom", "Liji"],
      peopleByList: { Tom: "Tom Driver", Liji: "Liji" },
      routes: [
        {
          id: "r-thevara",
          name: "Thevara",
          weekday: "monday",
          sort_order: 1,
          is_active: true,
          route_list: "Tom",
          shops: [{ id: "s1", name: "Family", visitSequence: 1 }],
        },
        {
          id: "r-vyttila",
          name: "Vyttila",
          weekday: "tuesday",
          sort_order: 2,
          is_active: true,
          route_list: "Tom",
          shops: [],
        },
        {
          id: "r-palar",
          name: "Palarivattom",
          weekday: "monday",
          sort_order: 1,
          is_active: true,
          route_list: "Liji",
          shops: [{ id: "s2", name: "YT", visitSequence: 1 }],
        },
      ],
      rows: [
        {
          delivery_date: "2026-12-07",
          delivery_person_id: "p1",
          delivery_route_id: "r-thevara",
        },
        {
          delivery_date: "2026-12-07",
          delivery_person_id: "p2",
          delivery_route_id: "r-palar",
        },
      ],
    })

    expect(groups.map((group) => group.label)).toEqual(["Tom", "Liji"])
    expect(groups[0].deliveryPersonName).toBe("Tom Driver")
    const tomMonday = groups[0].days.find((day) => day.weekdayKey === "monday")
    expect(tomMonday?.beakers.map((beaker) => beaker.routeName)).toEqual(["Thevara"])
    expect(tomMonday?.beakers[0].rows).toHaveLength(1)
    expect(tomMonday?.date).toBe("2026-12-07")
  })

  it("fills beakers from verified orders by shop route before a DN exists", () => {
    const groups = planningRouteBeakerBoard({
      now,
      listOrder: ["Arun"],
      routes: [
        {
          id: "r-chullikkal",
          name: "Chullikkal",
          weekday: "wednesday",
          sort_order: 1,
          is_active: true,
          route_list: "Arun",
          shops: [{ id: "shop-ass", name: "A S S ENT PS", visitSequence: 3 }],
        },
      ],
      rows: [],
      pendingOrders: [
        {
          id: "ord-1",
          order_number: "SO-1",
          shop_id: "shop-ass",
          shop_name: "A S S ENT PS",
          route_id: "r-chullikkal",
          route_weekday: "wednesday",
        },
      ],
    })

    const wednesday = groups[0].days.find((day) => day.weekdayKey === "wednesday")
    expect(wednesday?.beakers[0].pendingOrders).toHaveLength(1)
    expect(groups[0].orderCount).toBe(1)
  })

  it("resolves a pending order onto a route via shop membership when route_id is missing", () => {
    const groups = planningRouteBeakerBoard({
      now,
      routes: [
        {
          id: "r-nettoor",
          name: "Nettoor / Panangad",
          weekday: "wednesday",
          sort_order: 1,
          is_active: true,
          route_list: "Tom",
          shops: [{ id: "shop-x", name: "Shop X", visitSequence: 1 }],
        },
      ],
      rows: [],
      pendingOrders: [
        {
          id: "ord-2",
          order_number: "SO-2",
          shop_id: "shop-x",
          shop_name: "Shop X",
        },
      ],
    })
    expect(groups[0].days[0].beakers[0].pendingOrders.map((row) => row.order_number)).toEqual([
      "SO-2",
    ])
  })
})

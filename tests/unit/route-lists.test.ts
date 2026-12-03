import { describe, expect, it } from "vitest"
import { findNavigationItem, navigationItems } from "@/app/navigation"
import {
  NO_ROUTE_LIST_FILTER,
  buildRouteLists,
  routeListNames,
} from "@/lib/masters/route-lists"
import type { SalesRouteRow } from "@/lib/masters/shop-routes"

/** Routes as the database holds them: Arun's Chullikkal keeps sort order 14, ahead of Mahin Manoj's 15+. */
const routes: SalesRouteRow[] = [
  { id: "thevara", code: "thevara", name: "Thevara", weekday: "monday", sort_order: 1, is_active: true, route_list: "Tom" },
  { id: "market", code: "market", name: "Market", weekday: "saturday", sort_order: 13, is_active: true, route_list: "Liji" },
  { id: "ernakulam", code: "ernakulam", name: "Ernakulam", weekday: "saturday", sort_order: 12, is_active: true, route_list: "Liji" },
  { id: "chullikkal", code: "chullikkal", name: "Chullikkal", weekday: "wednesday", sort_order: 14, is_active: true, route_list: "Arun" },
  { id: "vypin", code: "mahin-vypin", name: "Vypin", weekday: "tuesday", sort_order: 16, is_active: true, route_list: "Mahin Manoj" },
  { id: "varapuzha", code: "mahin-varapuzha", name: "Varapuzha", weekday: "monday", sort_order: 15, is_active: true, route_list: "Mahin Manoj" },
  { id: "loose", code: "loose", name: "Loose route", weekday: null, sort_order: 30, is_active: true, route_list: null },
  { id: "old", code: "old", name: "Retired route", weekday: "monday", sort_order: 2, is_active: false, route_list: "Tom" },
]

const shops = [
  { id: "a", name: "Family Supermarket", is_active: true },
  { id: "b", name: "Prime", is_active: true },
  { id: "c", name: "Swathy", is_active: false },
  { id: "d", name: "Big Bro S/M", is_active: true },
  { id: "e", name: "DJ Store", is_active: true },
]

const memberships = [
  { shop_id: "b", route_id: "thevara", visit_sequence: 2 },
  { shop_id: "a", route_id: "thevara", visit_sequence: 1 },
  { shop_id: "c", route_id: "chullikkal", visit_sequence: 1 },
  { shop_id: "d", route_id: "varapuzha", visit_sequence: 4 },
  { shop_id: "e", route_id: "vypin", visit_sequence: 1 },
  // A shop the user cannot read: its membership must be skipped, not shown as a blank row.
  { shop_id: "hidden", route_id: "thevara", visit_sequence: 3 },
]

const base = { routes, shops, memberships, search: "", listFilter: "all", weekday: "all" }

describe("route list names", () => {
  it("reads Tom, Liji, Mahin Manoj, then Arun, whatever the sort order", () => {
    expect(routeListNames(routes)).toEqual(["Tom", "Liji", "Mahin Manoj", "Arun"])
  })
})

describe("Routes master grouping", () => {
  it("groups routes by route list, with routes that have no list last", () => {
    const lists = buildRouteLists(base)
    expect(lists.map((list) => list.label)).toEqual(["Tom", "Liji", "Mahin Manoj", "Arun", "No route list"])
    // The retired route is left out.
    expect(lists[0].routeCount).toBe(1)
  })

  it("lays routes out by weekday and stacks two routes on the same day", () => {
    const liji = buildRouteLists(base).find((list) => list.name === "Liji")!
    expect(liji.days.map((day) => day.label)).toEqual(["Saturday"])
    expect(liji.days[0].routes.map((route) => route.name)).toEqual(["Ernakulam", "Market"])

    const mahin = buildRouteLists(base).find((list) => list.name === "Mahin Manoj")!
    expect(mahin.days.map((day) => day.label)).toEqual(["Monday", "Tuesday"])

    const loose = buildRouteLists(base).find((list) => list.name === null)!
    expect(loose.days.map((day) => day.label)).toEqual(["Weekday unconfirmed"])
  })

  it("lists shops in visit order and skips shops the user cannot read", () => {
    const tom = buildRouteLists(base).find((list) => list.name === "Tom")!
    const route = tom.days[0].routes[0]
    expect(route.shops.map((shop) => [shop.visitSequence, shop.name])).toEqual([
      [1, "Family Supermarket"],
      [2, "Prime"],
    ])
    expect(route.totalShops).toBe(2)
  })

  it("keeps a route with no shops when not searching, and hides it when searching", () => {
    const all = buildRouteLists(base)
    expect(all.find((list) => list.name === "Liji")!.shopCount).toBe(0)
    const searched = buildRouteLists({ ...base, search: "prime" })
    expect(searched.map((list) => list.label)).toEqual(["Tom"])
    expect(searched[0].days[0].routes[0].shops.map((shop) => shop.name)).toEqual(["Prime"])
    expect(searched[0].days[0].routes[0].totalShops).toBe(2)
  })

  it("keeps every shop when the search matches the route name", () => {
    const lists = buildRouteLists({ ...base, search: "varapuzha" })
    expect(lists).toHaveLength(1)
    expect(lists[0].days[0].routes[0].shops.map((shop) => shop.name)).toEqual(["Big Bro S/M"])
    const thevara = buildRouteLists({ ...base, search: "thevara" })
    expect(thevara[0].days[0].routes[0].shops).toHaveLength(2)
  })

  it("filters by route list and weekday", () => {
    expect(buildRouteLists({ ...base, listFilter: "Arun" }).map((list) => list.label)).toEqual(["Arun"])
    expect(
      buildRouteLists({ ...base, listFilter: NO_ROUTE_LIST_FILTER }).map((list) => list.label),
    ).toEqual(["No route list"])
    const monday = buildRouteLists({ ...base, weekday: "monday" })
    expect(monday.map((list) => list.label)).toEqual(["Tom", "Mahin Manoj"])
    expect(buildRouteLists({ ...base, weekday: "unassigned" }).map((list) => list.label)).toEqual([
      "No route list",
    ])
  })
})

describe("Routes master navigation", () => {
  it("is a Master data item gated on shops.read", () => {
    const item = navigationItems.find((entry) => entry.to === "/masters/routes")
    expect(item?.group).toBe("Master data")
    expect(item?.permission).toBe("shops.read")
    expect(item?.hideInSidebar).toBeFalsy()
    expect(findNavigationItem("/masters/routes")?.title).toBe("Routes")
  })
})

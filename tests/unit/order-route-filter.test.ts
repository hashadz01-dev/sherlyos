import { describe, expect, it } from "vitest"
import type { OrderCatalogRoute, OrderShopRouteMembership } from "@/lib/orders/api"
import { resolveInitialRouteId } from "@/lib/orders/route-filter"

const routes: OrderCatalogRoute[] = [
  {
    id: "route-b",
    code: "vyttila",
    name: "Vyttila",
    sort_order: 2,
    is_active: true,
  },
  {
    id: "route-a",
    code: "thevara",
    name: "Thevara",
    sort_order: 1,
    is_active: true,
  },
]

describe("resolveInitialRouteId", () => {
  it("returns empty when no shop is selected", () => {
    expect(resolveInitialRouteId("", routes, [])).toBe("")
  })

  it("uses unassigned when the shop has no route membership", () => {
    expect(resolveInitialRouteId("shop-1", routes, [])).toBe("unassigned")
  })

  it("picks the lowest sort_order route when a shop sits on several", () => {
    const memberships: OrderShopRouteMembership[] = [
      { shop_id: "shop-1", route_id: "route-b", visit_sequence: 1 },
      { shop_id: "shop-1", route_id: "route-a", visit_sequence: 4 },
    ]
    expect(resolveInitialRouteId("shop-1", routes, memberships)).toBe("route-a")
  })
})

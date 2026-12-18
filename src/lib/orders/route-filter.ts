import type { OrderCatalogRoute, OrderShopRouteMembership } from "@/lib/orders/api"

/** Sentinel for shops that are not on any sales-visit route. */
export const UNASSIGNED_ROUTE_ID = "unassigned"

/** Prefer the lowest sort_order route when a shop sits on more than one. */
export function resolveInitialRouteId(
  shopId: string,
  routes: OrderCatalogRoute[],
  memberships: OrderShopRouteMembership[],
) {
  if (!shopId) return ""
  const matches = memberships.filter((row) => row.shop_id === shopId)
  if (matches.length === 0) return UNASSIGNED_ROUTE_ID
  const routeRank = new Map(routes.map((route) => [route.id, route.sort_order]))
  const ranked = matches.slice().sort((left, right) => {
    const leftRank = routeRank.get(left.route_id) ?? Number.MAX_SAFE_INTEGER
    const rightRank = routeRank.get(right.route_id) ?? Number.MAX_SAFE_INTEGER
    if (leftRank !== rightRank) return leftRank - rightRank
    return left.visit_sequence - right.visit_sequence
  })
  return ranked[0]?.route_id ?? ""
}

export function routeOptionLabel(route: OrderCatalogRoute) {
  const list = route.route_list?.trim()
  return list ? `${route.name} (${list})` : route.name
}

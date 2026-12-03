import { matchesSearch } from "@/lib/masters/filters"
import {
  WEEKDAYS,
  weekdayLabel,
  type SalesRouteRow,
  type ShopRouteMembership,
} from "@/lib/masters/shop-routes"

/**
 * Routes master: geographic sales-visit routes grouped by the route list (owner sheet) they came
 * from, laid out by weekday like the paper route sheets. A route list is a label only; it assigns
 * no salesperson. Pure functions so the screen and the unit tests share the same rules.
 */

/** Route lists in the order the owner reads them. Any other list follows by its first route. */
export const ROUTE_LIST_ORDER = ["Tom", "Liji", "Mahin Manoj", "Arun"] as const

/** Heading for routes that have no route list yet. */
export const NO_ROUTE_LIST_LABEL = "No route list"

/** Filter value for routes without a route list. */
export const NO_ROUTE_LIST_FILTER = "__none__"

export type RouteShop = {
  id: string
  name: string
  isActive: boolean
  visitSequence: number
}

export type RouteEntry = {
  id: string
  code: string
  name: string
  weekday: string | null
  sortOrder: number
  /** All shops on the route, before any search narrows the list. */
  totalShops: number
  /** Shops that match the current search, in visit order. */
  shops: RouteShop[]
}

export type RouteDay = {
  /** Lowercase weekday, or null for a route whose day is not confirmed. */
  weekday: string | null
  label: string
  routes: RouteEntry[]
}

export type RouteListGroup = {
  /** Null for routes with no route list. */
  name: string | null
  label: string
  routeCount: number
  shopCount: number
  days: RouteDay[]
}

type ShopLite = { id: string; name: string; is_active: boolean }

/** The distinct route lists present, in reading order, for the filter box. */
export function routeListNames(routes: SalesRouteRow[]) {
  const names = new Set<string>()
  for (const route of routes) {
    const name = route.route_list?.trim()
    if (name) names.add(name)
  }
  return [...names].sort(compareListNames(routes))
}

/** Known lists first (in ROUTE_LIST_ORDER), then others by their first route's sort order. */
function compareListNames(routes: SalesRouteRow[]) {
  const firstSort = new Map<string, number>()
  for (const route of routes) {
    const name = route.route_list?.trim()
    if (!name) continue
    firstSort.set(name, Math.min(firstSort.get(name) ?? Infinity, route.sort_order))
  }
  const rank = (name: string) => {
    const index = (ROUTE_LIST_ORDER as readonly string[]).indexOf(name)
    return index === -1 ? ROUTE_LIST_ORDER.length : index
  }
  return (left: string, right: string) =>
    rank(left) - rank(right) ||
    (firstSort.get(left) ?? 0) - (firstSort.get(right) ?? 0) ||
    left.localeCompare(right)
}

/**
 * Build the Routes master view.
 * - Search matches a shop name or a route name. A route-name match keeps every shop of that route.
 * - `listFilter` is "all", a route list name, or NO_ROUTE_LIST_FILTER.
 * - `weekday` is "all", a lowercase weekday, or "unassigned" for routes with no confirmed day.
 * Inactive routes are left out. Memberships pointing at a shop the user cannot read are skipped.
 */
export function buildRouteLists(args: {
  routes: SalesRouteRow[]
  shops: ShopLite[]
  memberships: ShopRouteMembership[]
  search: string
  listFilter: string
  weekday: string
}): RouteListGroup[] {
  const shopById = new Map(args.shops.map((shop) => [shop.id, shop]))
  const shopsByRoute = new Map<string, RouteShop[]>()
  for (const membership of args.memberships) {
    const shop = shopById.get(membership.shop_id)
    if (!shop) continue
    const list = shopsByRoute.get(membership.route_id) ?? []
    list.push({
      id: shop.id,
      name: shop.name,
      isActive: shop.is_active,
      visitSequence: membership.visit_sequence,
    })
    shopsByRoute.set(membership.route_id, list)
  }

  const searching = args.search.trim().length > 0
  const entries = new Map<string | null, RouteEntry[]>()

  for (const route of args.routes) {
    if (!route.is_active) continue
    const listName = route.route_list?.trim() || null
    if (args.listFilter === NO_ROUTE_LIST_FILTER ? listName !== null : args.listFilter !== "all" && listName !== args.listFilter) {
      continue
    }
    if (args.weekday === "unassigned" ? route.weekday !== null : args.weekday !== "all" && route.weekday !== args.weekday) {
      continue
    }

    const all = (shopsByRoute.get(route.id) ?? [])
      .slice()
      .sort((left, right) => left.visitSequence - right.visitSequence || left.name.localeCompare(right.name))
    const routeNameMatches = searching && matchesSearch(args.search, [route.name])
    const shops =
      !searching || routeNameMatches ? all : all.filter((shop) => matchesSearch(args.search, [shop.name]))
    // While searching, a route with nothing to show would only be noise.
    if (searching && shops.length === 0) continue

    const list = entries.get(listName) ?? []
    list.push({
      id: route.id,
      code: route.code,
      name: route.name,
      weekday: route.weekday,
      sortOrder: route.sort_order,
      totalShops: all.length,
      shops,
    })
    entries.set(listName, list)
  }

  const listNames = [...entries.keys()].filter((name): name is string => name !== null)
  listNames.sort(compareListNames(args.routes))
  const ordered: Array<string | null> = entries.has(null) ? [...listNames, null] : listNames

  return ordered.map((name) => {
    const routes = (entries.get(name) ?? []).sort((left, right) => left.sortOrder - right.sortOrder)
    // One column per weekday in sheet order; a day with two routes (such as Saturday) stacks them.
    const days: RouteDay[] = WEEKDAYS.flatMap((day) => {
      const dayRoutes = routes.filter((route) => route.weekday === day)
      return dayRoutes.length > 0 ? [{ weekday: day, label: weekdayLabel(day), routes: dayRoutes }] : []
    })
    const unconfirmed = routes.filter((route) => route.weekday === null)
    if (unconfirmed.length > 0) {
      days.push({ weekday: null, label: weekdayLabel(null), routes: unconfirmed })
    }
    return {
      name,
      label: name ?? NO_ROUTE_LIST_LABEL,
      routeCount: routes.length,
      shopCount: routes.reduce((sum, route) => sum + route.shops.length, 0),
      days,
    }
  })
}

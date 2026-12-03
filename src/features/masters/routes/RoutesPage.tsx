/**
 * Routes master: every geographic sales-visit route, grouped by route list (Tom, Liji, Mahin Manoj,
 * Arun) and laid out by weekday like the paper route sheets, with each route's shops in visit order.
 * Read-only. Shops are assigned to routes from the Shops screen, and a route list is only a label:
 * it assigns no salesperson.
 */
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { PageHeader } from "@/components/shared/PageHeader"
import { LoadingScreen } from "@/components/shared/LoadingState"
import { FilterSelect, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { loadRows, loadRowsIfPresent } from "@/lib/masters/api"
import {
  NO_ROUTE_LIST_FILTER,
  NO_ROUTE_LIST_LABEL,
  buildRouteLists,
  routeListNames,
} from "@/lib/masters/route-lists"
import {
  WEEKDAYS,
  weekdayLabel,
  type SalesRouteRow,
  type ShopRouteMembership,
} from "@/lib/masters/shop-routes"

type ShopLite = { id: string; name: string; is_active: boolean }

export function RoutesPage() {
  useDocumentTitle("Routes")
  const [search, setSearch] = useState("")
  const [listFilter, setListFilter] = useState("all")
  const [weekday, setWeekday] = useState("all")

  const routes = useQuery({
    queryKey: ["sales-routes", "with-lists"],
    queryFn: () =>
      loadRowsIfPresent<SalesRouteRow>(
        "sales_routes",
        "id, code, name, weekday, sort_order, is_active, route_list",
        "sort_order",
      ),
  })
  const memberships = useQuery({
    queryKey: ["shop-route-memberships"],
    queryFn: () =>
      loadRowsIfPresent<ShopRouteMembership>(
        "shop_sales_route_memberships",
        "shop_id, route_id, visit_sequence",
        "visit_sequence",
      ),
  })
  const shops = useQuery({
    queryKey: ["shops", "route-names"],
    queryFn: () => loadRows<ShopLite>("shops", "id, name, is_active", "name"),
  })

  const routeRows = routes.data
  const lists = useMemo(
    () =>
      buildRouteLists({
        routes: routeRows ?? [],
        shops: shops.data ?? [],
        memberships: memberships.data ?? [],
        search,
        listFilter,
        weekday,
      }),
    [routeRows, shops.data, memberships.data, search, listFilter, weekday],
  )
  const listNames = useMemo(() => routeListNames(routeRows ?? []), [routeRows])
  const hasUnlisted = (routeRows ?? []).some((route) => !route.route_list?.trim())

  const routeCount = lists.reduce((sum, list) => sum + list.routeCount, 0)
  const shopCount = lists.reduce((sum, list) => sum + list.shopCount, 0)

  if (routes.isLoading || shops.isLoading || memberships.isLoading) return <LoadingScreen />

  const error = routes.error ?? shops.error ?? memberships.error

  return (
    <section>
      <PageHeader
        title="Routes"
        description="Sales-visit routes grouped by route list and laid out by weekday, with each route's shops in visit order. A route list is a label only. Shops are assigned to routes from Shops."
      />
      <FilterToolbar>
        <SearchField label="Search routes or shops" value={search} onChange={setSearch} />
        <FilterSelect label="Route list" value={listFilter} onChange={setListFilter}>
          <option value="all">All route lists</option>
          {listNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {hasUnlisted ? <option value={NO_ROUTE_LIST_FILTER}>{NO_ROUTE_LIST_LABEL}</option> : null}
        </FilterSelect>
        <FilterSelect label="Weekday" value={weekday} onChange={setWeekday}>
          <option value="all">All weekdays</option>
          {WEEKDAYS.map((day) => (
            <option key={day} value={day}>
              {weekdayLabel(day)}
            </option>
          ))}
          <option value="unassigned">Unconfirmed</option>
        </FilterSelect>
      </FilterToolbar>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error.message || "Could not load routes."}
        </p>
      ) : lists.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">No routes found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            No route matches these filters in your scope.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          <p className="text-sm text-muted-foreground">
            {lists.length} route {lists.length === 1 ? "list" : "lists"} · {routeCount}{" "}
            {routeCount === 1 ? "route" : "routes"} · {shopCount} {shopCount === 1 ? "shop" : "shops"}
          </p>
          {lists.map((list) => (
            <section key={list.name ?? NO_ROUTE_LIST_FILTER} aria-label={`${list.label} routes`}>
              <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
                <h2 className="text-base font-semibold text-foreground">{list.label}</h2>
                <p className="text-xs text-muted-foreground">
                  {list.routeCount} {list.routeCount === 1 ? "route" : "routes"} · {list.shopCount}{" "}
                  {list.shopCount === 1 ? "shop" : "shops"}
                </p>
              </header>
              {/* One column per weekday, as on the paper sheets. Wide lists scroll sideways. */}
              <div className="overflow-x-auto pb-2">
                <div className="flex min-w-max items-start gap-3">
                  {list.days.map((day) => (
                    <div key={day.weekday ?? "unconfirmed"} className="w-64 shrink-0 space-y-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {day.label}
                      </h3>
                      {day.routes.map((route) => (
                        <article
                          key={route.id}
                          className="overflow-hidden rounded-lg border border-border bg-background"
                        >
                          <header className="border-b border-border bg-muted/40 px-3 py-2">
                            <p className="text-sm font-medium text-foreground">{route.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {route.shops.length === route.totalShops
                                ? `${route.totalShops} ${route.totalShops === 1 ? "shop" : "shops"}`
                                : `${route.shops.length} of ${route.totalShops} shops`}
                            </p>
                          </header>
                          {route.shops.length === 0 ? (
                            <p className="px-3 py-3 text-xs text-muted-foreground">
                              No shops on this route yet.
                            </p>
                          ) : (
                            <ol className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
                              {route.shops.map((shop) => (
                                <li
                                  key={shop.id}
                                  className="flex gap-2 px-3 py-1.5"
                                  title={shop.isActive ? undefined : "Inactive shop"}
                                >
                                  <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">
                                    {shop.visitSequence}
                                  </span>
                                  <span
                                    className={shop.isActive ? "text-foreground" : "text-muted-foreground line-through"}
                                  >
                                    {shop.name}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          )}
                        </article>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  )
}

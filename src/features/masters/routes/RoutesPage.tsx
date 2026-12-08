/**
 * Routes master: every geographic sales-visit route, grouped by route list (Tom, Liji, Mahin Manoj,
 * Arun) and laid out by weekday like the paper route sheets, with each route's shops in visit order.
 * Read-only. Shops are assigned to routes from the Shops screen, and a route list is only a label:
 * it assigns no salesperson.
 *
 * Uses a pale wash of the sidebar blues so the board still feels branded without the bright shell.
 */
import { useMemo, useState } from "react"
import { Route as RouteIcon, Search } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { cn } from "cn"
import { LoadingScreen } from "@/components/shared/LoadingState"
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

const fieldClass =
  "h-10 w-full rounded-xl border border-[#9fc3e8]/70 bg-white/70 px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-[#6ea6db] focus:bg-white focus:ring-3 focus:ring-[#6ea6db]/25"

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
    <section className="brand-board-pale relative -mx-3 overflow-hidden rounded-[1.5rem] text-foreground shadow-[0_12px_36px_rgba(14,111,196,0.08)] ring-1 ring-[#9fc3e8]/45 sm:-mx-4 md:-mx-8 md:rounded-[1.75rem]">
      <div className="relative px-4 pt-5 pb-6 sm:px-6 sm:pt-6 sm:pb-8 md:px-8">
        <header className="mb-5 flex flex-col gap-4 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="mb-3 flex size-11 items-center justify-center rounded-xl bg-[#0e6fc4]/90 text-white shadow-[inset_3px_0_0_var(--sidebar-accent-bar)]">
              <RouteIcon className="size-5" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#0a3f78] sm:text-[1.9rem]">
              Routes
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm leading-6 text-[#3d648c]">
              Sales-visit routes grouped by route list and laid out by weekday, with each route's
              shops in visit order. A route list is a label only. Shops are assigned to routes from
              Shops.
            </p>
          </div>
          <p className="shrink-0 rounded-xl bg-white/55 px-3 py-2 text-sm text-[#3d648c] ring-1 ring-[#9fc3e8]/55">
            {lists.length} route {lists.length === 1 ? "list" : "lists"} · {routeCount}{" "}
            {routeCount === 1 ? "route" : "routes"} · {shopCount}{" "}
            {shopCount === 1 ? "shop" : "shops"}
          </p>
        </header>

        <div className="mb-6 flex flex-wrap items-end gap-3">
          <label className="grid min-w-[16rem] max-w-xl flex-[1_1_16rem] gap-1.5 text-sm font-medium text-[#0a3f78]">
            <span className="leading-none">Search routes or shops</span>
            <span className="relative block">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#6b8faf]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search routes or shops"
                placeholder="Search routes or shops"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className={cn(fieldClass, "pl-9")}
              />
            </span>
          </label>
          <label className="grid w-full min-w-[12rem] gap-1.5 text-sm font-medium text-[#0a3f78] sm:w-56 sm:flex-none">
            <span className="leading-none">Route list</span>
            <select
              aria-label="Route list"
              value={listFilter}
              onChange={(event) => setListFilter(event.target.value)}
              className={fieldClass}
            >
              <option value="all">All route lists</option>
              {listNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              {hasUnlisted ? (
                <option value={NO_ROUTE_LIST_FILTER}>{NO_ROUTE_LIST_LABEL}</option>
              ) : null}
            </select>
          </label>
          <label className="grid w-full min-w-[12rem] gap-1.5 text-sm font-medium text-[#0a3f78] sm:w-56 sm:flex-none">
            <span className="leading-none">Weekday</span>
            <select
              aria-label="Weekday"
              value={weekday}
              onChange={(event) => setWeekday(event.target.value)}
              className={fieldClass}
            >
              <option value="all">All weekdays</option>
              {WEEKDAYS.map((day) => (
                <option key={day} value={day}>
                  {weekdayLabel(day)}
                </option>
              ))}
              <option value="unassigned">Unconfirmed</option>
            </select>
          </label>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-xl bg-destructive/5 px-4 py-3 text-sm text-destructive ring-1 ring-destructive/20"
          >
            {error.message || "Could not load routes."}
          </p>
        ) : lists.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#9fc3e8]/80 bg-white/45 px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#0a3f78]">No routes found</p>
            <p className="mt-1 text-sm text-[#3d648c]">
              No route matches these filters in your scope.
            </p>
          </div>
        ) : (
          <div className="space-y-8">
            {lists.map((list) => (
              <section key={list.name ?? NO_ROUTE_LIST_FILTER} aria-label={`${list.label} routes`}>
                <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-[#9fc3e8]/55 pb-2">
                  <h2 className="text-base font-semibold tracking-tight text-[#0a3f78]">
                    {list.label}
                  </h2>
                  <p className="text-xs font-medium tracking-[0.08em] text-[#5a7f9f] uppercase">
                    {list.routeCount} {list.routeCount === 1 ? "route" : "routes"} · {list.shopCount}{" "}
                    {list.shopCount === 1 ? "shop" : "shops"}
                  </p>
                </header>
                {/* One column per weekday, as on the paper sheets. Wide lists scroll sideways. */}
                <div className="brand-board-scroll overflow-x-auto pb-2">
                  <div className="flex min-w-max items-start gap-3">
                    {list.days.map((day) => (
                      <div key={day.weekday ?? "unconfirmed"} className="w-64 shrink-0 space-y-3">
                        <h3 className="px-1 text-[11px] font-semibold tracking-[0.14em] text-[#5a7f9f] uppercase">
                          {day.label}
                        </h3>
                        {day.routes.map((route) => (
                          <article
                            key={route.id}
                            className="overflow-hidden rounded-xl bg-white/75 shadow-[inset_3px_0_0_var(--sidebar-accent-bar)] ring-1 ring-[#9fc3e8]/60"
                          >
                            <header className="border-b border-[#d7e8f6] bg-[#eef6fc]/90 px-3 py-2.5">
                              <p className="text-sm font-medium text-[#0a3f78]">{route.name}</p>
                              <p className="text-xs text-[#5a7f9f]">
                                {route.shops.length === route.totalShops
                                  ? `${route.totalShops} ${route.totalShops === 1 ? "shop" : "shops"}`
                                  : `${route.shops.length} of ${route.totalShops} shops`}
                              </p>
                            </header>
                            {route.shops.length === 0 ? (
                              <p className="px-3 py-3 text-xs text-[#5a7f9f]">
                                No shops on this route yet.
                              </p>
                            ) : (
                              <ol className="brand-board-scroll max-h-96 divide-y divide-[#e4f0f9] overflow-y-auto text-sm">
                                {route.shops.map((shop) => (
                                  <li
                                    key={shop.id}
                                    className="flex gap-2 px-3 py-1.5 hover:bg-[#eef6fc]/80"
                                    title={shop.isActive ? undefined : "Inactive shop"}
                                  >
                                    <span className="w-6 shrink-0 text-right tabular-nums text-[#7a9ab8]">
                                      {shop.visitSequence}
                                    </span>
                                    <span
                                      className={
                                        shop.isActive
                                          ? "text-[#163a5c]"
                                          : "text-[#7a9ab8] line-through"
                                      }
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
      </div>
    </section>
  )
}

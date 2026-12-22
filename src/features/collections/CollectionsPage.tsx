/**
 * Collection board for route shops.
 * Salesperson and Accounts record cash against delivered orders. Admin monitors
 * collected amounts, yet-to-collect, and each shop tab.
 */
import { Fragment, useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { Banknote, CircleDollarSign, Store, Wallet } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { MetricCard } from "@/components/shared/MetricCard"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { CollectionPager } from "@/features/collections/CollectionPager"
import { FilterSelect, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  collectionKeys,
  listCollectionRoutes,
  listShopCollections,
} from "@/lib/collections/api"
import {
  COLLECTION_PAGE_SIZE,
  collectionViewLabel,
  collectionViews,
  formatCollectionMoney,
  isCollectionView,
  shopMatchesCollectionView,
  tabStatusLabel,
  type CollectionView,
} from "@/lib/collections/rules"
import { formatIstDate } from "@/lib/datetime/ist"
import { paginateRows } from "@/lib/orders/verification"

function asNumber(value: number | string | null | undefined) {
  const parsed = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

export function CollectionsPage() {
  useDocumentTitle("Collection")
  const [search, setSearch] = useState("")
  const [routeId, setRouteId] = useState("all")
  // The board lists shops that still have an amount to collect.
  const [view, setView] = useState<CollectionView>("due")
  const [expandedShopId, setExpandedShopId] = useState<string | null>(null)
  const filterKey = `${search}|${routeId}|${view}`
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 })
  const page = pageState.key === filterKey ? pageState.page : 1

  const routes = useQuery({
    queryKey: collectionKeys.routes,
    queryFn: listCollectionRoutes,
  })
  const board = useQuery({
    // Load every fully delivered shop so Collected is not dropped by the Show filter.
    queryKey: collectionKeys.list(search, routeId, "all"),
    queryFn: () => listShopCollections({ search, routeId, view: "all" }),
  })

  const shops = board.data?.shops ?? []
  const visibleShops = useMemo(
    () => shops.filter((shop) => shopMatchesCollectionView(view, shop)),
    [shops, view],
  )
  const paged = paginateRows(visibleShops, page, COLLECTION_PAGE_SIZE)
  const scopedToAssigned = board.data?.scoped_to_assigned_shops === true
  const totals = useMemo(() => {
    return shops.reduce(
      (acc, shop) => {
        if (shop.delivered_amount_available) {
          acc.delivered += asNumber(shop.delivered_amount)
        }
        acc.collected += asNumber(shop.collected_amount)
        acc.yetToCollect += asNumber(shop.yet_to_collect)
        if (asNumber(shop.yet_to_collect) > 0) acc.dueShops += 1
        return acc
      },
      { delivered: 0, collected: 0, yetToCollect: 0, dueShops: 0 },
    )
  }, [shops])

  return (
    <section className="min-w-0">
      <PageHeader
        title="Collection"
        description={
          scopedToAssigned
            ? "Your assigned route shops and the fully delivered order amounts still to collect. Orders still on the way stay off this board. Recording cash updates that shop tab and clears it when the balance reaches zero."
            : "Route shops and the fully delivered order amounts still to collect. Orders still on the way stay off this board. Recording cash updates the shop tab and clears it when the balance reaches zero."
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Delivered amount"
          icon={Store}
          hint="Delivered orders on this list"
          value={formatCollectionMoney(totals.delivered)}
          count={false}
        />
        <MetricCard
          label="Collected"
          icon={Banknote}
          hint="Cash, bank, and UPI posted"
          value={formatCollectionMoney(totals.collected)}
          count={false}
        />
        <MetricCard
          label="Yet to collect"
          icon={Wallet}
          hint="Open shop tabs"
          value={formatCollectionMoney(totals.yetToCollect)}
          count={false}
        />
        <MetricCard
          label="Shops due"
          icon={CircleDollarSign}
          hint="Shops with an open tab"
          value={totals.dueShops}
        />
      </div>

      <FilterToolbar>
        <SearchField
          label="Search shop, route, or salesperson"
          value={search}
          onChange={setSearch}
        />
        <FilterSelect label="Route" value={routeId} onChange={setRouteId}>
          <option value="all">All routes</option>
          {(routes.data ?? []).map((route) => (
            <option key={route.id} value={route.id}>
              {route.route_list ? `${route.route_list} · ${route.name}` : route.name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          label="Show"
          value={view}
          onChange={(value) => {
            if (isCollectionView(value)) setView(value)
          }}
        >
          {collectionViews.map((item) => (
            <option key={item} value={item}>
              {collectionViewLabel(item)}
            </option>
          ))}
        </FilterSelect>
      </FilterToolbar>

      {board.isLoading ? <LoadingBlock label="Loading collections" /> : null}
      {board.error ? (
        <p role="alert" className="text-sm text-destructive">
          {board.error.message}
        </p>
      ) : null}
      {!board.isLoading && !board.error && visibleShops.length === 0 ? (
        <EmptyState
          title={
            view === "due"
              ? "No shop tabs to collect"
              : view === "collected"
                ? "No collected shops"
                : "No shops in this view"
          }
          description={
            scopedToAssigned
              ? "Fully delivered orders for shops assigned to you appear here. Amounts stay blank until a selling price or invoice note exists."
              : "Fully delivered orders for shops you can collect from appear here. Amounts stay blank until a selling price or invoice note exists."
          }
        />
      ) : null}

      {visibleShops.length > 0 ? (
        <>
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Shop</th>
                  <th className="px-3 py-2 font-medium">Route</th>
                  <th className="px-3 py-2 font-medium">Delivered</th>
                  <th className="px-3 py-2 font-medium">Collected</th>
                  <th className="px-3 py-2 font-medium">Yet to collect</th>
                  <th className="px-3 py-2 font-medium">Tab</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Orders</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((shop) => {
                  const yet = asNumber(shop.yet_to_collect)
                  const expanded = expandedShopId === shop.shop_id
                  const orders = shop.orders ?? []
                  return (
                    <Fragment key={shop.shop_id}>
                      <tr className="border-b border-slate-100">
                        <td className="px-3 py-2">
                          <Link className="font-medium underline" to={`/collections/${shop.shop_id}`}>
                            {shop.shop_name}
                          </Link>
                          {shop.salesperson_names ? (
                            <p className="text-xs text-muted-foreground">{shop.salesperson_names}</p>
                          ) : null}
                        </td>
                        <td className="px-3 py-2">
                          {shop.route_list || shop.route_name
                            ? [shop.route_list, shop.route_name].filter(Boolean).join(" · ")
                            : "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {shop.delivered_count === 0
                            ? "—"
                            : formatCollectionMoney(
                                shop.delivered_amount,
                                shop.delivered_amount_available,
                              )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {formatCollectionMoney(shop.collected_amount)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {formatCollectionMoney(shop.yet_to_collect)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {formatCollectionMoney(shop.tab_balance)}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge tone={shop.tab_cleared ? "success" : yet > 0 ? "warning" : "neutral"}>
                            {tabStatusLabel(yet, shop.tab_cleared)}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setExpandedShopId(expanded ? null : shop.shop_id)
                            }
                          >
                            {expanded ? "Hide orders" : `${orders.length} delivered`}
                          </Button>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="border-b border-slate-100 bg-slate-50">
                          <td className="px-3 py-3" colSpan={8}>
                            {orders.length === 0 ? (
                              <p className="text-sm text-muted-foreground">
                                No fully delivered orders for this shop tab.
                              </p>
                            ) : (
                              <table className="min-w-full text-left text-sm">
                                <thead className="text-xs uppercase text-muted-foreground">
                                  <tr>
                                    <th className="px-2 py-1 font-medium">Order</th>
                                    <th className="px-2 py-1 font-medium">Delivered</th>
                                    <th className="px-2 py-1 font-medium">Invoice note</th>
                                    <th className="px-2 py-1 font-medium">Amount to collect</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {orders.map((order) => (
                                    <tr key={order.dispatch_id}>
                                      <td className="px-2 py-1">
                                        <Link className="underline" to={`/orders/${order.order_id}`}>
                                          {order.order_number}
                                        </Link>
                                      </td>
                                      <td className="px-2 py-1 whitespace-nowrap">
                                        {order.delivered_at ? formatIstDate(order.delivered_at) : "—"}
                                      </td>
                                      <td className="px-2 py-1">
                                        {order.invoice_note_number ?? "—"}
                                      </td>
                                      <td className="px-2 py-1 whitespace-nowrap">
                                        {formatCollectionMoney(order.amount, order.amount_available)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          <CollectionPager
            page={paged.page}
            pageSize={COLLECTION_PAGE_SIZE}
            total={paged.total}
            onPage={(next) => setPageState({ key: filterKey, page: next })}
          />
        </>
      ) : null}
    </section>
  )
}

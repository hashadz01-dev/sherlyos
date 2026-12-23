import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  sourceRefsForScenario,
  type SourceRefs,
} from "@/features/damage/utils/draft"
import {
  listDamageReportSources,
  type DamageSourceCatalogs,
  type DamageSourceItem,
} from "@/lib/damage/api"
import type { DamageScenario } from "@/lib/damage/rules"

/** Source and shop pickers stay at ten rows so a long list can be paged. */
const SOURCE_PAGE_SIZE = 10

export function DamageSourcePicker({
  scenario,
  godownId,
  selectedId,
  disabled,
  onSelect,
  onCatalogs,
  hydrateOnMatch = false,
  selectedLabel = "",
}: {
  scenario: DamageScenario
  godownId: string
  selectedId: string
  disabled?: boolean
  onSelect: (
    item: DamageSourceItem,
    catalogs: DamageSourceCatalogs,
    refs: SourceRefs,
    meta?: { hydrate?: boolean },
  ) => void
  onCatalogs?: (catalogs: DamageSourceCatalogs) => void
  /** Re-attach the saved receipt/source without wiping draft lines. */
  hydrateOnMatch?: boolean
  /** Known shop name when the selected id is off the current page (edit hydrate). */
  selectedLabel?: string
}) {
  const shopReturn = scenario === "shop_return"
  const transit = scenario === "transit"
  const pageSize = SOURCE_PAGE_SIZE
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  // Hold the last chosen shop so the selected section survives page changes.
  const [selectedShop, setSelectedShop] = useState<DamageSourceItem | null>(null)

  const sources = useQuery({
    queryKey: ["damage-sources", scenario, godownId, search, page, pageSize],
    queryFn: () =>
      listDamageReportSources({
        scenario,
        targetGodown: godownId,
        search: search.trim() || null,
        page,
        pageSize,
        // Shop list call omits target_shop so products stay empty until a shop is picked.
        targetShop: null,
      }),
    enabled: Boolean(scenario && godownId),
  })

  // Shop-return products are shop-scoped (reviewed invoices); refetch catalogs when selected.
  const shopProductCatalogs = useQuery({
    queryKey: [
      "damage-sources-shop-products",
      scenario,
      godownId,
      selectedId,
    ],
    queryFn: () =>
      listDamageReportSources({
        scenario,
        targetGodown: godownId,
        page: 1,
        pageSize: 1,
        targetShop: selectedId,
      }),
    enabled: Boolean(shopReturn && scenario && godownId && selectedId),
  })

  const items = sources.data?.items ?? []
  const catalogs = shopReturn
    ? (shopProductCatalogs.data?.catalogs ?? {})
    : (sources.data?.catalogs ?? {})
  const total = sources.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  // A godown or scenario change starts the source list on the first page.
  useEffect(() => {
    setPage(1)
  }, [scenario, godownId])

  // Keep the requested page inside the result set after a search shrinks it.
  // Skip while the next page is loading so a missing total does not snap back to page 1.
  useEffect(() => {
    if (!sources.data) return
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages, sources.data])

  useEffect(() => {
    if (shopReturn) {
      // Push sold-product whitelist (or empty while loading / no shop).
      if (shopProductCatalogs.data?.catalogs) {
        onCatalogs?.(shopProductCatalogs.data.catalogs)
      } else if (!selectedId) {
        onCatalogs?.({})
      }
      return
    }
    if (sources.data?.catalogs) onCatalogs?.(sources.data.catalogs)
  }, [
    shopReturn,
    selectedId,
    shopProductCatalogs.data,
    sources.data,
    onCatalogs,
  ])

  useEffect(() => {
    if (scenario !== "storage" || !sources.data?.items[0] || selectedId) return
    const item = sources.data.items[0]
    onSelect(
      item,
      sources.data.catalogs ?? {},
      sourceRefsForScenario("storage", item),
      { hydrate: true },
    )
  }, [scenario, sources.data, selectedId, onSelect])

  useEffect(() => {
    if (!hydrateOnMatch || !selectedId || !sources.data) return
    const item = sources.data.items.find((row) => row.id === selectedId)
    if (!item) return
    if (shopReturn) setSelectedShop(item)
    onSelect(
      item,
      sources.data.catalogs ?? {},
      sourceRefsForScenario(scenario, item),
      { hydrate: true },
    )
  }, [hydrateOnMatch, selectedId, sources.data, scenario, onSelect, shopReturn])

  // Keep selected-shop card in sync when the parent clears or swaps the id.
  useEffect(() => {
    if (!shopReturn) {
      setSelectedShop(null)
      return
    }
    if (!selectedId) {
      setSelectedShop(null)
      return
    }
    setSelectedShop((current) => {
      if (current?.id === selectedId) return current
      const onPage = items.find((row) => row.id === selectedId)
      return onPage ?? current
    })
  }, [shopReturn, selectedId, items])

  const helper = useMemo(() => {
    if (scenario === "refill_supply" || scenario === "unloading") {
      return "Posted receipts that recorded damaged carton cases at this godown."
    }
    if (scenario === "storage") {
      return "Authorized godown crates and products with on-hand carton cases."
    }
    if (scenario === "loading") {
      return "Eligible packing allocations that have not been consumed."
    }
    if (scenario === "transit") {
      return "Consumed dispatches you are authorized to report."
    }
    return "Shops this account is allowed to report. After you select a shop, products come from that shop’s reviewed invoices only."
  }, [scenario])

  function applyItem(item: DamageSourceItem) {
    if (shopReturn) setSelectedShop(item)
    // Shop-return catalogs refresh via shopProductCatalogs; pass current/empty here.
    onSelect(item, catalogs, sourceRefsForScenario(scenario, item))
  }

  if (!godownId) {
    return (
      <p className="text-sm text-muted-foreground">
        Select a godown before choosing a source.
      </p>
    )
  }

  const displaySelectedLabel =
    selectedShop?.label ||
    selectedLabel ||
    items.find((row) => row.id === selectedId)?.label ||
    ""

  return (
    <section className="grid min-w-0 max-w-full gap-3">
      <div>
        <h2 className="text-sm font-semibold">
          {shopReturn ? "Shops" : "Source"}
        </h2>
        <p className="text-xs text-muted-foreground">{helper}</p>
      </div>
      {scenario !== "storage" ? (
        <Label className="grid gap-2 text-sm font-medium">
          {shopReturn ? "Search shops" : "Search sources"}
          <Input
            value={search}
            disabled={disabled}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
          />
        </Label>
      ) : null}
      {sources.isLoading ? (
        <LoadingBlock
          label={shopReturn ? "Loading shops" : "Loading authorized sources"}
        />
      ) : null}
      {sources.error ? (
        <p role="alert" className="text-sm text-destructive">
          {sources.error.message}
        </p>
      ) : null}
      {sources.data && items.length === 0 ? (
        <EmptyState
          title={shopReturn ? "No eligible shops" : "No eligible sources"}
          description={
            shopReturn
              ? "No authorized shops match this search."
              : "No authorized source documents match this scenario and godown."
          }
        />
      ) : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl bg-card ring-1 ring-border">
          <table
            aria-label={shopReturn ? "Shops" : "Sources"}
            className="w-full min-w-[32rem] text-left text-sm"
          >
            <thead className="border-b border-border text-xs tracking-wide text-muted-foreground uppercase">
              <tr>
                <th className="w-full px-4 py-3 font-medium">
                  {shopReturn ? "Shop" : "Document"}
                </th>
                {shopReturn ? null : (
                  <>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">Detail</th>
                    <th className="px-4 py-3 font-medium whitespace-nowrap">Date</th>
                  </>
                )}
                <th className="px-4 py-3 font-medium whitespace-nowrap">Select</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const selected = selectedId === item.id
                return (
                  <tr
                    key={item.id}
                    className={`border-b border-border/70 last:border-0 ${
                      selected ? "bg-muted/50" : ""
                    }`}
                  >
                    <td className="px-4 py-3 font-medium break-words">
                      {item.label}
                    </td>
                    {shopReturn ? null : (
                      <>
                        <td className="px-4 py-3 break-words text-muted-foreground">
                          {item.supplier_name ?? item.status ?? item.kind}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                          {item.received_date ?? "—"}
                        </td>
                      </>
                    )}
                    <td className="px-4 py-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        aria-label={
                          shopReturn
                            ? `Select shop ${item.label}`
                            : `Select source ${item.label}`
                        }
                        // Storage UAT checks the selected source for this ring.
                        className={selected ? "ring-1 ring-foreground" : undefined}
                        onClick={() => applyItem(item)}
                      >
                        {selected ? "Selected" : "Select"}
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {total > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {shopReturn
              ? `${total.toLocaleString()} shops. Page ${page} of ${totalPages}. ${pageSize} per page.`
              : transit
                ? `${total.toLocaleString()} transit${total === 1 ? "" : "s"}. Page ${page} of ${totalPages}. ${pageSize} per page.`
                : `${total.toLocaleString()} source${total === 1 ? "" : "s"}. Page ${page} of ${totalPages}. ${pageSize} per page.`}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={page <= 1 || disabled}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={page >= totalPages || disabled}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {shopReturn ? (
        <section
          className="grid gap-2 rounded-2xl bg-card p-3 ring-1 ring-border"
          aria-label="Selected shop"
        >
          <h3 className="text-sm font-semibold">Selected shop</h3>
          {selectedId && displaySelectedLabel ? (
            <div>
              <p className="text-sm font-medium">{displaySelectedLabel}</p>
              <p className="text-xs text-muted-foreground">
                Damaged products for this shop are added below from reviewed
                invoices. Choosing another shop replaces this selection.
              </p>
              {shopProductCatalogs.isLoading ? (
                <p className="text-xs text-muted-foreground">
                  Loading products sold to this shop…
                </p>
              ) : null}
              {shopProductCatalogs.error ? (
                <p role="alert" className="text-sm text-destructive">
                  {shopProductCatalogs.error.message}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Select a shop above.</p>
          )}
        </section>
      ) : null}
    </section>
  )
}

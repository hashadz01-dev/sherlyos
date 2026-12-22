import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { CollectionPager } from "@/features/collections/CollectionPager"
import { collectionKeys, getShopCollection } from "@/lib/collections/api"
import {
  formatCollectionMoney,
  tabStatusLabel,
} from "@/lib/collections/rules"
import { paginateRows } from "@/lib/orders/verification"
import { buildShopLedgerRows } from "@/lib/shops/ledger-book"

/** Shop ledger tables show ten rows on each page. */
export const SHOP_LEDGER_PAGE_SIZE = 10

const LEDGER_COLUMNS = [
  "Delivered date",
  "Particulars",
  "Bill No.",
  "Bill amount",
  "Amount collected",
  "Amount pending",
] as const

const AMOUNT_COLUMNS = new Set(["Bill amount", "Amount collected", "Amount pending"])

/**
 * Shop ledger in the same table style as the rest of the app.
 * The only date column is the delivered date. Amount collected and amount
 * pending follow the shop tab. Ten rows stay on each page so the full
 * amounts and the shop tab remain on screen.
 */
export function ShopLedgerTable({
  shopId,
  showSummary = true,
}: {
  shopId: string
  showSummary?: boolean
}) {
  const collection = useQuery({
    queryKey: collectionKeys.shop(shopId),
    queryFn: () => getShopCollection(shopId),
    enabled: shopId !== "",
  })
  const [pageShopId, setPageShopId] = useState(shopId)
  const [page, setPage] = useState(1)
  // A different shop starts again on the first ledger page.
  if (shopId !== pageShopId) {
    setPageShopId(shopId)
    setPage(1)
  }

  if (collection.isLoading) return <LoadingBlock label="Loading ledger" />
  if (collection.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {collection.error.message}
      </p>
    )
  }

  const detail = collection.data
  const rows = detail ? buildShopLedgerRows(detail) : []
  const summary = detail?.summary
  const paged = paginateRows(rows, page, SHOP_LEDGER_PAGE_SIZE)
  const billTotal = summary
    ? summary.delivered_count === 0
      ? "—"
      : formatCollectionMoney(summary.delivered_amount, summary.delivered_amount_available)
    : "—"
  const collectedTotal = summary ? formatCollectionMoney(summary.collected_amount) : "—"
  const tabTotal = summary ? formatCollectionMoney(summary.tab_balance) : "—"
  const yetToCollect = Number(summary?.yet_to_collect ?? 0)

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No ledger rows yet"
        description="Fully delivered orders and cash collected for this shop appear here."
      />
    )
  }

  return (
    <div className="min-w-0">
      {showSummary && summary ? (
        <dl className="mb-4 grid gap-3 sm:grid-cols-3">
          <AmountTile label="Bill amount" value={billTotal} />
          <AmountTile label="Amount collected" value={collectedTotal} />
          <AmountTile
            label="Shop tab"
            value={tabTotal}
            hint={tabStatusLabel(
              Number.isFinite(yetToCollect) ? yetToCollect : 0,
              summary.tab_cleared,
            )}
          />
        </dl>
      ) : null}

      {/* The card holds a ten-row page so amounts stay in view without clipping. */}
      <div className="min-h-[32rem] overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
        <table aria-label="Shop ledger" className="w-full min-w-[52rem] text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-muted-foreground">
            <tr>
              {LEDGER_COLUMNS.map((heading) => (
                <th
                  key={heading}
                  className={
                    AMOUNT_COLUMNS.has(heading)
                      ? "px-3 py-3 text-right font-medium whitespace-nowrap"
                      : "px-3 py-3 font-medium whitespace-nowrap"
                  }
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((row) => (
              <tr key={row.id} className="border-b border-slate-100">
                <td className="px-3 py-3 whitespace-nowrap">{row.deliveredDate || "—"}</td>
                <td className="px-3 py-3">{row.particulars}</td>
                <td className="px-3 py-3 whitespace-nowrap">{row.billNo}</td>
                <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                  {row.billAmount || "—"}
                </td>
                <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                  {row.amountCollected || "—"}
                </td>
                <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                  {row.amountPending || "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-200 bg-slate-50 font-medium">
              <td className="px-3 py-3" colSpan={3}>
                Total
              </td>
              <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">{billTotal}</td>
              <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                {collectedTotal}
              </td>
              <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">{tabTotal}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <CollectionPager
        page={paged.page}
        pageSize={SHOP_LEDGER_PAGE_SIZE}
        total={paged.total}
        onPage={setPage}
      />
    </div>
  )
}

/** Headline amount that stays fully visible beside the shop tab. */
function AmountTile({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200/80">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium whitespace-nowrap tabular-nums">{value}</dd>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

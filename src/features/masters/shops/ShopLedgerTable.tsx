import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { collectionKeys, getShopCollection } from "@/lib/collections/api"
import { buildShopLedgerRows } from "@/lib/shops/ledger-book"

const LEDGER_COLUMNS = [
  "Delivered date",
  "Particulars",
  "Bill No.",
  "Bill amount",
  "Amount collected",
  "Amount pending",
] as const

/**
 * Shop ledger in the same table style as the rest of the app.
 * The only date column is the delivered date. Amount collected and amount
 * pending follow the shop tab.
 */
export function ShopLedgerTable({ shopId }: { shopId: string }) {
  const collection = useQuery({
    queryKey: collectionKeys.shop(shopId),
    queryFn: () => getShopCollection(shopId),
    enabled: shopId !== "",
  })

  if (collection.isLoading) return <LoadingBlock label="Loading ledger" />
  if (collection.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {collection.error.message}
      </p>
    )
  }

  const rows = collection.data ? buildShopLedgerRows(collection.data) : []

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No ledger rows yet"
        description="Fully delivered orders and cash collected for this shop appear here."
      />
    )
  }

  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
      <table aria-label="Shop ledger" className="min-w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-xs uppercase text-muted-foreground">
          <tr>
            {LEDGER_COLUMNS.map((heading) => (
              <th key={heading} className="px-3 py-2 font-medium">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100">
              <td className="px-3 py-2 whitespace-nowrap">{row.deliveredDate || "—"}</td>
              <td className="px-3 py-2">{row.particulars}</td>
              <td className="px-3 py-2 whitespace-nowrap">{row.billNo}</td>
              <td className="px-3 py-2 whitespace-nowrap">{row.billAmount || "—"}</td>
              <td className="px-3 py-2 whitespace-nowrap">{row.amountCollected || "—"}</td>
              <td className="px-3 py-2 whitespace-nowrap">{row.amountPending || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

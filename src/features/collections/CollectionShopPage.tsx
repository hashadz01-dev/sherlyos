/**
 * One shop collection tab.
 * Shows delivered orders, lets the collector record cash, and refreshes the
 * outstanding tab so a full collection can clear it.
 */
import { useState } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { CollectionPager } from "@/features/collections/CollectionPager"
import { ShopLedgerTable } from "@/features/masters/shops/ShopLedgerTable"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  collectionKeys,
  getShopCollection,
  recordShopCollection,
} from "@/lib/collections/api"
import {
  COLLECTION_PAGE_SIZE,
  collectionNeedsUpiCode,
  formatCollectionMoney,
  istToday,
  paymentMethodLabel,
  tabStatusLabel,
  type CollectionPaymentMethod,
} from "@/lib/collections/rules"
import { formatIstDate } from "@/lib/datetime/ist"
import { paginateRows } from "@/lib/orders/verification"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { notify } from "@/lib/utilities/notify"

function asNumber(value: number | string | null | undefined) {
  const parsed = typeof value === "number" ? value : Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

export function CollectionShopPage() {
  const { shopId = "" } = useParams()
  const queryClient = useQueryClient()
  const detail = useQuery({
    queryKey: collectionKeys.shop(shopId),
    queryFn: () => getShopCollection(shopId),
    enabled: Boolean(shopId),
  })

  const shopName = detail.data?.shop.name ?? "Shop collection"
  useDocumentTitle(shopName)

  const [amount, setAmount] = useState("")
  const [method, setMethod] = useState<CollectionPaymentMethod>("cash")
  const [receivedOn, setReceivedOn] = useState(istToday)
  const [referenceText, setReferenceText] = useState("")
  const [orderPage, setOrderPage] = useState(1)
  const [receiptPage, setReceiptPage] = useState(1)

  const record = useMutation({
    mutationFn: (collectAmount: number) =>
      recordShopCollection({
        shopId,
        amount: collectAmount,
        paymentMethod: method,
        receivedOn,
        // Cash and bank collections do not store a reference code.
        referenceText: collectionNeedsUpiCode(method) ? referenceText : undefined,
      }),
    onSuccess: async (receipt) => {
      notify.success(
        receipt.summary.tab_cleared
          ? `Posted ${receipt.receipt_number}. Shop tab cleared.`
          : `Posted ${receipt.receipt_number}. Shop tab updated.`,
      )
      setAmount("")
      setReferenceText("")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: collectionKeys.shop(shopId) }),
        queryClient.invalidateQueries({ queryKey: ["shop-collections"] }),
        queryClient.invalidateQueries({ queryKey: ["shop-statement", shopId] }),
      ])
    },
    onError: (caught) => {
      notify.error(toUserRpcMessage(caught))
    },
  })

  if (detail.isLoading) return <LoadingBlock label="Loading shop collection" />
  if (detail.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {detail.error.message}
      </p>
    )
  }
  const view = detail.data
  if (!view) return null

  const summary = view.summary
  const canRecord = view.can_record
  const pagedOrders = paginateRows(view.orders, orderPage, COLLECTION_PAGE_SIZE)
  const pagedReceipts = paginateRows(view.receipts, receiptPage, COLLECTION_PAGE_SIZE)

  return (
    <section className="min-w-0">
      <PageHeader
        title={view.shop.name}
        description={[
          view.shop.route_list,
          view.shop.route_name,
          view.shop.phone,
        ]
          .filter(Boolean)
          .join(" · ") || "Shop collection tab"}
        action={
          <Button variant="outline" asChild>
            <Link to="/collections">Back to collection</Link>
          </Button>
        }
      />

      <dl className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryTile
          label="Delivered amount"
          value={
            summary.delivered_count === 0
              ? "—"
              : formatCollectionMoney(
                  summary.delivered_amount,
                  summary.delivered_amount_available,
                )
          }
        />
        <SummaryTile
          label="Collected"
          value={formatCollectionMoney(summary.collected_amount)}
        />
        <SummaryTile
          label="Yet to collect"
          value={formatCollectionMoney(summary.yet_to_collect)}
        />
        <SummaryTile
          label="Shop tab"
          value={formatCollectionMoney(summary.tab_balance)}
          hint={tabStatusLabel(asNumber(summary.yet_to_collect), summary.tab_cleared)}
        />
      </dl>

      {summary.missing_amount_count > 0 ? (
        <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-200">
          {summary.missing_amount_count} delivered order
          {summary.missing_amount_count === 1 ? " is" : "s are"} missing a selling
          price or invoice amount. Those rows stay blank until Accounts prices them.
        </p>
      ) : null}

      {canRecord ? (
        <div className="mb-6 grid max-w-xl gap-4 rounded-2xl bg-card p-4 ring-1 ring-border">
          <div>
            <h2 className="text-base font-medium">Record collection</h2>
            <p className="text-sm text-muted-foreground">
              Accounts or the salesperson enters the amount collected from this
              shop. The tab updates from the posted receipt and clears when
              nothing remains due.
            </p>
          </div>
          <label className="grid gap-1.5 text-sm font-medium">
            Amount (₹)
            <input
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              aria-label="Collection amount"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Method
            <select
              aria-label="Collection method"
              value={method}
              onChange={(event) => {
                const next = event.target.value as CollectionPaymentMethod
                setMethod(next)
                if (!collectionNeedsUpiCode(next)) setReferenceText("")
              }}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            >
              <option value="cash">Cash</option>
              <option value="bank">Bank</option>
              <option value="upi">UPI</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Received on
            <input
              type="date"
              aria-label="Received on"
              value={receivedOn}
              onChange={(event) => setReceivedOn(event.target.value)}
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
            />
          </label>
          {collectionNeedsUpiCode(method) ? (
            <label className="grid gap-1.5 text-sm font-medium">
              UPI transfer code
              <input
                type="text"
                aria-label="UPI transfer code"
                value={referenceText}
                onChange={(event) => setReferenceText(event.target.value)}
                maxLength={120}
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={record.isPending || !amount}
              onClick={() => {
                const parsed = Number(amount)
                if (!Number.isFinite(parsed) || parsed <= 0) {
                  notify.error("Enter a collection amount greater than zero.")
                  return
                }
                if (collectionNeedsUpiCode(method) && !referenceText.trim()) {
                  notify.error("Enter the UPI transfer code.")
                  return
                }
                record.mutate(parsed)
              }}
            >
              {record.isPending ? "Saving…" : "Update collected amount"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="mb-6 text-sm text-muted-foreground">
          Accounts and Admin can monitor this tab. Salesperson and Accounts record
          the collected amount.
        </p>
      )}

      <h2 className="mb-2 text-base font-medium">Fully delivered orders</h2>
      {view.orders.length === 0 ? (
        <EmptyState
          title="No fully delivered orders"
          description="Only orders the shop has fully received appear here with the amount to collect."
        />
      ) : (
        <div className="mb-6">
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Order</th>
                  <th className="px-3 py-2 font-medium">Delivered</th>
                  <th className="px-3 py-2 font-medium">Invoice note</th>
                  <th className="px-3 py-2 font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Ledger</th>
                </tr>
              </thead>
              <tbody>
                {pagedOrders.rows.map((order) => (
                  <tr key={order.dispatch_id} className="border-b border-slate-100">
                    <td className="px-3 py-2">
                      <Link className="underline" to={`/orders/${order.order_id}`}>
                        {order.order_number}
                      </Link>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {order.delivered_at ? formatIstDate(order.delivered_at) : "—"}
                    </td>
                    <td className="px-3 py-2">{order.invoice_note_number ?? "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {formatCollectionMoney(order.amount, order.amount_available)}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge tone={order.on_ledger ? "success" : "neutral"}>
                        {order.on_ledger ? "On shop ledger" : "Awaiting bill post"}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <CollectionPager
            page={pagedOrders.page}
            pageSize={COLLECTION_PAGE_SIZE}
            total={pagedOrders.total}
            onPage={setOrderPage}
          />
        </div>
      )}

      <h2 className="mb-2 text-base font-medium">Collections posted</h2>
      {view.receipts.length === 0 ? (
        <EmptyState
          title="No collections yet"
          description="Cash recorded against this shop will appear here and reduce the tab."
        />
      ) : (
        <div>
          <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Receipt</th>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Method</th>
                  <th className="px-3 py-2 font-medium">UPI transfer code</th>
                  <th className="px-3 py-2 font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Collected by</th>
                </tr>
              </thead>
              <tbody>
                {pagedReceipts.rows.map((receipt) => (
                  <tr key={receipt.id} className="border-b border-slate-100">
                    <td className="px-3 py-2">{receipt.receipt_number}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{receipt.received_on}</td>
                    <td className="px-3 py-2">{paymentMethodLabel(receipt.payment_method)}</td>
                    <td className="px-3 py-2">
                      {collectionNeedsUpiCode(receipt.payment_method)
                        ? receipt.reference_text || "—"
                        : "—"}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {formatCollectionMoney(receipt.amount)}
                    </td>
                    <td className="px-3 py-2">{receipt.posted_by_name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <CollectionPager
            page={pagedReceipts.page}
            pageSize={COLLECTION_PAGE_SIZE}
            total={pagedReceipts.total}
            onPage={setReceiptPage}
          />
        </div>
      )}

      <h2 className="mb-2 mt-6 text-base font-medium">Ledger</h2>
      <ShopLedgerTable shopId={shopId} showSummary={false} />
    </section>
  )
}

function SummaryTile({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value}</dd>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

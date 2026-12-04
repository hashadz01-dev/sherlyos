import { useMemo, useState } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { EmailLink, PhoneLink } from "@/components/shared/ContactLinks"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { ConfirmDeleteDialog, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import {
  AssignForm,
  ShopDialog,
  loadSalespeople,
  type ShopAssignment,
} from "@/features/masters/shops/shop-form"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAuth } from "@/hooks/use-auth"
import { useAccess } from "@/lib/access/use-access"
import { listDeliveryNotes, type DeliveryNoteStatus } from "@/lib/delivery-notes/api"
import { callRpc, loadRows, loadRowsIfPresent } from "@/lib/masters/api"
import {
  catalogRoutesAsRows,
  nextVisitSequence,
  weekdayLabel,
  type SalesRouteRow,
  type ShopListRow,
  type ShopRouteMembership,
} from "@/lib/masters/shop-routes"
import { listOrders, loadOrderBranches, type OrderStatus } from "@/lib/orders/api"
import {
  getShop,
  getShopSalesStatement,
  postShopPaymentReceipt,
  shopKeys,
  type ShopPaymentMethod,
  type ShopStatementView,
} from "@/lib/shops/api"
import {
  SHOP_DOCUMENT_SEND_PERMISSION,
  canSendStatementDocument,
  dispatchStatusLabel,
  latestDispatchBySource,
  listShopDocumentDispatches,
  sendShopDocumentEmail,
  type ShopDocumentDispatch,
} from "@/lib/shops/document-send"
import { buildShopDocumentSendPdf, shopDocumentSendFilename } from "@/lib/shops/document-send-pdf"
import {
  PAYMENT_LEDGER_REASON,
  SHOP_PAYMENTS_POST_PERMISSION,
  SHOP_STATEMENT_PERMISSION,
  SHOP_STATEMENT_WATERMARK,
  isShopDetailTab,
  shopDetailTabs,
  type ShopDetailTab,
  type ShopStatementEntry,
} from "@/lib/shops/rules"
import { downloadShopStatementPdf } from "@/lib/shops/statement-pdf"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { notify } from "@/lib/utilities/notify"
import { emptyToNull, type ShopValues } from "@/lib/validations/masters"

const orderTone: Record<OrderStatus, StatusTone> = {
  draft: "neutral",
  submitted: "info",
  held: "warning",
  verified: "success",
  cancelled: "danger",
}

const deliveryTone: Record<DeliveryNoteStatus, StatusTone> = {
  draft: "neutral",
  generated: "info",
  sent: "warning",
  acknowledged: "success",
  voided: "danger",
}

const TAB_LABEL: Record<ShopDetailTab, string> = {
  overview: "Overview",
  orders: "Orders",
  deliveries: "Deliveries",
  statement: "Sales Statement",
  payments: "Payments",
}

export function ShopDetailPage() {
  const { shopId = "" } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const requested = params.get("tab") ?? "overview"
  const tab: ShopDetailTab = isShopDetailTab(requested) ? requested : "overview"
  const { can } = useAccess()
  const { session } = useAuth()
  const userId = session?.user.id
  const queryClient = useQueryClient()
  const canAssign = can("shops.assign")
  const canSendDocuments = can(SHOP_DOCUMENT_SEND_PERMISSION)
  const canReadStatement = can(SHOP_STATEMENT_PERMISSION)
  const canReadOrders =
    can("orders.capture") || can("orders.verify") || can("operations.monitor")
  const canReadDeliveries =
    can("delivery_notes.issue") ||
    can("delivery_notes.schedule") ||
    can("delivery_runs.receive") ||
    can("operations.monitor")
  const [editing, setEditing] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const shop = useQuery({
    queryKey: shopKeys.detail(shopId),
    queryFn: () => getShop(shopId),
    enabled: shopId !== "",
  })
  const assignments = useQuery({
    queryKey: ["shop-assignments"],
    queryFn: () =>
      loadRows<ShopAssignment>(
        "shop_salesperson_assignments",
        "id, shop_id, salesperson_id, is_active",
        "assigned_at",
      ),
  })
  const persistedRoutes = useQuery({
    queryKey: ["sales-routes"],
    queryFn: () =>
      loadRowsIfPresent<SalesRouteRow>(
        "sales_routes",
        "id, code, name, weekday, sort_order, is_active",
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
  const salespeople = useQuery({
    queryKey: ["salesperson-options"],
    enabled: canAssign,
    queryFn: loadSalespeople,
  })

  const persisted = persistedRoutes.data
  const routes = useMemo(
    () => (persisted && persisted.length > 0 ? persisted : catalogRoutesAsRows()),
    [persisted],
  )
  const canPersistRoute = Boolean(canAssign && persisted && persisted.length > 0)
  const names = new Map((salespeople.data ?? []).map((person) => [person.id, person.name]))
  const row = shop.data
  useDocumentTitle(row ? row.name : "Shop")

  const save = useMutation({
    mutationFn: async (values: ShopValues) => {
      await callRpc("update_shop", {
        target_shop: shopId,
        shop_name: values.name,
        shop_phone: emptyToNull(values.phone),
        shop_address: emptyToNull(values.address),
        shop_email: emptyToNull(values.email),
        shop_preferred_channel: values.preferredChannel,
        shop_whatsapp_phone: emptyToNull(values.whatsappPhone),
      })
      if (canPersistRoute && values.routeId) {
        const existing = (memberships.data ?? []).find(
          (item) => item.shop_id === shopId && item.route_id === values.routeId,
        )
        await callRpc("set_shop_sales_route", {
          target_shop: shopId,
          target_route: values.routeId,
          visit_sequence:
            existing?.visit_sequence ??
            nextVisitSequence(memberships.data ?? [], values.routeId),
        })
      }
    },
    onSuccess: async () => {
      setEditing(false)
      notify.success("Shop saved")
      await queryClient.invalidateQueries({ queryKey: ["shops"] })
      await queryClient.invalidateQueries({ queryKey: shopKeys.detail(shopId) })
      await queryClient.invalidateQueries({ queryKey: ["shop-route-memberships"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const assign = useMutation({
    mutationFn: (salespersonId: string) =>
      callRpc("assign_shop_salesperson", {
        target_shop: shopId,
        target_salesperson: salespersonId,
      }),
    onSuccess: async () => {
      notify.success("Salesperson assigned")
      await queryClient.invalidateQueries({ queryKey: ["shop-assignments"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const revoke = useMutation({
    mutationFn: (salespersonId: string) =>
      callRpc("revoke_shop_salesperson", {
        target_shop: shopId,
        target_salesperson: salespersonId,
      }),
    onSuccess: async () => {
      notify.success("Assignment revoked")
      await queryClient.invalidateQueries({ queryKey: ["shop-assignments"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  /** Hard delete only succeeds when the shop has no operational history. */
  const remove = useMutation({
    mutationFn: () => callRpc("delete_shop", { target_shop: shopId }),
    onSuccess: async () => {
      setDeleteOpen(false)
      notify.success("Shop deleted")
      await queryClient.invalidateQueries({ queryKey: ["shops"] })
      await queryClient.invalidateQueries({ queryKey: ["shop-assignments"] })
      await queryClient.invalidateQueries({ queryKey: ["shop-route-memberships"] })
      navigate("/masters/shops")
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const visibleTabs = shopDetailTabs.filter((item) => {
    if (item === "orders") return canReadOrders
    if (item === "deliveries") return canReadDeliveries
    if (item === "statement" || item === "payments") return canReadStatement
    return true
  })
  const activeTab: ShopDetailTab = visibleTabs.includes(tab) ? tab : "overview"
  const canEditShop =
    canAssign ||
    (assignments.data ?? []).some(
      (item) => item.shop_id === shopId && item.salesperson_id === userId && item.is_active,
    )

  if (shop.isLoading) return <LoadingBlock label="Loading shop" />
  if (shop.error) {
    return (
      <EmptyState
        title="Shop could not be loaded"
        description={shop.error instanceof Error ? shop.error.message : "Try again."}
      />
    )
  }
  if (!row) {
    return (
      <EmptyState
        title="Shop not found"
        description="This shop is outside your scope or does not exist."
      />
    )
  }

  const shopMemberships = (memberships.data ?? []).filter((item) => item.shop_id === row.id)
  const shopAssignments = (assignments.data ?? []).filter((item) => item.shop_id === row.id)

  return (
    <section>
      <div className="print:hidden">
        <Button variant="outline" asChild>
          <Link to="/masters/shops">Back to shops</Link>
        </Button>
      </div>
      <PageHeader
        title={row.name}
        description="Shop record, visit route, and operational history. Sales statement amounts are invoice-note previews, not tax invoices."
        action={
          canEditShop || canAssign ? (
            <span className="print:hidden flex flex-wrap gap-2">
              {canEditShop ? (
                <Button onClick={() => setEditing(true)}>Edit shop</Button>
              ) : null}
              {canAssign ? (
                <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
                  Delete
                </Button>
              ) : null}
            </span>
          ) : null
        }
      />
      <nav
        className="print:hidden mb-4 flex flex-wrap gap-1 border-b border-slate-200"
        aria-label="Shop sections"
      >
        {visibleTabs.map((item) => (
          <button
            key={item}
            type="button"
            className={cn(
              "px-3 py-2 text-sm font-medium",
              activeTab === item
                ? "border-b-2 border-slate-900 text-slate-900"
                : "text-muted-foreground",
            )}
            aria-current={activeTab === item ? "page" : undefined}
            onClick={() => {
              const next = new URLSearchParams(params)
              next.set("tab", item)
              setParams(next, { replace: true })
            }}
          >
            {TAB_LABEL[item]}
          </button>
        ))}
      </nav>

      {activeTab === "overview" ? (
        <OverviewPanel
          shop={row}
          routes={routes}
          memberships={shopMemberships}
          assignments={shopAssignments}
          names={names}
          people={salespeople.data ?? []}
          userId={userId}
          canAssign={canAssign}
          assignPending={assign.isPending}
          onAssign={(salespersonId) => assign.mutate(salespersonId)}
          onRevoke={(salespersonId) => revoke.mutate(salespersonId)}
        />
      ) : null}
      {activeTab === "orders" && canReadOrders ? <OrdersPanel shopId={row.id} /> : null}
      {activeTab === "deliveries" && canReadDeliveries ? <DeliveriesPanel shopId={row.id} /> : null}
      {activeTab === "statement" && canReadStatement ? (
        <StatementPanel
          shopId={row.id}
          shopName={row.name}
          shopEmail={row.email ?? null}
          canSendDocuments={canSendDocuments}
        />
      ) : null}
      {activeTab === "payments" && canReadStatement ? (
        <PaymentsPanel shopId={row.id} canPost={can(SHOP_PAYMENTS_POST_PERMISSION)} />
      ) : null}

      {editing ? (
        <ShopDialog
          shop={row}
          routes={routes}
          memberships={memberships.data ?? []}
          assignments={assignments.data ?? []}
          salespersonNames={names}
          canSave={canEditShop}
          canPersistRoute={canPersistRoute}
          pending={save.isPending}
          onClose={() => setEditing(false)}
          onSave={(values) => save.mutate(values)}
        />
      ) : null}
      <ConfirmDeleteDialog
        open={deleteOpen}
        name={row.name}
        pending={remove.isPending}
        onOpenChange={setDeleteOpen}
        onConfirm={() => remove.mutate()}
      />
    </section>
  )
}

function OverviewPanel({
  shop,
  routes,
  memberships,
  assignments,
  names,
  people,
  userId,
  canAssign,
  assignPending,
  onAssign,
  onRevoke,
}: {
  shop: ShopListRow
  routes: SalesRouteRow[]
  memberships: ShopRouteMembership[]
  assignments: ShopAssignment[]
  names: Map<string, string>
  people: Array<{ id: string; name: string }>
  userId: string | undefined
  canAssign: boolean
  assignPending: boolean
  onAssign: (salespersonId: string) => void
  onRevoke: (salespersonId: string) => void
}) {
  return (
    <div className="grid gap-6 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Status</dt>
          <dd>
            <StatusBadge tone={shop.is_active ? "success" : "neutral"}>
              {shop.is_active ? "Active" : "Inactive"}
            </StatusBadge>
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Phone</dt>
          <dd className="text-sm">
            <PhoneLink value={shop.phone} />
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Email</dt>
          <dd className="text-sm">
            <EmailLink value={shop.email} empty="No email on file" />
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Preferred channel</dt>
          <dd className="text-sm capitalize">{shop.preferred_channel ?? "email"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">WhatsApp</dt>
          <dd className="text-sm">
            <PhoneLink value={shop.whatsapp_phone} empty="Not recorded" />
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-medium text-muted-foreground">Address</dt>
          <dd className="text-sm">{shop.address || "No address on file"}</dd>
        </div>
      </dl>
      <section>
        <h2 className="text-sm font-semibold">Sales route</h2>
        {memberships.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">No route membership yet.</p>
        ) : (
          <ul className="mt-2 grid gap-1 text-sm">
            {memberships.map((row) => {
              const route = routes.find((item) => item.id === row.route_id)
              return (
                <li key={`${row.route_id}-${row.visit_sequence}`}>
                  {route?.name ?? "Route"} · sequence {row.visit_sequence} · {weekdayLabel(route?.weekday)}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <section>
        <h2 className="text-sm font-semibold">Salesperson assignments</h2>
        {assignments.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">No assignments in your view.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {assignments.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  {names.get(row.salesperson_id) ??
                    (row.salesperson_id === userId ? "You" : "Salesperson")}
                  {row.is_active ? "" : " · revoked"}
                </span>
                {canAssign && row.is_active ? (
                  <Button variant="outline" onClick={() => onRevoke(row.salesperson_id)}>
                    Revoke
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canAssign && shop.is_active ? (
          <div className="mt-3">
            <AssignForm people={people} pending={assignPending} onAssign={onAssign} />
          </div>
        ) : null}
      </section>
    </div>
  )
}

function OrdersPanel({ shopId }: { shopId: string }) {
  const orders = useQuery({ queryKey: ["orders", "all"], queryFn: () => listOrders("all") })
  const branches = useQuery({ queryKey: ["order-branches"], queryFn: loadOrderBranches })
  const rows = (orders.data ?? []).filter((row) => row.shop_id === shopId)
  const branchName = new Map((branches.data ?? []).map((row) => [row.id, row.name]))

  if (orders.isLoading) return <LoadingBlock label="Loading orders" />
  if (orders.error) {
    return <p role="alert" className="text-sm text-destructive">{orders.error.message}</p>
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No orders for this shop"
        description="Orders appear after one is captured. Sample rows are not listed."
      />
    )
  }

  return (
    <ul className="grid gap-3">
      {rows.map((row) => (
        <li key={row.id}>
          <Link to={`/orders/${row.id}`} className="block rounded-2xl bg-card p-4 ring-1 ring-border">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">{row.order_number}</p>
                <p className="text-sm text-muted-foreground">
                  {(row.branch_id ? branchName.get(row.branch_id) : null) ?? "Godown"} ·{" "}
                  {row.created_at.slice(0, 10)}
                </p>
              </div>
              <StatusBadge tone={orderTone[row.status]}>{row.status}</StatusBadge>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function DeliveriesPanel({ shopId }: { shopId: string }) {
  const notes = useQuery({
    queryKey: ["delivery-notes", "all", shopId],
    queryFn: () => listDeliveryNotes({ shopId }),
  })
  const rows = notes.data ?? []

  if (notes.isLoading) return <LoadingBlock label="Loading deliveries" />
  if (notes.error) {
    return <p role="alert" className="text-sm text-destructive">{notes.error.message}</p>
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No delivery notes for this shop"
        description="Delivery notes you are allowed to see will appear here."
      />
    )
  }

  return (
    <ul className="grid gap-3">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            to={`/deliveries/${row.id}`}
            className="block rounded-2xl bg-card p-4 ring-1 ring-border"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium">{row.delivery_note_number}</p>
                <p className="text-sm text-muted-foreground">
                  {row.order_number ?? "Order"} · {row.created_at.slice(0, 10)}
                </p>
              </div>
              <StatusBadge tone={deliveryTone[row.status]}>{row.status}</StatusBadge>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function StatementPanel({
  shopId,
  shopName,
  shopEmail,
  canSendDocuments,
}: {
  shopId: string
  shopName: string
  shopEmail: string | null
  canSendDocuments: boolean
}) {
  const queryClient = useQueryClient()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [search, setSearch] = useState("")
  const [sendingId, setSendingId] = useState<string | null>(null)

  const statement = useQuery({
    queryKey: shopKeys.statement(shopId, from, to, search),
    queryFn: () => getShopSalesStatement({ shopId, from, to, search }),
  })

  const dispatches = useQuery({
    queryKey: ["shop-document-dispatches", shopId],
    queryFn: () => listShopDocumentDispatches(shopId),
    enabled: canSendDocuments,
  })

  const send = useMutation({
    mutationFn: async (entry: ShopStatementEntry) => {
      if (entry.sourceType !== "invoice_note" && entry.sourceType !== "debit_note") {
        throw new Error("This document type cannot be emailed yet.")
      }
      const pdfBase64 = buildShopDocumentSendPdf({
        shopName,
        shopEmail,
        entry,
      })
      return sendShopDocumentEmail({
        shopId,
        sourceType: entry.sourceType,
        sourceId: entry.sourceId,
        pdfBase64,
        filename: shopDocumentSendFilename(entry.referenceNumber, entry.sourceType),
      })
    },
    onMutate: (entry) => setSendingId(entry.id),
    onSuccess: async () => {
      notify.success("Document emailed to the shop.")
      await queryClient.invalidateQueries({
        queryKey: ["shop-document-dispatches", shopId],
      })
    },
    onError: (caught) => {
      notify.error(toUserRpcMessage(caught))
    },
    onSettled: () => setSendingId(null),
  })

  if (statement.isLoading) return <LoadingBlock label="Loading sales statement" />
  if (statement.error) {
    return <p role="alert" className="text-sm text-destructive">{statement.error.message}</p>
  }
  const view = statement.data
  if (!view) return null

  const latestBySource = latestDispatchBySource(
    (dispatches.data ?? []) as ShopDocumentDispatch[],
  )

  return (
    <div className="grid gap-4">
      <p role="note" className="max-w-4xl text-sm leading-6 text-muted-foreground">
        {view.watermark}. {view.paymentReason} Posted rows keep a running balance for audit,
        matching the paper sales statement.
        {canSendDocuments
          ? " Accounts can email reviewed invoice notes and issued debit notes to the shopkeeper."
          : ""}
      </p>
      {!shopEmail && canSendDocuments ? (
        <p className="print:hidden rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-200">
          Add a shop email under Edit shop before using Send to shop.
        </p>
      ) : null}
      <FilterToolbar>
        <SearchField label="Search bill or reference" value={search} onChange={setSearch} />
        <label className="grid gap-1.5 text-sm font-medium">
          <span>From</span>
          <input
            type="date"
            aria-label="From date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>To</span>
          <input
            type="date"
            aria-label="To date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </label>
      </FilterToolbar>
      <div className="print:hidden flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => window.print()}>
          Print
        </Button>
        <Button variant="outline" onClick={() => downloadShopStatementPdf(view)}>
          Download PDF
        </Button>
      </div>
      <StatementSummary view={view} />
      {view.entries.length === 0 ? (
        <EmptyState
          title="No ledger rows yet"
          description="Reviewed invoice notes, issued debit notes, approved credit adjustments, and posted receipts appear here for audit. Draft documents show as pending until posted."
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200/80">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Particulars</th>
                <th className="px-3 py-2 font-medium">Bill No.</th>
                <th className="px-3 py-2 font-medium">Bill amount</th>
                <th className="px-3 py-2 font-medium">Cash received</th>
                <th className="px-3 py-2 font-medium">Balance</th>
                <th className="px-3 py-2 font-medium">Signature</th>
                <th className="px-3 py-2 font-medium">Remarks</th>
                <th className="px-3 py-2 font-medium">Status</th>
                {canSendDocuments ? (
                  <th className="px-3 py-2 font-medium print:hidden">Send</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {view.entries.map((row) => {
                const latest = latestBySource.get(row.id)
                const sendable = canSendStatementDocument(row.sourceType, row.status)
                return (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2 whitespace-nowrap">{row.transactionDate}</td>
                    <td className="px-3 py-2">{row.particulars}</td>
                    <td className="px-3 py-2">
                      {row.href ? (
                        <Link className="underline" to={row.href}>
                          {row.referenceNumber}
                        </Link>
                      ) : (
                        row.referenceNumber
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{row.billAmount.display}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{row.amountReceived.display}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{row.runningBalance.display}</td>
                    <td className="px-3 py-2">{row.acknowledgement ?? "—"}</td>
                    <td className="px-3 py-2">{row.remarks ?? "—"}</td>
                    <td className="px-3 py-2">{row.statusLabel}</td>
                    {canSendDocuments ? (
                      <td className="px-3 py-2 print:hidden">
                        {sendable ? (
                          <div className="grid gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={
                                !shopEmail || send.isPending || sendingId === row.id
                              }
                              onClick={() => send.mutate(row)}
                            >
                              {sendingId === row.id ? "Sending…" : "Send to shop"}
                            </Button>
                            {latest ? (
                              <span
                                className={
                                  latest.status === "failed"
                                    ? "text-xs text-destructive"
                                    : "text-xs text-muted-foreground"
                                }
                                title={latest.error_message ?? undefined}
                              >
                                {dispatchStatusLabel(latest.status)}
                                {latest.status === "failed" && latest.error_message
                                  ? `: ${latest.error_message}`
                                  : ""}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function StatementSummary({ view }: { view: ShopStatementView }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      <SummaryCard label="Posted bills" value={view.summary.reviewedNoteTotal.display} />
      <SummaryCard label="Submitted (pending)" value={view.summary.submittedNoteTotal.display} />
      <SummaryCard label="Draft (pending)" value={view.summary.draftNoteTotal.display} />
      <SummaryCard
        label="Credit adjustments"
        value={view.summary.creditAdjustmentPreviewTotal.display}
      />
      <SummaryCard label="Debit notes" value={view.summary.debitNoteTotal.display} />
      <SummaryCard label="Cash received" value={view.summary.amountReceived.display} />
      <SummaryCard label="Outstanding" value={view.summary.outstanding.display} />
    </dl>
  )
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value}</dd>
    </div>
  )
}

function PaymentsPanel({
  shopId,
  canPost,
}: {
  shopId: string
  canPost: boolean
}) {
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState("")
  const [method, setMethod] = useState<ShopPaymentMethod>("cash")
  const [receivedOn, setReceivedOn] = useState(() => new Date().toISOString().slice(0, 10))
  const [referenceText, setReferenceText] = useState("")
  const [notes, setNotes] = useState("")

  const post = useMutation({
    mutationFn: () => {
      const parsed = Number(amount)
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error("Enter a payment amount greater than zero.")
      }
      return postShopPaymentReceipt({
        shopId,
        amount: parsed,
        paymentMethod: method,
        receivedOn,
        referenceText,
        notes,
      })
    },
    onSuccess: async (receipt) => {
      notify.success(`Posted ${receipt.receipt_number} to the shop ledger.`)
      setAmount("")
      setReferenceText("")
      setNotes("")
      await queryClient.invalidateQueries({ queryKey: ["shop-statement", shopId] })
    },
    onError: (caught) => {
      notify.error(toUserRpcMessage(caught))
    },
  })

  if (!canPost) {
    return (
      <EmptyState
        title="Payment posting restricted"
        description={`${PAYMENT_LEDGER_REASON} ${SHOP_STATEMENT_WATERMARK}`}
      />
    )
  }

  return (
    <div className="grid max-w-xl gap-4 rounded-2xl bg-card p-4 ring-1 ring-border">
      <div>
        <h2 className="text-base font-medium">Post cash received</h2>
        <p className="text-sm text-muted-foreground">
          Receipts append to this shop&apos;s sales ledger and reduce the running balance.
          Method is required (cash / bank / UPI).
        </p>
      </div>
      <label className="grid gap-1.5 text-sm font-medium">
        Amount (₹)
        <input
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          aria-label="Payment amount"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Method
        <select
          aria-label="Payment method"
          value={method}
          onChange={(event) => setMethod(event.target.value as ShopPaymentMethod)}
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
      <label className="grid gap-1.5 text-sm font-medium">
        Reference
        <input
          type="text"
          aria-label="Payment reference"
          value={referenceText}
          onChange={(event) => setReferenceText(event.target.value)}
          maxLength={120}
          placeholder="Cheque / UTR / slip no."
          className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm"
        />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Remarks
        <textarea
          aria-label="Payment remarks"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={500}
          className="min-h-20 rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm"
        />
      </label>
      <Button
        type="button"
        disabled={post.isPending || !amount}
        onClick={() => post.mutate()}
      >
        {post.isPending ? "Posting…" : "Post to shop ledger"}
      </Button>
    </div>
  )
}

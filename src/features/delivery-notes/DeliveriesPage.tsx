import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { CreateDeliveryNoteButton } from "@/features/delivery-notes/CreateDeliveryNoteButton"
import { DayDeliveryNotesForDate } from "@/features/delivery-notes/DayDeliveryNotesForDate"
import { FilterSelect, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { hasCompanyWideGodownAccess, loadOwnAssignedBranchIds } from "@/lib/access/godown-scope"
import {
  checkPlanOrdersAvailability,
  listDeliveryNotes,
  listVerifiedOrdersWithoutDn,
  type DeliveryNoteStatus,
} from "@/lib/delivery-notes/api"
import {
  describeHandoverQueue,
  HANDOVER_QUEUE_TITLE,
  summarizeOrderLines,
} from "@/lib/delivery-notes/handover"
import { addDays, businessToday, formatDay, isIsoDay } from "@/lib/delivery-schedule/rules"
import { loadOrderBranches, loadOrderLineRows, loadOrderShops } from "@/lib/orders/api"
import { formatOrderTimestamp, readableSiteLabel } from "@/lib/orders/verification"
import { matchesSearch } from "@/lib/masters/filters"
import { listStatutorySellerIdentities, statutoryKeys } from "@/lib/statutory/api"
import { formatGodownLabel } from "@/lib/warehouse/labels"

const tone: Record<DeliveryNoteStatus, StatusTone> = {
  draft: "neutral",
  generated: "info",
  sent: "warning",
  acknowledged: "success",
  voided: "danger",
}

function formatStamp(value: string | null | undefined) {
  if (!value) return "—"
  return value.slice(0, 19).replace("T", " ")
}

/** Catalog reads are best-effort — GM often lacks shops.read. */
async function loadCatalogOrEmpty<T>(loader: () => Promise<T[]>) {
  try {
    return await loader()
  } catch {
    return [] as T[]
  }
}

export function DeliveriesPage() {
  useDocumentTitle("Delivery notes")
  const queryClient = useQueryClient()
  const { can, roles } = useAccess()
  const canIssue = can("delivery_notes.issue")
  const companyWideGodownAccess = hasCompanyWideGodownAccess(can, roles)
  // Store Keeper only reads notes here; Office Manager issues and plans on Delivery plan.
  const isGodownInbox =
    (can("delivery_notes.schedule") || can("delivery_runs.receive")) && !canIssue
  const [search, setSearch] = useState("")
  // Defaults to all so accepted history stays visible after the run sheet is accepted.
  const [status, setStatus] = useState("all")
  const [shopId, setShopId] = useState("all")
  const [branchId, setBranchId] = useState("all")
  // Tomorrow is the usual planning day; today stays available for the run already out.
  const [sheetDay, setSheetDay] = useState(() => addDays(businessToday(), 1))
  const sellers = useQuery({
    queryKey: statutoryKeys.sellers,
    queryFn: listStatutorySellerIdentities,
  })
  const seller =
    sellers.data?.find((row) => row.status === "verified") ??
    sellers.data?.find((row) => row.status === "submitted") ??
    sellers.data?.[0] ??
    null

  const notes = useQuery({
    queryKey: ["delivery-notes", status, shopId, branchId],
    queryFn: () =>
      listDeliveryNotes({
        status,
        shopId,
        branchId,
      }),
  })
  const queue = useQuery({
    queryKey: ["verified-orders-without-dn"],
    queryFn: listVerifiedOrdersWithoutDn,
    enabled: canIssue,
  })
  const assignments = useQuery({
    queryKey: ["own-branch-assignments"],
    queryFn: loadOwnAssignedBranchIds,
    enabled: canIssue && !companyWideGodownAccess,
  })
  const shops = useQuery({
    queryKey: ["order-shops"],
    queryFn: () => loadCatalogOrEmpty(loadOrderShops),
  })
  const branches = useQuery({
    queryKey: ["order-branches"],
    queryFn: () => loadCatalogOrEmpty(loadOrderBranches),
  })
  const queueIds = (queue.data ?? []).map((row) => row.id)
  const lineSummary = useQuery({
    queryKey: ["order-line-summary", queueIds.join(",")],
    queryFn: async () => summarizeOrderLines(await loadOrderLineRows(queueIds)),
    enabled: canIssue && queueIds.length > 0,
  })
  // One packing RPC for the whole queue; each Create button then reads its cached row.
  useQuery({
    queryKey: ["plan-order-availability-batch", queueIds.join(",")],
    queryFn: async () => {
      const rows = await checkPlanOrdersAvailability(queueIds)
      for (const row of rows) {
        queryClient.setQueryData(["plan-order-availability", row.order_id], row)
      }
      return rows
    },
    enabled: canIssue && queueIds.length > 0,
  })

  const shopName = useMemo(
    () => new Map((shops.data ?? []).map((shop) => [shop.id, shop.name])),
    [shops.data],
  )
  const branchName = useMemo(
    () => new Map((branches.data ?? []).map((branch) => [branch.id, branch.name])),
    [branches.data],
  )

  const rows = (notes.data ?? []).filter((row) =>
    matchesSearch(search, [
      row.delivery_note_number,
      row.order_number ?? "",
      row.shop_name ?? shopName.get(row.shop_id) ?? "",
      branchName.get(row.branch_id) ?? "",
      row.status,
    ]),
  )
  const handover = describeHandoverQueue({
    canIssue,
    loading: queue.isLoading || assignments.isLoading,
    errorMessage: (queue.error ?? assignments.error)?.message ?? null,
    assignedBranchCount: assignments.data?.length ?? 0,
    queueLength: queue.data?.length ?? 0,
    companyWideGodownAccess,
  })

  return (
    <section className="min-w-0">
      <PageHeader
        title={isGodownInbox ? "Delivery note inbox" : "Delivery notes"}
        description={
          isGodownInbox
            ? "Delivery notes from the Office Manager. Dates, delivery people and run sheets are handled in the Delivery plan. Stock does not change here."
            : "The day delivery note lists every shop on each driver's run for the chosen day. Create shop notes from verified orders here or on the Delivery plan."
        }
        action={
          <Button asChild>
            <Link to={`/deliveries/day?date=${sheetDay}`}>Print day delivery note</Link>
          </Button>
        }
      />

      <div className="mb-8 grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm font-medium">Day delivery note · {formatDay(sheetDay)}</h2>
          <label className="grid gap-1.5 text-sm font-medium">
            Delivery day
            <input
              type="date"
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
              value={sheetDay}
              onChange={(event) => {
                if (isIsoDay(event.target.value)) setSheetDay(event.target.value)
              }}
              aria-label="Delivery day"
            />
          </label>
        </div>
        <DayDeliveryNotesForDate day={sheetDay} seller={seller} />
      </div>

      {notes.isLoading ? <LoadingBlock label="Loading delivery notes" /> : null}
      {notes.error ? (
        <p role="alert" className="text-sm text-destructive">
          {notes.error.message}
        </p>
      ) : null}

      {canIssue ? (
        <div className="mb-8 grid gap-3">
          <h2 className="text-sm font-medium">{HANDOVER_QUEUE_TITLE}</h2>
          {handover.state === "loading" ? (
            <LoadingBlock label="Loading verified orders" />
          ) : null}
          {handover.state === "error" ? (
            <p role="alert" className="text-sm text-destructive">
              {handover.message}
            </p>
          ) : null}
          {handover.state === "unauthorized" ||
          handover.state === "no_site_assignment" ||
          handover.state === "empty" ? (
            <EmptyState title={handover.title} description={handover.message} />
          ) : null}
          {handover.state === "ready" ? (
            <ul className="grid gap-2">
              {(queue.data ?? []).map((order) => {
                const summary = lineSummary.data?.get(order.id)
                return (
                  <li
                    key={order.id}
                    className="flex flex-col gap-3 rounded-2xl bg-card p-4 ring-1 ring-border sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="font-medium">{order.order_number}</p>
                      <dl className="mt-2 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
                        <div>
                          <dt className="inline">Shop: </dt>
                          <dd className="inline">
                            {readableSiteLabel(
                              order.shop_name ?? shopName.get(order.shop_id),
                              "Shop",
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline">Salesperson: </dt>
                          <dd className="inline">{order.salesperson_name ?? "—"}</dd>
                        </div>
                        <div>
                          <dt className="inline">Route: </dt>
                          <dd className="inline">
                            {order.route_name
                              ? `${order.route_name}${order.route_weekday ? ` (${order.route_weekday})` : ""}`
                              : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline">Verified: </dt>
                          <dd className="inline">{formatOrderTimestamp(order.verified_at)}</dd>
                        </div>
                        <div>
                          <dt className="inline">Lines: </dt>
                          <dd className="inline">{summary?.lines ?? "—"}</dd>
                        </div>
                        <div>
                          <dt className="inline">Whole cases: </dt>
                          <dd className="inline">{summary?.cases ?? "—"}</dd>
                        </div>
                      </dl>
                    </div>
                    {/* One click: creates the note and opens it, no intermediate confirm page. */}
                    <CreateDeliveryNoteButton orderId={order.id} label="Create Delivery Note" />
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      {notes.data ? (
        <>
          <h2 className="mb-3 text-sm font-medium">
            {isGodownInbox ? "Inbox & history" : "Delivery notes already created"}
          </h2>
          <FilterToolbar>
            <SearchField label="Search delivery notes" value={search} onChange={setSearch} />
            <FilterSelect label="Status" value={status} onChange={setStatus}>
              <option value="all">All statuses</option>
              {!isGodownInbox ? <option value="draft">Draft</option> : null}
              {!isGodownInbox ? <option value="generated">Generated</option> : null}
              <option value="sent">Sent</option>
              <option value="acknowledged">Accepted</option>
              {!isGodownInbox ? <option value="voided">Voided</option> : null}
            </FilterSelect>
            {!isGodownInbox && (shops.data?.length ?? 0) > 0 ? (
              <FilterSelect label="Shop" value={shopId} onChange={setShopId}>
                <option value="all">All shops</option>
                {(shops.data ?? []).map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {shop.name}
                  </option>
                ))}
              </FilterSelect>
            ) : null}
            {!isGodownInbox && (branches.data?.length ?? 0) > 0 ? (
              <FilterSelect label="Godown" value={branchId} onChange={setBranchId}>
                <option value="all">All godowns</option>
                {(branches.data ?? []).map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {formatGodownLabel({ code: branch.code, name: branch.name })}
                  </option>
                ))}
              </FilterSelect>
            ) : null}
          </FilterToolbar>

          {rows.length === 0 ? (
            <EmptyState
              title={
                status === "sent" ? "No sent delivery notes" : "No delivery notes"
              }
              description={
                status === "sent"
                  ? isGodownInbox
                    ? "When the Office Manager sends a delivery note, it appears here until its run sheet is accepted."
                    : "Notes sent to the Office Manager appear here until their run sheet is accepted."
                  : status === "all"
                    ? isGodownInbox
                      ? "Sent and accepted notes appear here."
                      : "Delivery notes appear here after you create them from a verified order."
                    : "No delivery notes match this filter."
              }
            />
          ) : (
            <ul className="grid gap-3">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link
                    to={`/deliveries/${row.id}`}
                    className="block rounded-2xl bg-card p-4 ring-1 ring-border transition hover:ring-foreground/20"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{row.delivery_note_number}</p>
                      <StatusBadge tone={tone[row.status]}>{row.status}</StatusBadge>
                      {row.delivery_date ? (
                        <StatusBadge tone="info">
                          Delivery {formatDay(row.delivery_date)}
                        </StatusBadge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {row.order_number ? `Order ${row.order_number} · ` : null}
                      {readableSiteLabel(
                        row.shop_name ?? shopName.get(row.shop_id),
                        "Shop",
                      )}
                      {typeof row.total_cases === "number"
                        ? ` · ${row.total_cases} cases`
                        : null}
                    </p>
                    {row.delivery_person_name ? (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Driver {row.delivery_person_name}
                        {row.delivery_route_name ? ` · ${row.delivery_route_name}` : ""}
                      </p>
                    ) : null}
                    {row.sent_at ? (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Sent to Office Manager {formatStamp(row.sent_at)}
                      </p>
                    ) : null}
                    {row.acknowledged_at ? (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Accepted by Store Keeper {formatStamp(row.acknowledged_at)}
                      </p>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  )
}

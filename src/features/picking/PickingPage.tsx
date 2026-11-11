import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQueries } from "@tanstack/react-query"
import { Expand, PackageSearch, PanelLeftClose, Shrink } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { listPickingRequests, pickingKeys, type PickingQueueRow } from "@/lib/picking/api"
import {
  pickingRequestStatuses,
  pickingStatusLabel,
  pickingStatusTone,
  type PickingRequestStatus,
} from "@/lib/picking/rules"
import { matchesSearch } from "@/lib/masters/filters"

/** Board columns follow the packing lifecycle; status still changes on action screens. */
const boardColumns = pickingRequestStatuses

/** Active packing stages start open; terminal/exception stages stay collapsed. */
const defaultOpenStatuses: PickingRequestStatus[] = [
  "pending_allocation",
  "allocated",
  "picking",
  "picked",
  "ready_for_dispatch",
]

const columnAccent: Record<PickingRequestStatus, string> = {
  pending_allocation: "bg-slate-400",
  allocated: "bg-sky-500",
  picking: "bg-amber-500",
  picked: "bg-indigo-500",
  ready_for_dispatch: "bg-emerald-500",
  cancelled: "bg-rose-500",
  blocked: "bg-rose-700",
}

const collapsedStrip: Record<PickingRequestStatus, string> = {
  pending_allocation: "bg-slate-600 text-white",
  allocated: "bg-sky-700 text-white",
  picking: "bg-amber-600 text-white",
  picked: "bg-indigo-700 text-white",
  ready_for_dispatch: "bg-emerald-700 text-white",
  cancelled: "bg-rose-700 text-white",
  blocked: "bg-rose-900 text-white",
}

const cardEdge: Record<PickingRequestStatus, string> = {
  pending_allocation: "border-l-slate-400",
  allocated: "border-l-sky-500",
  picking: "border-l-amber-500",
  picked: "border-l-indigo-500",
  ready_for_dispatch: "border-l-emerald-500",
  cancelled: "border-l-rose-500",
  blocked: "border-l-rose-700",
}

function queueHref(row: PickingQueueRow) {
  return row.kind === "pending_order"
    ? `/picking/allocate/${row.order_id}`
    : `/picking/${row.id}`
}

function queueActionLabel(row: PickingQueueRow, canAllocate: boolean) {
  if (row.kind === "pending_order") return canAllocate ? "Allocate" : "View"
  return "Open"
}

function filterRows(rows: PickingQueueRow[], search: string) {
  return rows.filter((row) =>
    matchesSearch(search, [
      row.order_number,
      row.request_number ?? "",
      row.delivery_note_number ?? "",
      row.status,
    ]),
  )
}

export function PickingPage() {
  useDocumentTitle("Packing")
  const { can } = useAccess()
  const [search, setSearch] = useState("")
  // Cancelled / Blocked stay collapsed; everything else starts open.
  const [openStatuses, setOpenStatuses] = useState<PickingRequestStatus[]>(defaultOpenStatuses)
  const [fullscreenStatus, setFullscreenStatus] = useState<PickingRequestStatus | null>(null)
  const canAllocate = can("picking.allocate")

  const columnQueries = useQueries({
    queries: boardColumns.map((status) => ({
      queryKey: pickingKeys.queue(status),
      queryFn: () => listPickingRequests(status),
    })),
  })

  const columns = useMemo(
    () =>
      boardColumns.map((status, index) => ({
        status,
        rows: filterRows(columnQueries[index]?.data ?? [], search),
        isOpen: openStatuses.includes(status),
      })),
    [columnQueries, openStatuses, search],
  )

  const isLoading = columnQueries.some((query) => query.isLoading)
  const firstError = columnQueries.find((query) => query.error)?.error
  const fullscreenColumn = columns.find((column) => column.status === fullscreenStatus) ?? null

  function openColumn(status: PickingRequestStatus) {
    setOpenStatuses((prev) => (prev.includes(status) ? prev : [...prev, status]))
  }

  function collapseColumn(status: PickingRequestStatus) {
    setOpenStatuses((prev) => prev.filter((value) => value !== status))
  }

  return (
    <section className="min-w-0">
      <PageHeader
        title="Packing"
        description="Active packing stages stay open. Cancelled and Blocked start collapsed — expand a strip or collapse any column as needed, then open a card to continue packing."
      />
      {isLoading ? <LoadingBlock label="Loading packing board" /> : null}
      {firstError ? (
        <p role="alert" className="text-sm text-destructive">
          {firstError.message}
        </p>
      ) : null}

      {!isLoading && !firstError ? (
        <>
          <FilterToolbar>
            <SearchField label="Search packing" value={search} onChange={setSearch} />
          </FilterToolbar>
          {can("picking.manage") ? (
            <p className="mb-4 text-sm">
              <Link className="underline" to="/picking/exceptions">
                Review packing exceptions
              </Link>
            </p>
          ) : null}

          <div className="flex h-[min(72vh,760px)] gap-2 overflow-x-auto pb-3">
            {columns.map((column) =>
              column.isOpen ? (
                <KanbanColumn
                  key={column.status}
                  status={column.status}
                  rows={column.rows}
                  canAllocate={canAllocate}
                  onCollapse={() => collapseColumn(column.status)}
                  onFullscreen={() => setFullscreenStatus(column.status)}
                />
              ) : (
                <CollapsedColumn
                  key={column.status}
                  status={column.status}
                  count={column.rows.length}
                  onOpen={() => openColumn(column.status)}
                />
              ),
            )}
          </div>
        </>
      ) : null}

      <Dialog
        open={fullscreenStatus != null}
        onOpenChange={(open) => {
          if (!open) setFullscreenStatus(null)
        }}
      >
        <DialogContent className="flex h-[min(92vh,920px)] w-[min(96vw,1100px)] max-w-none flex-col gap-0 overflow-hidden bg-white p-0 text-slate-950 sm:max-w-none">
          <DialogHeader className="border-b border-slate-200 px-5 py-4 text-left">
            <div className="flex items-center gap-2">
              {fullscreenStatus ? (
                <span
                  className={`inline-block size-2.5 rounded-full ${columnAccent[fullscreenStatus]}`}
                  aria-hidden
                />
              ) : null}
              <DialogTitle>
                {fullscreenStatus ? pickingStatusLabel[fullscreenStatus] : "Packing column"}
              </DialogTitle>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {fullscreenColumn?.rows.length ?? 0}
              </span>
            </div>
            <DialogDescription className="text-slate-600">
              Full-screen column. Click a card to open the packing action screen.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 px-5 py-4">
            {fullscreenColumn && fullscreenColumn.rows.length === 0 ? (
              <EmptyState
                icon={PackageSearch}
                title={`No ${fullscreenStatus ? pickingStatusLabel[fullscreenStatus].toLowerCase() : "packing"} work`}
                description="Cards appear here when jobs reach this stage."
              />
            ) : (
              <ul className="mx-auto grid max-w-3xl gap-3">
                {(fullscreenColumn?.rows ?? []).map((row) => (
                  <li key={row.id ?? row.order_id}>
                    <PackingCard row={row} canAllocate={canAllocate} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex justify-end border-t border-slate-200 px-5 py-3">
            <Button type="button" variant="outline" onClick={() => setFullscreenStatus(null)}>
              <Shrink className="size-4" />
              Close column
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function CollapsedColumn({
  status,
  count,
  onOpen,
}: {
  status: PickingRequestStatus
  count: number
  onOpen: () => void
}) {
  const label = pickingStatusLabel[status]
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Expand ${label} column (${count})`}
      className={`flex h-full w-12 shrink-0 flex-col items-center rounded-2xl px-1 py-3 shadow-sm transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${collapsedStrip[status]}`}
    >
      <span className="flex size-8 items-center justify-center rounded-full bg-white/95 text-xs font-semibold text-slate-900">
        {count}
      </span>
      <span className="mt-4 flex-1 text-[11px] font-semibold tracking-[0.18em] [writing-mode:vertical-rl] rotate-180">
        {label.toUpperCase()}
      </span>
    </button>
  )
}

function KanbanColumn({
  status,
  rows,
  canAllocate,
  onCollapse,
  onFullscreen,
}: {
  status: PickingRequestStatus
  rows: PickingQueueRow[]
  canAllocate: boolean
  onCollapse: () => void
  onFullscreen: () => void
}) {
  return (
    <section className="flex w-[min(100%,320px)] min-w-[280px] shrink-0 flex-col rounded-2xl bg-slate-100/80 ring-1 ring-slate-200/80">
      <header className="flex items-center gap-2 px-3 py-3">
        <span className={`inline-block size-2.5 rounded-full ${columnAccent[status]}`} aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">
          {pickingStatusLabel[status]}
        </h2>
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200">
          {rows.length}
        </span>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="shrink-0"
          aria-label={`Collapse ${pickingStatusLabel[status]} column`}
          onClick={onCollapse}
        >
          <PanelLeftClose className="size-4" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="shrink-0"
          aria-label={`Full screen ${pickingStatusLabel[status]} column`}
          onClick={onFullscreen}
        >
          <Expand className="size-4" />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-3">
        {rows.length === 0 ? (
          <p className="rounded-xl bg-white/70 px-3 py-6 text-center text-xs text-slate-500 ring-1 ring-slate-200/60">
            No jobs in this stage
          </p>
        ) : (
          rows.map((row) => (
            <PackingCard key={row.id ?? row.order_id} row={row} canAllocate={canAllocate} />
          ))
        )}
      </div>
    </section>
  )
}

function PackingCard({
  row,
  canAllocate,
}: {
  row: PickingQueueRow
  canAllocate: boolean
}) {
  const reference = row.request_number ?? row.delivery_note_number ?? "—"
  const href = queueHref(row)
  const action = queueActionLabel(row, canAllocate)

  return (
    <Link
      to={href}
      className={`block rounded-xl border-l-4 bg-white p-3 shadow-sm ring-1 ring-slate-200/90 transition hover:ring-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${cardEdge[row.status]}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-semibold text-slate-950">{reference}</p>
        <StatusBadge tone={pickingStatusTone[row.status]}>
          {pickingStatusLabel[row.status]}
        </StatusBadge>
      </div>
      <p className="mt-1 truncate text-sm text-slate-700">{row.order_number}</p>
      <p className="mt-1 text-xs text-slate-500">
        DN {row.delivery_note_status ?? "—"}
        {row.delivery_note_number ? ` · ${row.delivery_note_number}` : ""}
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-lg bg-slate-50 px-1.5 py-1.5">
          <dt className="text-slate-500">Ordered</dt>
          <dd className="font-medium text-slate-900">{row.ordered_cases ?? "—"}</dd>
        </div>
        <div className="rounded-lg bg-slate-50 px-1.5 py-1.5">
          <dt className="text-slate-500">Allocated</dt>
          <dd className="font-medium text-slate-900">{row.allocated_cases ?? "—"}</dd>
        </div>
        <div className="rounded-lg bg-slate-50 px-1.5 py-1.5">
          <dt className="text-slate-500">Picked</dt>
          <dd className="font-medium text-slate-900">{row.picked_cases ?? "—"}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs font-medium text-sky-700">{action} →</p>
    </Link>
  )
}

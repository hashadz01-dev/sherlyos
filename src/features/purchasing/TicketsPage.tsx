import { useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { CategoryDialog } from "@/features/purchasing/components/CategoryDialog"
import { TicketKanban } from "@/features/purchasing/components/TicketKanban"
import {
  inputClass,
  tableShellClass,
  thClass,
} from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  emptyTicketFilters,
  getTicketFormContext,
  listTickets,
  type TicketFilters,
  type TicketView,
} from "@/lib/purchasing/api"
import { formatRupees } from "@/lib/purchasing/money"
import {
  formatTicketPriority,
  formatTicketStatus,
  ticketPriorities,
  ticketPriorityLabels,
  ticketPriorityTone,
  ticketStatusLabels,
  ticketStatuses,
  ticketStatusTone,
} from "@/lib/purchasing/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import { utcDayEndExclusive, utcDayStart } from "@/lib/reports/format"

/** The board shows one page of up to this many tickets. The list view pages normally. */
const BOARD_PAGE_SIZE = 200

const viewLabels: Record<TicketView, string> = {
  all: "All I can see",
  mine: "My tickets",
  assigned: "Assigned to me",
}

function formatDate(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString()
}

/**
 * Tickets list and board. Visibility is decided by the database: a godown manager sees
 * their own godown, Admin and Accounts see everything, the Office Manager sees office tickets.
 */
export function TicketsPage() {
  useDocumentTitle("Tickets")
  const [filters, setFilters] = useState<TicketFilters>(emptyTicketFilters)
  const [layout, setLayout] = useState<"list" | "board">("list")
  const [categoriesOpen, setCategoriesOpen] = useState(false)

  const context = useQuery({
    queryKey: ["purchasing-form-context"],
    queryFn: getTicketFormContext,
  })

  // Date inputs become UTC day bounds, the same rule the Reports screens use.
  const effective: TicketFilters = {
    ...filters,
    createdFrom: utcDayStart(filters.createdFrom) ?? "",
    createdTo: utcDayEndExclusive(filters.createdTo) ?? "",
    page: layout === "board" ? 1 : filters.page,
    pageSize: layout === "board" ? BOARD_PAGE_SIZE : filters.pageSize,
  }
  const list = useQuery({
    queryKey: ["purchasing-tickets", layout, effective],
    queryFn: () => listTickets(effective),
  })

  const items = list.data?.items ?? []
  const total = list.data?.total ?? 0
  const pageSize = list.data?.page_size ?? filters.pageSize
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const ctx = context.data

  /** Any filter change returns to the first page. */
  function patch(next: Partial<TicketFilters>) {
    setFilters((current) => ({ ...current, ...next, page: 1 }))
  }

  return (
    <section className="min-w-0">
      <PageHeader
        title="Tickets"
        description="Requests raised by godowns and the office for Admin review. Raising a ticket does not approve or pay anything."
        action={
          <div className="flex flex-wrap gap-2">
            {ctx?.can_manage_categories ? (
              <Button type="button" variant="outline" onClick={() => setCategoriesOpen(true)}>
                Categories
              </Button>
            ) : null}
            {ctx?.can_create ? (
              <Button asChild>
                <Link to="/purchasing/tickets/new">New ticket</Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Ticket view" className="inline-flex gap-1">
          {(Object.keys(viewLabels) as TicketView[]).map((view) => (
            <Button
              key={view}
              type="button"
              size="sm"
              variant={filters.view === view ? "default" : "outline"}
              aria-pressed={filters.view === view}
              onClick={() => patch({ view })}
            >
              {viewLabels[view]}
            </Button>
          ))}
        </div>
        <div role="group" aria-label="Layout" className="ml-auto inline-flex gap-1">
          {(["list", "board"] as const).map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={layout === value ? "default" : "outline"}
              aria-pressed={layout === value}
              onClick={() => setLayout(value)}
            >
              {value === "list" ? "List" : "Board"}
            </Button>
          ))}
        </div>
      </div>

      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input
          className={inputClass}
          placeholder="Search title, number or requester"
          value={filters.search}
          maxLength={80}
          onChange={(event) => patch({ search: event.target.value })}
          aria-label="Search tickets"
        />
        <select
          className={inputClass}
          value={filters.status}
          onChange={(event) => patch({ status: event.target.value })}
          aria-label="Status"
        >
          <option value="">Any status</option>
          {ticketStatuses.map((status) => (
            <option key={status} value={status}>
              {ticketStatusLabels[status]}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          value={filters.priority}
          onChange={(event) => patch({ priority: event.target.value })}
          aria-label="Priority"
        >
          <option value="">Any priority</option>
          {ticketPriorities.map((priority) => (
            <option key={priority} value={priority}>
              {ticketPriorityLabels[priority]}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          value={filters.categoryId}
          onChange={(event) => patch({ categoryId: event.target.value })}
          aria-label="Category"
        >
          <option value="">Any category</option>
          {(ctx?.categories ?? []).map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
              {category.is_active ? "" : " (inactive)"}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          value={filters.branchId}
          onChange={(event) => patch({ branchId: event.target.value })}
          aria-label="Godown"
        >
          <option value="">Any godown</option>
          {(ctx?.godowns ?? []).map((godown) => (
            <option key={godown.id} value={godown.id}>
              {formatGodownLabel({ code: godown.code, name: godown.name })}
            </option>
          ))}
        </select>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Created from
          <input
            type="date"
            className={inputClass}
            value={filters.createdFrom}
            onChange={(event) => patch({ createdFrom: event.target.value })}
            aria-label="Created from"
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Created to
          <input
            type="date"
            className={inputClass}
            value={filters.createdTo}
            onChange={(event) => patch({ createdTo: event.target.value })}
            aria-label="Created to"
          />
        </label>
        <div className="flex items-end">
          <Button type="button" variant="outline" onClick={() => setFilters(emptyTicketFilters)}>
            Clear filters
          </Button>
        </div>
      </div>

      {list.isLoading ? <LoadingBlock label="Loading tickets" /> : null}
      {list.error ? (
        <p role="alert" className="text-sm text-destructive">
          {list.error.message}
        </p>
      ) : null}

      {list.data ? (
        items.length === 0 ? (
          <EmptyState
            title="No tickets"
            description="Tickets you are allowed to see will appear here once they are raised."
          />
        ) : layout === "board" ? (
          <>
            <TicketKanban items={items} />
            {total > items.length ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Showing the newest {items.length} of {total} tickets. Use the filters or the list to
                see the rest.
              </p>
            ) : null}
          </>
        ) : (
          <>
            <div className={tableShellClass}>
              <table className="w-full min-w-[60rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className={thClass}>Ticket</th>
                    <th className={thClass}>Title</th>
                    <th className={thClass}>Category</th>
                    <th className={thClass}>Where</th>
                    <th className={thClass}>Requester</th>
                    <th className={thClass}>Priority</th>
                    <th className={thClass}>Status</th>
                    <th className={thClass}>Estimate</th>
                    <th className={thClass}>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((ticket) => (
                    <tr key={ticket.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        <Link
                          className="font-medium underline-offset-2 hover:underline"
                          to={`/purchasing/tickets/${ticket.id}`}
                        >
                          {ticket.ticket_no}
                        </Link>
                      </td>
                      <td className="max-w-[18rem] px-4 py-3 break-words">{ticket.title}</td>
                      <td className="px-4 py-3">{ticket.category_name}</td>
                      <td className="px-4 py-3">
                        {ticket.scope_kind === "office"
                          ? "Office"
                          : formatGodownLabel({ code: ticket.branch_code, name: ticket.branch_name })}
                      </td>
                      <td className="px-4 py-3">{ticket.requester_name ?? "—"}</td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={ticketPriorityTone(ticket.priority)}>
                          {formatTicketPriority(ticket.priority)}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={ticketStatusTone(ticket.status)}>
                          {formatTicketStatus(ticket.status)}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3">
                        {ticket.is_financial ? formatRupees(ticket.estimated_amount) : "No spend"}
                      </td>
                      <td className="px-4 py-3">{formatDate(ticket.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={filters.page <= 1}
                onClick={() => setFilters((current) => ({ ...current, page: Math.max(1, current.page - 1) }))}
              >
                Previous
              </Button>
              <p className="text-sm text-muted-foreground">
                Page {filters.page} of {pageCount} · {total} tickets
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={filters.page >= pageCount}
                onClick={() =>
                  setFilters((current) => ({ ...current, page: Math.min(pageCount, current.page + 1) }))
                }
              >
                Next
              </Button>
            </div>
          </>
        )
      ) : null}

      {ctx?.can_manage_categories ? (
        <CategoryDialog
          open={categoriesOpen}
          onOpenChange={setCategoriesOpen}
          categories={ctx.categories}
        />
      ) : null}
    </section>
  )
}

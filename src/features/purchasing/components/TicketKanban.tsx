import { Link } from "react-router"
import { StatusBadge } from "@/components/shared/StatusBadge"
import type { TicketListItem } from "@/lib/purchasing/api"
import { formatRupees } from "@/lib/purchasing/money"
import {
  formatTicketPriority,
  formatTicketStatus,
  kanbanColumns,
  ticketPriorityTone,
  ticketStatusTone,
} from "@/lib/purchasing/rules"

/**
 * Read-only board. A ticket moves only through explicit actions on its own page,
 * so there is no drag and drop: dragging a card must never change money or approvals.
 */
export function TicketKanban({ items }: { items: TicketListItem[] }) {
  return (
    <div className="grid gap-3 overflow-x-auto pb-2 lg:grid-cols-3 xl:grid-cols-6">
      {kanbanColumns.map((column) => {
        const cards = items.filter((item) =>
          (column.statuses as string[]).includes(item.status),
        )
        return (
          <section
            key={column.id}
            aria-label={column.label}
            className="min-w-[14rem] rounded-2xl bg-muted/40 p-3 ring-1 ring-border"
          >
            <h2 className="mb-3 flex items-center justify-between text-sm font-semibold">
              <span>{column.label}</span>
              <span className="rounded-full bg-card px-2 py-0.5 text-xs text-muted-foreground ring-1 ring-border">
                {cards.length}
              </span>
            </h2>
            {cards.length === 0 ? (
              <p className="text-xs text-muted-foreground">No tickets</p>
            ) : (
              <ul className="grid gap-2">
                {cards.map((ticket) => (
                  <li key={ticket.id}>
                    <Link
                      to={`/purchasing/tickets/${ticket.id}`}
                      className="grid gap-1.5 rounded-xl bg-card p-3 text-sm ring-1 ring-border hover:ring-brand focus-visible:outline-2 focus-visible:outline-brand"
                    >
                      <span className="text-xs font-medium text-muted-foreground">
                        {ticket.ticket_no}
                      </span>
                      <span className="font-medium break-words">{ticket.title}</span>
                      <span className="flex flex-wrap gap-1">
                        <StatusBadge tone={ticketStatusTone(ticket.status)}>
                          {formatTicketStatus(ticket.status)}
                        </StatusBadge>
                        <StatusBadge tone={ticketPriorityTone(ticket.priority)}>
                          {formatTicketPriority(ticket.priority)}
                        </StatusBadge>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {ticket.scope_kind === "office" ? "Office" : (ticket.branch_name ?? "Godown")}
                        {" · "}
                        {ticket.requester_name ?? "Unknown"}
                      </span>
                      {ticket.is_financial ? (
                        <span className="text-xs font-medium">
                          {formatRupees(ticket.estimated_amount)}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

/**
 * Admin procurement queue: submitted requests waiting for approve / reject / hold.
 * Decisions are made on the request detail screen via pc_decide_ticket.
 */
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  tableShellClass,
  thClass,
} from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { listTickets } from "@/lib/purchasing/api"
import { formatRupees } from "@/lib/purchasing/money"
import {
  formatTicketPriority,
  formatTicketStatus,
  ticketPriorityTone,
  ticketStatusTone,
} from "@/lib/purchasing/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"

function formatDate(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString()
}

export function ApprovalsPage() {
  useDocumentTitle("Approvals")

  // Pending queue: submitted / under review / on hold — Admin decides on the detail page.
  const pending = useQuery({
    queryKey: ["purchasing-approvals", "pending"],
    queryFn: () =>
      listTickets({
        view: "all",
        status: "submitted",
        priority: "",
        categoryId: "",
        branchId: "",
        search: "",
        createdFrom: "",
        createdTo: "",
        page: 1,
        pageSize: 50,
      }),
  })

  const held = useQuery({
    queryKey: ["purchasing-approvals", "on_hold"],
    queryFn: () =>
      listTickets({
        view: "all",
        status: "on_hold",
        priority: "",
        categoryId: "",
        branchId: "",
        search: "",
        createdFrom: "",
        createdTo: "",
        page: 1,
        pageSize: 50,
      }),
  })

  const items = [...(pending.data?.items ?? []), ...(held.data?.items ?? [])].sort((a, b) =>
    (b.submitted_at ?? b.created_at).localeCompare(a.submitted_at ?? a.created_at),
  )
  const loading = pending.isLoading || held.isLoading
  const error = pending.error ?? held.error

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Approvals"
        description="Approve or reject procurement requests raised by Accounts. Approved requests show as Approved so Accounts can buy."
        action={
          <Button asChild variant="outline">
            <Link to="/purchasing/tickets">Open procurement</Link>
          </Button>
        }
      />

      {loading ? <LoadingBlock label="Loading approvals" /> : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <div className="rounded-2xl bg-card ring-1 ring-border">
          <EmptyState
            icon={ClipboardCheck}
            title="No pending procurement approvals"
            description="When Accounts submits a request, it appears here for Admin to approve or reject."
          />
        </div>
      ) : null}

      {!loading && items.length > 0 ? (
        <div className={tableShellClass}>
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className={thClass}>Request</th>
                <th className={thClass}>Title</th>
                <th className={thClass}>Requester</th>
                <th className={thClass}>Where</th>
                <th className={thClass}>Estimate</th>
                <th className={thClass}>Priority</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Submitted</th>
                <th className={`${thClass} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((ticket) => (
                <tr key={ticket.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-medium text-navy">{ticket.ticket_no}</td>
                  <td className="px-4 py-3 break-words">{ticket.title}</td>
                  <td className="px-4 py-3">{ticket.requester_name ?? "—"}</td>
                  <td className="px-4 py-3">
                    {ticket.scope_kind === "office"
                      ? "Office"
                      : formatGodownLabel({
                          code: ticket.branch_code,
                          name: ticket.branch_name,
                        })}
                  </td>
                  <td className="px-4 py-3">
                    {ticket.is_financial
                      ? formatRupees(ticket.estimated_amount)
                      : "—"}
                  </td>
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
                  <td className="px-4 py-3 whitespace-nowrap">
                    {formatDate(ticket.submitted_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button asChild size="sm">
                      <Link to={`/purchasing/tickets/${ticket.id}`}>Review</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

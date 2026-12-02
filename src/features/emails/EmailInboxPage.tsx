/**
 * Ops inbox: inbound mail forwarded from jeffin@hashadz.com via Resend.
 */
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import {
  FilterSelect,
  FilterToolbar,
  SearchField,
} from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  inboundEmailReviewLabels,
  type InboundEmailReviewStatus,
} from "@/lib/emails/rules"
import { listInboundEmails } from "@/lib/emails/api"
import type { StatusTone } from "@/components/shared/StatusBadge"

const reviewTone: Record<InboundEmailReviewStatus, StatusTone> = {
  new: "warning",
  reviewed: "success",
  ignored: "neutral",
}

function formatWhen(iso: string) {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

export function EmailInboxPage() {
  useDocumentTitle("Email inbox")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")

  const inbox = useQuery({
    queryKey: ["inbound-emails"],
    queryFn: listInboundEmails,
  })

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return (inbox.data ?? []).filter((row) => {
      if (statusFilter !== "all" && row.review_status !== statusFilter) {
        return false
      }
      if (!needle) return true
      const haystack = [
        row.from_address,
        row.subject ?? "",
        row.to_addresses.join(" "),
        row.text_body ?? "",
      ]
        .join(" ")
        .toLowerCase()
      return haystack.includes(needle)
    })
  }, [inbox.data, search, statusFilter])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email inbox"
        description="Order enquiries and other mail forwarded from jeffin@hashadz.com into SherlysOS via Resend."
      />

      <FilterToolbar>
        <SearchField
          value={search}
          onChange={setSearch}
          label="Search sender, subject, or body"
        />
        <FilterSelect
          label="Status"
          value={statusFilter}
          onChange={setStatusFilter}
        >
          <option value="all">All statuses</option>
          <option value="new">New</option>
          <option value="reviewed">Reviewed</option>
          <option value="ignored">Ignored</option>
        </FilterSelect>
      </FilterToolbar>

      {inbox.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading inbox…</p>
      ) : inbox.isError ? (
        <p className="text-sm text-destructive">
          {(inbox.error as Error).message || "Could not load inbox."}
        </p>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">No messages yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            After Resend receiving and Jeffin forwarding are live, inbound mail
            appears here for review.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Received</th>
                <th className="px-4 py-3 font-medium">From</th>
                <th className="px-4 py-3 font-medium">Subject</th>
                <th className="px-4 py-3 font-medium">Signals</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const enquiry = Boolean(row.extracted?.looks_like_order_enquiry)
                return (
                  <tr
                    key={row.id}
                    className="border-t border-border hover:bg-muted/30"
                  >
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                      {formatWhen(row.received_at)}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/emails/${row.id}`}
                        className="font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        {row.from_address}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/emails/${row.id}`}
                        className="text-foreground underline-offset-2 hover:underline"
                      >
                        {row.subject?.trim() || "(no subject)"}
                      </Link>
                      {row.attachment_count > 0 ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          {row.attachment_count} attachment
                          {row.attachment_count === 1 ? "" : "s"}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {enquiry ? "Order enquiry cue" : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge tone={reviewTone[row.review_status]}>
                        {inboundEmailReviewLabels[row.review_status]}
                      </StatusBadge>
                    </td>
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

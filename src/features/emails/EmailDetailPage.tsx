/**
 * Single inbound message: body + extracted enquiry signals + review actions.
 */
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  getInboundEmail,
  reviewInboundEmail,
} from "@/lib/emails/api"
import {
  inboundEmailReviewLabels,
  type InboundEmailReviewStatus,
} from "@/lib/emails/rules"
import { notify } from "@/lib/utilities/notify"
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

export function EmailDetailPage() {
  const { emailId = "" } = useParams()
  const queryClient = useQueryClient()

  const detail = useQuery({
    queryKey: ["inbound-emails", emailId],
    queryFn: () => getInboundEmail(emailId),
    enabled: Boolean(emailId),
  })

  useDocumentTitle(detail.data?.subject?.trim() || "Email")

  const review = useMutation({
    mutationFn: (status: InboundEmailReviewStatus) =>
      reviewInboundEmail({ emailId, reviewStatus: status }),
    onSuccess: async () => {
      notify.success("Review status updated.")
      await queryClient.invalidateQueries({ queryKey: ["inbound-emails"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (detail.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading message…</p>
  }

  if (detail.isError) {
    return (
      <p className="text-sm text-destructive">
        {(detail.error as Error).message || "Could not load this message."}
      </p>
    )
  }

  const row = detail.data
  if (!row) {
    return (
      <div className="space-y-4">
        <PageHeader title="Message not found" description="" />
        <Link to="/emails" className="text-sm underline">
          Back to inbox
        </Link>
      </div>
    )
  }

  const phones = row.extracted?.phones ?? []
  const keywords = row.extracted?.keyword_hits ?? []
  const bodyText =
    row.text_body?.trim() ||
    (row.html_body
      ? row.html_body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      : "")

  return (
    <div className="space-y-6">
      <PageHeader
        title={row.subject?.trim() || "(no subject)"}
        description={`From ${row.from_address} · ${formatWhen(row.received_at)}`}
      />

      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge tone={reviewTone[row.review_status]}>
          {inboundEmailReviewLabels[row.review_status]}
        </StatusBadge>
        <Button
          type="button"
          size="sm"
          disabled={review.isPending || row.review_status === "reviewed"}
          onClick={() => review.mutate("reviewed")}
        >
          Mark reviewed
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={review.isPending || row.review_status === "ignored"}
          onClick={() => review.mutate("ignored")}
        >
          Ignore
        </Button>
        <Link to="/emails" className="text-sm text-muted-foreground underline">
          Back to inbox
        </Link>
      </div>

      <dl className="grid gap-3 rounded-lg border border-border p-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-muted-foreground">To</dt>
          <dd>{row.to_addresses.join(", ") || "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">CC</dt>
          <dd>{row.cc_addresses.join(", ") || "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">
            Order enquiry cue
          </dt>
          <dd>
            {row.extracted?.looks_like_order_enquiry ? "Yes" : "No clear cue"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">
            Extracted phones
          </dt>
          <dd>{phones.length ? phones.join(", ") : "—"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs font-medium text-muted-foreground">Keywords</dt>
          <dd>{keywords.length ? keywords.join(", ") : "—"}</dd>
        </div>
      </dl>

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-foreground">Message</h2>
        <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/20 p-4 text-sm text-foreground">
          {bodyText || "(empty body)"}
        </pre>
      </section>
    </div>
  )
}

/**
 * Debit note detail — Accounts issues the document for the shopkeeper and prints it.
 */
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { DebitNoteDocument } from "@/features/invoices/DebitNoteDocument"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  debitNoteKeys,
  getShopReturnDebitNote,
  issueShopReturnDebitNote,
} from "@/lib/invoices/debit-notes-api"
import {
  debitNoteStatusLabel,
  debitNoteStatusTone,
  isDebitNoteStatus,
} from "@/lib/invoices/rules"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { notify } from "@/lib/utilities/notify"

export function DebitNoteDetailPage() {
  const { debitNoteId = "" } = useParams()
  const queryClient = useQueryClient()

  const detail = useQuery({
    queryKey: debitNoteKeys.detail(debitNoteId),
    queryFn: () => getShopReturnDebitNote(debitNoteId),
    enabled: Boolean(debitNoteId),
  })

  useDocumentTitle(
    detail.data ? `Debit note ${detail.data.note_number}` : "Debit note",
  )

  const issue = useMutation({
    mutationFn: () =>
      issueShopReturnDebitNote({
        debitNoteId,
        expectedVersion: detail.data?.version ?? 1,
      }),
    onSuccess: async (note) => {
      notify.success(`Debit note ${note.note_number} issued for the shopkeeper.`)
      await queryClient.invalidateQueries({ queryKey: debitNoteKeys.all })
    },
    onError: (caught) => {
      notify.error(toUserRpcMessage(caught))
    },
  })

  if (!debitNoteId) {
    return (
      <EmptyState
        title="Debit note not found"
        description="Open a debit note from the list."
      />
    )
  }

  if (detail.isLoading) {
    return <LoadingBlock label="Loading debit note" />
  }

  if (detail.error || !detail.data) {
    return (
      <section className="grid gap-3">
        <PageHeader title="Debit note" description="Could not load this document." />
        <p role="alert" className="text-sm text-destructive">
          {detail.error ? toUserRpcMessage(detail.error) : "Debit note not found."}
        </p>
        <Button asChild variant="outline">
          <Link to="/debit-notes">Back to debit notes</Link>
        </Button>
      </section>
    )
  }

  const row = detail.data
  const canIssue = row.status === "draft"

  return (
    <section className="grid min-w-0 gap-4">
      <PageHeader
        title={row.note_number}
        description={`${row.shop_name} · shop return ${row.damage_report_number}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/debit-notes">Back</Link>
            </Button>
            {canIssue ? (
              <Button
                type="button"
                disabled={issue.isPending}
                onClick={() => issue.mutate()}
              >
                {issue.isPending ? "Issuing…" : "Issue for shopkeeper"}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => window.print()}>
              Print
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge
          tone={
            isDebitNoteStatus(row.status)
              ? debitNoteStatusTone[row.status]
              : "info"
          }
        >
          {isDebitNoteStatus(row.status)
            ? debitNoteStatusLabel[row.status]
            : row.status}
        </StatusBadge>
        <span className="text-muted-foreground">
          {row.status === "issued"
            ? "Issued copy can be given to the shopkeeper."
            : "Issue when ready to hand to the shopkeeper."}
        </span>
      </div>

      <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border print:ring-0">
        <DebitNoteDocument row={row} />
      </div>
    </section>
  )
}

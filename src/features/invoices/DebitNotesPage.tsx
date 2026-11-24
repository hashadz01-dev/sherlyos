/**
 * Accounts list of shop-return Debit Notes + create from verified returns.
 */
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import {
  FilterSelect,
  FilterToolbar,
  SearchField,
} from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  createShopReturnDebitNote,
  debitNoteKeys,
  listShopReturnDebitNotes,
  listShopReturnDebitNoteSources,
} from "@/lib/invoices/debit-notes-api"
import {
  debitNoteStatusLabel,
  debitNoteStatusTone,
  formatInr,
  isDebitNoteStatus,
} from "@/lib/invoices/rules"
import { matchesSearch } from "@/lib/masters/filters"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { notify } from "@/lib/utilities/notify"

export function DebitNotesPage() {
  useDocumentTitle("Debit notes")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("all")

  const rowsQuery = useQuery({
    queryKey: debitNoteKeys.list(status),
    queryFn: () => listShopReturnDebitNotes(status),
  })

  const sourcesQuery = useQuery({
    queryKey: debitNoteKeys.sources,
    queryFn: () => listShopReturnDebitNoteSources(),
  })

  const create = useMutation({
    mutationFn: (damageReportId: string) =>
      createShopReturnDebitNote({
        damageReportId,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: async (note) => {
      notify.success(`Debit note ${note.note_number} prepared.`)
      await queryClient.invalidateQueries({ queryKey: debitNoteKeys.all })
      navigate(`/debit-notes/${note.id}`)
    },
    onError: (caught) => {
      notify.error(toUserRpcMessage(caught))
    },
  })

  const rows = (rowsQuery.data ?? []).filter((row) =>
    matchesSearch(search, [
      row.note_number,
      row.shop_name ?? "",
      row.damage_report_number ?? "",
      row.status,
    ]),
  )
  const sources = sourcesQuery.data ?? []

  return (
    <section className="min-w-0 grid gap-5">
      <PageHeader
        title="Debit notes"
        description="Accounts documents for verified shop returns. Priced from reviewed invoices and given to the shopkeeper when issued."
      />

      <section className="grid min-w-0 gap-3 rounded-2xl bg-card p-4 ring-1 ring-border">
        <div>
          <h2 className="text-sm font-semibold">Create from verified shop return</h2>
          <p className="text-xs text-muted-foreground">
            Only verified shop-return damage reports without an existing debit
            note appear here.
          </p>
        </div>
        {sourcesQuery.isLoading ? (
          <LoadingBlock label="Loading eligible shop returns" />
        ) : null}
        {sourcesQuery.error ? (
          <p role="alert" className="text-sm text-destructive">
            {toUserRpcMessage(sourcesQuery.error)}
          </p>
        ) : null}
        {!sourcesQuery.isLoading && sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No verified shop returns waiting for a debit note.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl ring-1 ring-border">
            {sources.map((source) => (
              <li
                key={source.damage_report_id}
                className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium break-words">
                    {source.shop_name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {source.report_number} · {source.returned_cases} cases ·{" "}
                    {source.godown_name}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={create.isPending}
                  onClick={() => create.mutate(source.damage_report_id)}
                >
                  Prepare debit note
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FilterToolbar>
        <SearchField label="Search debit notes" value={search} onChange={setSearch} />
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="all">All statuses</option>
          <option value="draft">Draft</option>
          <option value="issued">Issued</option>
          <option value="cancelled">Cancelled</option>
        </FilterSelect>
      </FilterToolbar>

      {rowsQuery.isLoading ? <LoadingBlock label="Loading debit notes" /> : null}
      {rowsQuery.error ? (
        <p role="alert" className="text-sm text-destructive">
          {toUserRpcMessage(rowsQuery.error)}
        </p>
      ) : null}
      {!rowsQuery.isLoading && rows.length === 0 ? (
        <EmptyState
          title="No debit notes"
          description="Prepare one from a verified shop-return damage report above."
        />
      ) : (
        <ul className="divide-y divide-slate-200/80 rounded-2xl bg-white ring-1 ring-slate-200/80">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                to={`/debit-notes/${row.id}`}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  <span className="block text-sm font-medium">{row.note_number}</span>
                  <span className="text-xs text-muted-foreground">
                    {row.shop_name} · {row.damage_report_number} ·{" "}
                    {row.returned_cases} cases · {formatInr(row.grand_total)}
                  </span>
                </span>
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
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

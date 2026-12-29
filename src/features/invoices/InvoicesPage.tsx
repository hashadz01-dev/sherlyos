import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DayInvoiceNotesForDate } from "@/features/invoices/DayInvoiceNotesForDate"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { FilterSelect, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  invoiceKeys,
  listInvoiceEligibleDispatches,
  listInvoiceNotes,
  prepareInvoiceNote,
} from "@/lib/invoices/api"
import {
  formatInr,
  invoiceAwaitingQueueCopy,
  invoiceEligibleDispatchStatusLabel,
  invoiceNoteStatusLabel,
  invoiceNoteStatusTone,
  invoiceNoteStatuses,
  invoiceNotesEmptyCopy,
  missingSellingPriceMessage,
  shouldShowInvoiceAwaitingQueue,
} from "@/lib/invoices/rules"
import { businessToday, formatDay, isIsoDay } from "@/lib/delivery-schedule/rules"
import { matchesSearch } from "@/lib/masters/filters"
import { listStatutorySellerIdentities, statutoryKeys } from "@/lib/statutory/api"
import { notify } from "@/lib/utilities/notify"

export function InvoicesPage() {
  useDocumentTitle("Invoice notes")
  const { can } = useAccess()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canPrepare = can("invoice_notes.prepare")
  const awaitingCopy = invoiceAwaitingQueueCopy(canPrepare)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("all")
  const [sheetDay, setSheetDay] = useState(() => businessToday())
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
    queryKey: invoiceKeys.list(status, "all", "all"),
    queryFn: () => listInvoiceNotes({ status }),
  })
  // Reviewers must see posted dispatches too; otherwise a delivered order
  // looks missing until Store Keeper prepares a draft.
  const eligible = useQuery({
    queryKey: invoiceKeys.eligible,
    queryFn: listInvoiceEligibleDispatches,
  })

  const prepare = useMutation({
    mutationFn: (dispatchId: string) =>
      prepareInvoiceNote({
        dispatchId,
        idempotencyKey: `prepare-${dispatchId}`,
        expectedVersion: 1,
      }),
    onSuccess: async (note) => {
      notify.success(`Invoice ${note.note_number} prepared.`)
      await queryClient.invalidateQueries({ queryKey: ["invoice-notes"] })
      await queryClient.invalidateQueries({ queryKey: invoiceKeys.eligible })
      // Store Keeper sends the driver copy from the note, so open it immediately.
      navigate(`/invoices/${note.id}`)
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const rows = (notes.data ?? []).filter((row) =>
    matchesSearch(search, [
      row.note_number,
      row.order_number,
      row.dispatch_number,
      row.shop_name,
      row.status,
    ]),
  )
  const showAwaitingQueue = shouldShowInvoiceAwaitingQueue(status)
  const awaitingRows = showAwaitingQueue
    ? (eligible.data ?? []).filter((row) =>
        matchesSearch(search, [
          row.order_number,
          row.dispatch_number,
          row.shop_name,
          row.status,
        ]),
      )
    : []
  const emptyNotes = invoiceNotesEmptyCopy(awaitingRows.length > 0, status)

  return (
    <section className="min-w-0">
      <PageHeader
        title="Invoice notes"
        description="The sales invoice note lists every shop invoice on each driver's run for the chosen day, with HSN and GST once those details are approved. Open a note to review, send, or record the Tally number."
        action={
          <Button asChild>
            <Link to={`/invoices/day?date=${sheetDay}`}>Print day invoice note</Link>
          </Button>
        }
      />

      <div className="mb-8 grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm font-medium">Day invoice note · {formatDay(sheetDay)}</h2>
          <label className="grid gap-1.5 text-sm font-medium">
            Invoice day
            <input
              type="date"
              className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
              value={sheetDay}
              onChange={(event) => {
                if (isIsoDay(event.target.value)) setSheetDay(event.target.value)
              }}
              aria-label="Invoice day"
            />
          </label>
        </div>
        <DayInvoiceNotesForDate day={sheetDay} seller={seller} />
      </div>

      <FilterToolbar>
        <SearchField label="Search invoice notes" value={search} onChange={setSearch} />
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="all">All statuses</option>
          {invoiceNoteStatuses.map((value) => (
            <option key={value} value={value}>
              {invoiceNoteStatusLabel[value]}
            </option>
          ))}
        </FilterSelect>
      </FilterToolbar>

      {showAwaitingQueue && eligible.isLoading ? (
        <LoadingBlock label="Loading confirmed dispatches" />
      ) : null}
      {showAwaitingQueue && eligible.error ? (
        <p role="alert" className="mb-6 text-sm text-destructive">
          {eligible.error.message}
        </p>
      ) : null}
      {showAwaitingQueue && !eligible.isLoading && !eligible.error ? (
        <div className="mb-6 rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
          <h2 className="text-sm font-semibold">{awaitingCopy.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{awaitingCopy.description}</p>
          {awaitingRows.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No confirmed dispatches are waiting for an invoice.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-200/80">
              {awaitingRows.map((row) => (
                <li
                  key={row.dispatch_id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <Link
                      to={`/orders/${row.order_id}`}
                      className="text-sm"
                    >
                      <span className="font-medium">{row.order_number}</span>
                      <span className="text-muted-foreground">
                        {` · ${row.dispatch_number} · ${row.shop_name}`}
                      </span>
                    </Link>
                    {missingSellingPriceMessage(row.missing_selling_prices) ? (
                      <p role="status" className="mt-1 text-sm text-destructive">
                        {missingSellingPriceMessage(row.missing_selling_prices)}
                      </p>
                    ) : null}
                  </div>
                  <span className="flex items-center gap-2">
                    <StatusBadge tone="info">
                      {invoiceEligibleDispatchStatusLabel[row.status] ?? row.status}
                    </StatusBadge>
                    {canPrepare ? (
                      <Button
                        type="button"
                        onClick={() => prepare.mutate(row.dispatch_id)}
                        disabled={
                          prepare.isPending ||
                          (row.missing_selling_prices?.length ?? 0) > 0
                        }
                      >
                        Prepare invoice
                      </Button>
                    ) : (
                      <StatusBadge tone="warning">Awaiting invoice</StatusBadge>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {notes.isLoading ? <LoadingBlock label="Loading invoice notes" /> : null}
      {notes.error ? (
        <p role="alert" className="text-sm text-destructive">
          {notes.error.message}
        </p>
      ) : null}
      {!notes.isLoading && rows.length === 0 ? (
        <EmptyState title={emptyNotes.title} description={emptyNotes.description} />
      ) : (
        <ul className="divide-y divide-slate-200/80 rounded-2xl bg-white ring-1 ring-slate-200/80">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                to={`/invoices/${row.id}`}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  <span className="block text-sm font-medium">{row.note_number}</span>
                  <span className="text-xs text-muted-foreground">
                    {row.order_number ? `${row.order_number} · ` : ""}
                    {row.shop_name} · {row.billed_cases} cases · {formatInr(row.grand_total)}
                  </span>
                </span>
                <StatusBadge tone={invoiceNoteStatusTone[row.status]}>
                  {invoiceNoteStatusLabel[row.status]}
                </StatusBadge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

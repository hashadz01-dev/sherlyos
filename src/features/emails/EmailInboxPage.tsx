/**
 * Operations email inbox for jeffin@hashadz.com, with these Show views:
 *  - Order / Restock / Send / All inbox — Gmail (and supplier tiles for Restock).
 *  - Purchase orders — likely PO emails from Gmail, plus the queue of POs already extracted.
 * Messages load live through the gmail-inbox Edge Function and are not copied into the database.
 * Mail is sent through the same function (Gmail send), from the compose window.
 */
import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Link, useSearchParams } from "react-router"
import {
  useInfiniteQuery,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query"
import { Paperclip, RefreshCw, SquarePen } from "lucide-react"
import { CountBadge } from "@/components/shared/CountBadge"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ComposeMailDialog } from "@/features/emails/ComposeMailDialog"
import { RestockSuppliers } from "@/features/emails/RestockSuppliers"
import { SentThreads } from "@/features/emails/SentThreads"
import { PoQueuePanel } from "@/features/po-intake/PoQueuePage"
import { FilterToolbar } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  classifyGmailMessages,
  getGmailMessage,
  GmailInboxError,
  listGmailInbox,
  type GmailInboxPage,
  type OrderCheck,
} from "@/lib/emails/api"
import {
  draftForSupplier,
  EMPTY_DRAFT,
  type ComposeDraft,
  type RestockSupplier,
} from "@/lib/emails/compose"
import { formatMailDate, parseSender } from "@/lib/emails/format"
import { templateForSupplier, type RestockContext } from "@/lib/emails/restock-templates"
import { pendingAriaLabel } from "@/lib/notifications/nav-counts"
import { useNavNotificationCounts } from "@/lib/notifications/use-nav-notification-counts"
import { looksLikePurchaseOrderMail } from "@/lib/po-intake/classify"
import { syncPurchaseOrdersFromMail } from "@/lib/po-intake/sync"

/**
 * The views, shown as a segmented filter box: Order, Restock, Send, All inbox, Purchase orders.
 * Send lists the mail the company sent (Gmail's SENT label). Purchase orders searches Gmail for
 * PO mail and still shows the extracted queue underneath.
 * Persisted in ?view= so /emails?view=po and /po-intake redirects land on the same tab.
 */
type InboxView = "order" | "restock" | "sent" | "all" | "po"
const VIEWS: Array<{ value: InboxView; label: string }> = [
  { value: "order", label: "Order" },
  { value: "restock", label: "Restock" },
  { value: "sent", label: "Send" },
  { value: "all", label: "All inbox" },
  { value: "po", label: "Purchase orders" },
]

/** Gmail label each mail view reads. Order and Purchase orders are filters over the received mail. */
const VIEW_LABEL: Record<"order" | "sent" | "all" | "po", "INBOX" | "SENT"> = {
  all: "INBOX",
  order: "INBOX",
  sent: "SENT",
  po: "INBOX",
}

function parseInboxView(raw: string | null): InboxView {
  if (raw === "restock" || raw === "sent" || raw === "all" || raw === "po") return raw
  return "order"
}

/**
 * The Order view only looks at mail from 1 December 2026 onwards. Gmail is asked for mail from the
 * day before, so the server sends nothing older. The exact cut-off is then applied to each message's
 * date in the browser's time zone, which covers any time-zone difference at midnight.
 */
const ORDER_VIEW_SERVER_FILTER = "after:2026/11/30"
const ORDER_VIEW_START = new Date(2026, 11, 1)

/**
 * Purchase orders only asks Gmail for mail that looks like a customer PO: the words in the
 * subject or body, or a file named like a purchase order. Search is added on top.
 */
export const PO_VIEW_SERVER_FILTER =
  '(subject:"purchase order" OR subject:po OR "purchase order" OR filename:po OR filename:purchase)'

/** True when a message was received on or after ORDER_VIEW_START. Messages with no date are left out. */
function isInOrderWindow(date: string | null) {
  if (!date) return false
  return new Date(date).getTime() >= ORDER_VIEW_START.getTime()
}

/** Messages checked per request. The server accepts up to 12. */
const CHECK_CHUNK = 10

/**
 * The Order view filters loaded mail, so it keeps loading older pages until it has this many
 * order emails or reaches the page cap. After the cap, "Load older mail" continues by hand.
 */
const ORDER_VIEW_TARGET = 10
const ORDER_VIEW_MAX_PAGES = 8

/**
 * What the compose window opens with. `id` makes a fresh window (and fresh state) for each opening.
 * `restock` is set when a supplier was chosen: the message then comes from that supplier's template.
 */
type ComposeSession = { id: number; title: string; draft: ComposeDraft; restock?: RestockContext }

/** How often the open inbox looks for new mail. Gmail is read live, so there is nothing to sync on a schedule. */
const NEW_MAIL_POLL_MS = 30_000

export function EmailInboxPage() {
  const [params, setParams] = useSearchParams()
  const view = parseInboxView(params.get("view"))
  useDocumentTitle(view === "po" ? "Purchase orders" : "Email inbox")

  const [searchInput, setSearchInput] = useState("")
  const [appliedSearch, setAppliedSearch] = useState("")
  // Restock has its own search text: it filters the supplier tiles as you type, and never reaches Gmail.
  const [supplierSearch, setSupplierSearch] = useState("")
  const [compose, setCompose] = useState<ComposeSession | null>(null)
  const [composeOpen, setComposeOpen] = useState(false)
  const counts = useNavNotificationCounts()

  /** Keep the Show control and ?view= in sync (Order omits the param). */
  function setView(next: InboxView) {
    if (next === view) return
    const nextParams = new URLSearchParams(params)
    if (next === "order") nextParams.delete("view")
    else nextParams.set("view", next)
    setParams(nextParams, { replace: true })
    // Each view searches its own list, so a leftover query from another tab is cleared.
    setSearchInput("")
    setAppliedSearch("")
  }

  // Restock is supplier tiles, not a mail list — skip Gmail while it is open.
  const mailActive = view !== "restock"

  // Gmail does the searching. Order and Purchase orders add their own server filter on top.
  const gmailQuery = appliedSearch
  const mailLabel =
    view === "order" || view === "sent" || view === "all" || view === "po"
      ? VIEW_LABEL[view]
      : "INBOX"
  // The Order view adds the date limit. Purchase orders limits Gmail to likely PO mail.
  const viewQuery =
    view === "order"
      ? [gmailQuery, ORDER_VIEW_SERVER_FILTER].filter(Boolean).join(" ")
      : view === "po"
        ? [gmailQuery, PO_VIEW_SERVER_FILTER].filter(Boolean).join(" ")
        : gmailQuery

  /** Open a fresh compose window. A new id remounts it, so an earlier draft never leaks into the next. */
  function openCompose(title: string, draft: ComposeDraft, restock?: RestockContext) {
    setCompose((current) => ({ id: (current?.id ?? 0) + 1, title, draft, restock }))
    setComposeOpen(true)
  }

  /** A supplier tile opens the restock template for that supplier, with its email already in To. */
  function composeToSupplier(supplier: RestockSupplier) {
    openCompose(`Message to ${supplier.name}`, draftForSupplier(supplier), {
      supplierName: supplier.name,
      template: templateForSupplier(supplier.name),
    })
  }

  const inbox = useInfiniteQuery({
    // The label is part of the key, so Send and Inbox never share cached pages.
    queryKey: ["gmail-inbox", mailLabel, viewQuery],
    queryFn: ({ pageParam }) =>
      listGmailInbox({ query: viewQuery, pageToken: pageParam, label: mailLabel }),
    enabled: mailActive,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextPageToken ?? undefined,
    staleTime: 60_000,
    // Coming back from a message shows the list instantly. Refresh is a button, because refetching
    // an infinite list re-reads every page that was loaded.
    gcTime: 15 * 60_000,
    refetchOnWindowFocus: false,
    // Setup and permission problems will not fix themselves on retry.
    retry: (count, error) => !(error instanceof GmailInboxError) && count < 2,
  })

  // Empty in Restock, so no order checks are requested for mail that is not on screen.
  const rows = useMemo(
    () =>
      mailActive ? (inbox.data?.pages ?? []).flatMap((page) => page.messages) : [],
    [inbox.data, mailActive],
  )

  // The list shows first. Rows the server has not checked for orders yet are checked afterwards, in groups,
  // and the server caches each answer so the next load shows it straight away.
  const pendingGroups = useMemo(() => {
    // Send and Purchase orders never show the order column, so their mail is not checked.
    const ids =
      view === "sent" || view === "po"
        ? []
        : rows.filter((row) => !row.orderCheck).map((row) => row.id)
    const groups: string[][] = []
    for (let start = 0; start < ids.length; start += CHECK_CHUNK) {
      groups.push(ids.slice(start, start + CHECK_CHUNK))
    }
    return groups
  }, [rows, view])

  const checked = useQueries({
    queries: pendingGroups.map((ids) => ({
      queryKey: ["gmail-order-checks", ids],
      queryFn: () => classifyGmailMessages(ids),
      staleTime: Infinity,
      gcTime: 15 * 60_000,
      retry: false,
    })),
    combine: (results) => {
      const checks: Record<string, OrderCheck> = {}
      const failed: Record<string, true> = {}
      results.forEach((result, index) => {
        if (result.data) Object.assign(checks, result.data.checks)
        if (result.isError) for (const id of pendingGroups[index] ?? []) failed[id] = true
      })
      return { checks, failed }
    },
  })

  // Order view: only messages the check marked Yes (the list's cached answer, or the one just checked).
  // All inbox: everything loaded.
  // Order view: orders received since 1 Dec 2026 only. Purchase orders keeps mail that looks like a PO.
  // All inbox and Send: everything loaded.
  const visibleRows = useMemo(
    () =>
      view === "order"
        ? rows.filter(
            (row) =>
              isInOrderWindow(row.date) &&
              (row.orderCheck ?? checked.checks[row.id])?.isOrder,
          )
        : view === "po"
          ? rows.filter((row) =>
              looksLikePurchaseOrderMail({
                subject: row.subject,
                snippet: row.snippet,
                hasAttachments: row.hasAttachments,
              }),
            )
          : rows,
    [view, rows, checked.checks],
  )
  // Rows still waiting on their check could turn out to be orders.
  const checksPending = rows.some(
    (row) => !(row.orderCheck ?? checked.checks[row.id]) && !checked.failed[row.id],
  )
  const loadedPages = inbox.data?.pages.length ?? 0
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = inbox
  // True while the Order view can still turn up order emails by itself (checks running or pages left to read).
  const searchingOrders =
    view === "order" &&
    (checksPending || isFetchingNextPage || (hasNextPage && loadedPages < ORDER_VIEW_MAX_PAGES))

  /**
   * Order view keeps reading older mail until it has enough order emails to fill the screen.
   * It waits for each page's checks first, so it never races ahead of the filter, and stops at the page cap.
   */
  useEffect(() => {
    if (view !== "order") return
    if (!hasNextPage || isFetchingNextPage || checksPending) return
    if (visibleRows.length >= ORDER_VIEW_TARGET || loadedPages >= ORDER_VIEW_MAX_PAGES) return
    void fetchNextPage()
  }, [view, hasNextPage, isFetchingNextPage, fetchNextPage, checksPending, visibleRows.length, loadedPages])

  const queryClient = useQueryClient()

  // Purchase-order mail is synced as soon as the inbox sees it: the attachment is read and the
  // analyzed buyer, PO number, and lines land in the queue. Shop-order Yes/No is a separate check.
  const poMailKey = rows
    .filter((row) =>
      looksLikePurchaseOrderMail({
        subject: row.subject,
        snippet: row.snippet,
        hasAttachments: row.hasAttachments,
      }),
    )
    .map((row) => row.id)
    .join(",")
  const poSync = useQuery({
    queryKey: ["po-mail-sync", poMailKey],
    enabled: mailActive && view !== "sent" && poMailKey.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const synced = await syncPurchaseOrdersFromMail(rows)
      await queryClient.invalidateQueries({ queryKey: ["po-queue"] })
      return synced
    },
  })

  /**
   * Looks for new mail while the inbox is open. Only the newest page is read, and any message not
   * in the list yet is put at the top, so the pages already loaded are not read again.
   * It pauses while the tab is hidden and checks straight away when the tab comes back.
   */
  useEffect(() => {
    if (!inbox.isSuccess || !mailActive) return
    const key = ["gmail-inbox", mailLabel, viewQuery]
    let running = false
    let cancelled = false

    async function checkForNewMail() {
      if (document.hidden || running) return
      running = true
      try {
        const head = await listGmailInbox({ query: viewQuery, label: mailLabel })
        if (cancelled) return
        let needsFullRefresh = false
        queryClient.setQueryData<InfiniteData<GmailInboxPage, string | undefined>>(key, (old) => {
          if (!old || old.pages.length === 0) return old
          const known = new Set(old.pages.flatMap((page) => page.messages.map((m) => m.id)))
          const fresh = head.messages.filter((message) => !known.has(message.id))
          if (fresh.length === 0) return old
          // Every message on the newest page is new, so some may sit between it and the old list.
          if (fresh.length === head.messages.length) {
            needsFullRefresh = true
            return old
          }
          const [first, ...rest] = old.pages
          return { ...old, pages: [{ ...first, messages: [...fresh, ...first.messages] }, ...rest] }
        })
        if (needsFullRefresh) await queryClient.invalidateQueries({ queryKey: key })
      } catch {
        // A failed check is not shown. The next tick tries again.
      } finally {
        running = false
      }
    }

    const timer = window.setInterval(() => void checkForNewMail(), NEW_MAIL_POLL_MS)
    const onVisible = () => {
      if (!document.hidden) void checkForNewMail()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [inbox.isSuccess, mailActive, mailLabel, viewQuery, queryClient])

  /**
   * Start loading a message as soon as the pointer or keyboard reaches its row.
   * The message page uses the same query key, so opening it is usually instant.
   */
  function prefetchMessage(id: string) {
    void queryClient.prefetchQuery({
      queryKey: ["gmail-message", id],
      queryFn: () => getGmailMessage(id),
      staleTime: 5 * 60_000,
    })
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault()
    setAppliedSearch(searchInput.trim())
  }

  const error = inbox.error instanceof GmailInboxError ? inbox.error : null
  const notConnected = error?.code === "not_connected"

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email inbox"
        description={
          view === "po"
            ? "Search mail for purchase-order emails. Matching mail is synced from Gmail, and the analyzed purchase info is shown below for review."
            : "Mail received at jeffin@hashadz.com, read live from Gmail. Open a message to read it and check it for order enquiries, or use Restock to write to a supplier. Creating the shop order stays a manual step."
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* Purchase orders is a find-and-extract view; compose stays on the mail tabs. */}
            {view === "po" ? null : (
              <Button type="button" onClick={() => openCompose("New message", EMPTY_DRAFT)}>
                <SquarePen aria-hidden="true" />
                Compose
              </Button>
            )}
            {mailActive ? (
              <Button
                type="button"
                variant="outline"
                disabled={inbox.isFetching}
                onClick={() => void inbox.refetch()}
              >
                <RefreshCw
                  className={inbox.isFetching ? "animate-spin" : undefined}
                  aria-hidden="true"
                />
                Refresh
              </Button>
            ) : null}
          </div>
        }
      />

      <FilterToolbar>
        {/* Mail views, including Purchase orders, search Gmail on submit. Restock filters supplier tiles live. */}
        {mailActive ? (
          <form
            onSubmit={submitSearch}
            className="grid min-w-[16rem] max-w-xl flex-[1_1_16rem] gap-1.5 text-sm font-medium"
          >
            <label htmlFor="inbox-search" className="leading-none">
              Search mail
            </label>
            <div className="flex gap-2">
              <Input
                id="inbox-search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={
                  view === "po"
                    ? 'Sender, subject, words — or subject:"purchase order"'
                    : "Sender, subject, words — or from:name subject:order"
                }
                className="h-10"
              />
              <Button type="submit" variant="outline" className="h-10">
                Search
              </Button>
            </div>
          </form>
        ) : view === "restock" ? (
          <div className="grid min-w-[16rem] max-w-xl flex-[1_1_16rem] gap-1.5 text-sm font-medium">
            <label htmlFor="supplier-search" className="leading-none">
              Search suppliers
            </label>
            <Input
              id="supplier-search"
              value={supplierSearch}
              onChange={(event) => setSupplierSearch(event.target.value)}
              placeholder="Supplier name or email"
              className="h-10"
            />
          </div>
        ) : null}
        {/* Segmented filter box: one rounded rectangle, the chosen view filled in. */}
        <div className="grid gap-1.5 text-sm font-medium">
          <span id="inbox-view-label" className="leading-none">
            Show
          </span>
          <div
            role="group"
            aria-labelledby="inbox-view-label"
            className="inline-flex h-10 max-w-full flex-wrap rounded-xl border border-input bg-muted/30 p-0.5"
          >
            {VIEWS.map((option) => {
              const poCount = option.value === "po" ? counts.emailPo : 0
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={view === option.value}
                  aria-label={pendingAriaLabel(option.label, poCount)}
                  onClick={() => setView(option.value)}
                  className={`inline-flex items-center gap-1.5 rounded-[0.65rem] px-3 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:px-4 ${
                    view === option.value
                      ? "bg-brand font-medium text-white shadow-sm"
                      : "font-normal text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {option.label}
                  <CountBadge
                    count={poCount}
                    tone={view === option.value ? "onDark" : "tab"}
                  />
                </button>
              )
            })}
          </div>
        </div>
      </FilterToolbar>

      {view === "po" ? (
        <h2 className="text-sm font-medium text-foreground">Purchase-order emails</h2>
      ) : null}

      {view === "restock" ? (
        <RestockSuppliers onCompose={composeToSupplier} search={supplierSearch} />
      ) : inbox.isLoading ? (
        // Placeholder rows keep the layout steady while Gmail answers.
        <div aria-busy="true" className="space-y-3">
          <p className="sr-only">Loading inbox…</p>
          <div className="overflow-hidden rounded-lg border border-border">
            {Array.from({ length: 8 }, (_, index) => (
              <div
                key={index}
                className="flex items-center gap-4 border-t border-border px-4 py-4 first:border-t-0"
              >
                <div className="h-4 w-36 animate-pulse rounded bg-muted" />
                <div className="h-4 flex-1 animate-pulse rounded bg-muted" />
                <div className="h-4 w-12 animate-pulse rounded bg-muted" />
              </div>
            ))}
          </div>
        </div>
      ) : notConnected ? (
        <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">Gmail is not connected yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect jeffin@hashadz.com once with the steps in docs/gmail-inbox.md. Mail
            appears here after that.
          </p>
        </div>
      ) : inbox.isError ? (
        <p className="text-sm text-destructive">
          {inbox.error.message || "Could not load the inbox."}
        </p>
      ) : view === "sent" ? (
        // Send: one row per conversation, opened to show its messages stacked one above the other.
        <SentThreads
          rows={rows}
          hasNextPage={Boolean(hasNextPage)}
          isFetchingNextPage={isFetchingNextPage}
          onLoadOlder={() => void fetchNextPage()}
          onPrefetch={prefetchMessage}
        />
      ) : visibleRows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
          {view === "order" && rows.length > 0 ? (
            // Mail is loaded but none is an order (yet): the check or the next page may still find some.
            searchingOrders ? (
              <p className="text-sm font-medium text-foreground">Looking for order emails…</p>
            ) : (
              <>
                <p className="text-sm font-medium text-foreground">No order emails found</p>
                {hasNextPage ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-4"
                    disabled={isFetchingNextPage}
                    onClick={() => void fetchNextPage()}
                  >
                    {isFetchingNextPage ? "Loading…" : "Load older mail"}
                  </Button>
                ) : null}
              </>
            )
          ) : (
            <>
              <p className="text-sm font-medium text-foreground">
                {view === "po" ? "No purchase-order emails found" : "No messages found"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {/* The Send view has its own empty state in SentThreads, so this is Order, All inbox, or Purchase orders. */}
                {gmailQuery
                  ? "Nothing in this view matches this search."
                  : view === "po"
                    ? "Search by sender or subject, or open All inbox if the mail does not look like a purchase order."
                    : "The inbox is empty."}
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">From</th>
                  <th className="px-4 py-3 font-medium">Subject</th>
                  {view === "po" ? null : <th className="px-4 py-3 font-medium">Order</th>}
                  <th className="px-4 py-3 text-right font-medium">Received</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const sender = parseSender(row.from)
                  // The server's answer: Yes when the mail names a catalogue product with a quantity.
                  const check = row.orderCheck ?? checked.checks[row.id] ?? null
                  const weight = row.unread ? "font-semibold text-foreground" : "text-foreground"
                  return (
                    <tr
                      key={row.id}
                      onMouseEnter={() => prefetchMessage(row.id)}
                      onFocus={() => prefetchMessage(row.id)}
                      className="border-t border-border align-top hover:bg-muted/30"
                    >
                      <td className={`max-w-[14rem] truncate px-4 py-3 ${weight}`}>
                        <Link
                          to={`/emails/${row.id}`}
                          title={sender.address}
                          className="underline-offset-2 hover:underline"
                        >
                          {sender.name || "(unknown sender)"}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          to={`/emails/${row.id}`}
                          className={`underline-offset-2 hover:underline ${weight}`}
                        >
                          {row.subject.trim() || "(no subject)"}
                        </Link>
                        {row.hasAttachments ? (
                          <Paperclip
                            className="ml-2 inline size-3.5 text-muted-foreground"
                            aria-label="Has attachments"
                          />
                        ) : null}
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                          {row.snippet}
                        </p>
                      </td>
                      {view === "po" ? null : (
                        <td className="px-4 py-3">
                          {looksLikePurchaseOrderMail({
                            subject: row.subject,
                            snippet: row.snippet,
                            hasAttachments: row.hasAttachments,
                          }) ? (
                            <span title="Purchase order. The attachment is synced and analyzed.">
                              <StatusBadge tone="info">PO</StatusBadge>
                            </span>
                          ) : check ? (
                            <span title={check.reason}>
                              <StatusBadge tone={check.isOrder ? "warning" : "neutral"}>
                                {check.isOrder ? "Yes" : "No"}
                              </StatusBadge>
                            </span>
                          ) : checked.failed[row.id] ? (
                            <span
                              title="Could not check this message. Refresh to try again."
                              className="text-muted-foreground"
                            >
                              —
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">Checking…</span>
                          )}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-4 py-3 text-right text-muted-foreground">
                        {formatMailDate(row.date)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
            <span>
              {view === "order"
                ? `Showing ${visibleRows.length} order emails from ${rows.length} messages`
                : view === "po"
                  ? `Showing ${visibleRows.length} purchase-order emails`
                  : `Showing ${rows.length} messages`}
            </span>
            {hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
              >
                {isFetchingNextPage ? "Loading…" : "Load older mail"}
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {/* Analyzed purchase orders stay under the mail list, with the lines read from each attachment. */}
      {view === "po" ? (
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-foreground">Purchase info</h2>
          <PoQueuePanel
            syncing={poSync.isFetching}
            syncError={
              poSync.error instanceof Error
                ? poSync.error.message
                : poSync.data?.errors[0] ?? null
            }
          />
        </div>
      ) : null}

      {/* Keyed by session so every opening starts from its own draft (blank, or a supplier's address). */}
      {compose ? (
        <ComposeMailDialog
          key={compose.id}
          open={composeOpen}
          onOpenChange={setComposeOpen}
          title={compose.title}
          initialDraft={compose.draft}
          restock={compose.restock}
        />
      ) : null}
    </div>
  )
}

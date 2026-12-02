/**
 * Operations email inbox: a read-only view of the jeffin@hashadz.com Gmail inbox.
 * Messages load live through the gmail-inbox Edge Function and are not copied into the database.
 */
import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Link } from "react-router"
import {
  useInfiniteQuery,
  useQueries,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query"
import { Paperclip, RefreshCw } from "lucide-react"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FilterSelect, FilterToolbar } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  classifyGmailMessages,
  getGmailMessage,
  GmailInboxError,
  listGmailInbox,
  type GmailInboxPage,
  type OrderCheck,
} from "@/lib/emails/api"
import { formatMailDate, parseSender } from "@/lib/emails/format"

/** Quick filters expressed in Gmail search syntax. */
const SHOW_FILTERS: Record<string, { label: string; query: string }> = {
  all: { label: "All inbox mail", query: "" },
  unread: { label: "Unread", query: "is:unread" },
  attachments: { label: "With attachments", query: "has:attachment" },
}

/** Messages checked per request. The server accepts up to 12. */
const CHECK_CHUNK = 10

/** How often the open inbox looks for new mail. Gmail is read live, so there is nothing to sync on a schedule. */
const NEW_MAIL_POLL_MS = 30_000

export function EmailInboxPage() {
  useDocumentTitle("Email inbox")
  const [searchInput, setSearchInput] = useState("")
  const [appliedSearch, setAppliedSearch] = useState("")
  const [show, setShow] = useState("all")

  // Gmail does the searching, so the filter and the typed search are joined into one query.
  const gmailQuery = useMemo(
    () => [SHOW_FILTERS[show]?.query, appliedSearch].filter(Boolean).join(" "),
    [show, appliedSearch],
  )

  const inbox = useInfiniteQuery({
    queryKey: ["gmail-inbox", gmailQuery],
    queryFn: ({ pageParam }) =>
      listGmailInbox({ query: gmailQuery, pageToken: pageParam }),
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

  const rows = useMemo(
    () => (inbox.data?.pages ?? []).flatMap((page) => page.messages),
    [inbox.data],
  )

  // The list shows first. Rows the server has not checked for orders yet are checked afterwards, in groups,
  // and the server caches each answer so the next load shows it straight away.
  const pendingGroups = useMemo(() => {
    const ids = rows.filter((row) => !row.orderCheck).map((row) => row.id)
    const groups: string[][] = []
    for (let start = 0; start < ids.length; start += CHECK_CHUNK) {
      groups.push(ids.slice(start, start + CHECK_CHUNK))
    }
    return groups
  }, [rows])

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

  const queryClient = useQueryClient()

  /**
   * Looks for new mail while the inbox is open. Only the newest page is read, and any message not
   * in the list yet is put at the top, so the pages already loaded are not read again.
   * It pauses while the tab is hidden and checks straight away when the tab comes back.
   */
  useEffect(() => {
    if (!inbox.isSuccess) return
    const key = ["gmail-inbox", gmailQuery]
    let running = false
    let cancelled = false

    async function checkForNewMail() {
      if (document.hidden || running) return
      running = true
      try {
        const head = await listGmailInbox({ query: gmailQuery })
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
  }, [inbox.isSuccess, gmailQuery, queryClient])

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
        description="Mail received at jeffin@hashadz.com, read live from Gmail. Open a message to read it and check it for order enquiries. Creating the shop order stays a manual step."
        action={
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
        }
      />

      <FilterToolbar>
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
              placeholder="Sender, subject, words — or from:name subject:order"
              className="h-10"
            />
            <Button type="submit" variant="outline" className="h-10">
              Search
            </Button>
          </div>
        </form>
        <FilterSelect label="Show" value={show} onChange={setShow}>
          {Object.entries(SHOW_FILTERS).map(([value, filter]) => (
            <option key={value} value={value}>
              {filter.label}
            </option>
          ))}
        </FilterSelect>
      </FilterToolbar>

      {inbox.isLoading ? (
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
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">No messages found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {gmailQuery
              ? "Nothing in the inbox matches this search."
              : "The inbox is empty."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-hidden rounded-lg border border-border">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">From</th>
                  <th className="px-4 py-3 font-medium">Subject</th>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 text-right font-medium">Received</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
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
                      <td className="px-4 py-3">
                        {check ? (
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
            <span>Showing {rows.length} messages</span>
            {inbox.hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                disabled={inbox.isFetchingNextPage}
                onClick={() => void inbox.fetchNextPage()}
              >
                {inbox.isFetchingNextPage ? "Loading…" : "Load older mail"}
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

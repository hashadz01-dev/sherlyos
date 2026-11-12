import { useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { FilterSelect, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { matchesSearch } from "@/lib/masters/filters"
import {
  listDailyStockVerificationSummary,
  listStockVerifications,
  type VerificationSummary,
} from "@/lib/verification/api"
import {
  missingVerificationNotice,
  queueLabel,
  type VerificationStatus,
} from "@/lib/verification/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"

const statusTone: Record<VerificationStatus, StatusTone> = {
  draft: "neutral",
  counting: "info",
  submitted: "info",
  recount: "warning",
  review: "warning",
  closed: "success",
}

type QueueFilter =
  | "all"
  | "draft"
  | "submitted"
  | "returned"
  | "completed"
  | "pending_review"

export function StockVerificationPage() {
  useDocumentTitle("Daily stock verification")
  const { can } = useAccess()
  const canStart = can("stock.count.start") || can("stock.verify")
  const canManage = can("stock.verify") || can("operations.monitor")
  const [search, setSearch] = useState("")
  const [queue, setQueue] = useState<QueueFilter>("all")
  const [godownId, setGodownId] = useState("all")
  const [businessDate, setBusinessDate] = useState("")
  const [summaryDate, setSummaryDate] = useState(() => {
    const now = new Date()
    const month = String(now.getMonth() + 1).padStart(2, "0")
    const day = String(now.getDate()).padStart(2, "0")
    return `${now.getFullYear()}-${month}-${day}`
  })
  const verifications = useQuery({
    queryKey: ["stock-verifications"],
    queryFn: listStockVerifications,
  })
  const summary = useQuery({
    queryKey: ["stock-verification-summary", summaryDate],
    enabled: canManage,
    queryFn: () => listDailyStockVerificationSummary(summaryDate),
  })
  const rows = verifications.data?.verifications ?? []
  const indicators = verifications.data?.indicators ?? []
  const missingNotice = missingVerificationNotice(indicators)
  const godowns = [
    ...new Map(
      rows.map((row) => [
        row.godown_id,
        formatGodownLabel({ name: row.godown_name }),
      ]),
    ).entries(),
  ]
  const visible = rows.filter((row) => {
    if (godownId !== "all" && row.godown_id !== godownId) return false
    if (businessDate && row.business_date !== businessDate) return false
    if (queue === "draft" && row.status !== "counting") return false
    if (queue === "submitted" && row.status !== "submitted" && row.status !== "review") return false
    if (queue === "returned" && row.status !== "recount") return false
    if (queue === "completed" && row.status !== "closed") return false
    if (queue === "pending_review" && row.status !== "submitted" && row.status !== "review") {
      return false
    }
    return matchesSearch(search, [
      row.verification_number,
      row.godown_name,
      row.started_by_name,
      row.scope_codes,
      row.status,
    ])
  })

  return (
    <section className="min-w-0">
      <PageHeader
        title="Daily stock verification"
        description="Store Keeper starts and submits crate counts. Godown Manager reviews, returns, or closes. Closing does not change inventory."
        action={
          canStart ? (
            <Button asChild>
              <Link to="/stock-verification/new">Start verification</Link>
            </Button>
          ) : null
        }
      />
      {verifications.isLoading ? <LoadingBlock label="Loading verifications" /> : null}
      {verifications.error ? (
        <p role="alert" className="text-sm text-destructive">
          {verifications.error.message}
        </p>
      ) : null}
      {verifications.data ? (
        <>
          {can("receiving.verify") ? (
            <p
              role="status"
              className="mb-4 max-w-3xl rounded-2xl bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-950 ring-1 ring-sky-200"
            >
              Submitted supplier receipts are verified under{" "}
              <Link
                className="font-medium underline-offset-2 hover:underline"
                to="/receiving?panel=verification"
              >
                Receiving
              </Link>
              . This page is the daily crate count and does not post inbound stock.
            </p>
          ) : null}
          {missingNotice ? (
            <p
              role="status"
              className="mb-4 max-w-3xl rounded-2xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 ring-1 ring-amber-200"
            >
              {missingNotice}
            </p>
          ) : null}
          {canManage && summary.data ? (
            <div className="mb-4 overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
              <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-4 py-3">
                <h2 className="text-sm font-semibold">Daily management summary</h2>
                <label className="grid gap-1 text-xs font-medium">
                  Check date
                  <input
                    type="date"
                    aria-label="Summary check date"
                    className="h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                    value={summaryDate}
                    onChange={(event) => setSummaryDate(event.target.value)}
                  />
                </label>
              </div>
              <table className="w-full min-w-[72rem] text-left text-sm">
                <thead className="text-xs tracking-wide text-muted-foreground uppercase">
                  <tr>
                    <th className="px-3 py-2 font-medium">Godown</th>
                    <th className="px-3 py-2 font-medium">Planned</th>
                    <th className="px-3 py-2 font-medium">Checked</th>
                    <th className="px-3 py-2 font-medium">Completion</th>
                    <th className="px-3 py-2 font-medium">System</th>
                    <th className="px-3 py-2 font-medium">Physical</th>
                    <th className="px-3 py-2 font-medium">Final</th>
                    <th className="px-3 py-2 font-medium">Short</th>
                    <th className="px-3 py-2 font-medium">Excess</th>
                    <th className="px-3 py-2 font-medium">Day status</th>
                    <th className="px-3 py-2 font-medium">Lead checker</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.data.map((row) => (
                    <tr key={row.godown_id} className="border-t border-slate-100">
                      <td className="px-3 py-2">
                        {formatGodownLabel({ code: row.godown_code, name: row.godown_name })}
                        <span className="block text-xs text-muted-foreground">{row.godown_type}</span>
                      </td>
                      <td className="px-3 py-2">{row.planned_crates}</td>
                      <td className="px-3 py-2">{row.checked_crates}</td>
                      <td className="px-3 py-2">{row.completion_pct}%</td>
                      <td className="px-3 py-2">{row.system_cases}</td>
                      <td className="px-3 py-2">{row.physical_cases}</td>
                      <td className="px-3 py-2">{row.final_confirmed_cases}</td>
                      <td className="px-3 py-2">{row.short_cases}</td>
                      <td className="px-3 py-2">{row.excess_cases}</td>
                      <td className="px-3 py-2">{row.day_status}</td>
                      <td className="px-3 py-2">{row.lead_checker ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <FilterToolbar>
            <SearchField label="Search verifications" value={search} onChange={setSearch} />
            <label className="grid w-full min-w-[12rem] gap-1.5 text-sm font-medium sm:w-56 sm:flex-none">
              <span className="leading-none">Date</span>
              <input
                type="date"
                aria-label="Business date"
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
                value={businessDate}
                onChange={(event) => setBusinessDate(event.target.value)}
              />
            </label>
            <FilterSelect label="Godown" value={godownId} onChange={setGodownId}>
              <option value="all">All godowns</option>
              {godowns.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              label="Queue"
              value={queue}
              onChange={(value) => setQueue(value as QueueFilter)}
            >
              <option value="all">All queues</option>
              <option value="draft">My draft counts</option>
              <option value="submitted">Submitted reports</option>
              <option value="returned">Returned for recount</option>
              <option value="pending_review">Pending reviews</option>
              <option value="completed">Completed verifications</option>
            </FilterSelect>
          </FilterToolbar>
          {visible.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No verifications"
              description="Verifications you are allowed to see will appear here."
            />
          ) : (
            <>
              <div className="grid gap-3 md:hidden">
                {visible.map((row) => (
                  <article
                    key={row.id}
                    className="grid gap-2 rounded-2xl bg-white p-4 text-sm ring-1 ring-slate-200"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <Link
                        className="font-medium underline-offset-4 hover:underline"
                        to={`/stock-verification/${row.id}`}
                      >
                        {row.verification_number}
                      </Link>
                      <StatusBadge tone={statusTone[row.status]}>
                        {queueLabel(row.status, row.returned_at)}
                      </StatusBadge>
                    </div>
                    <p>
                      {row.business_date} · {formatGodownLabel({ name: row.godown_name })}
                    </p>
                    <p>{row.scope_codes || `${row.crate_count} crates`}</p>
                    <p>
                      {row.counted_count}/{row.line_count} counted · {row.discrepancy_count}{" "}
                      discrepancies
                      {row.completion_pct != null ? ` · ${row.completion_pct}% complete` : ""}
                    </p>
                    <p>Started by {row.started_by_name ?? "Unknown"}</p>
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200 md:block">
                <table className="w-full min-w-[64rem] text-left text-sm">
                  <thead className="text-xs tracking-wide text-muted-foreground uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">Verification</th>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Godown</th>
                      <th className="px-4 py-3 font-medium">Queue</th>
                      <th className="px-4 py-3 font-medium">Scope</th>
                      <th className="px-4 py-3 font-medium">Started by</th>
                      <th className="px-4 py-3 font-medium">Progress</th>
                      <th className="px-4 py-3 font-medium">Discrepancies</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => (
                      <VerificationRow key={row.id} row={row} />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  )
}

function VerificationRow({ row }: { row: VerificationSummary }) {
  return (
    <tr className="border-t border-slate-100">
      <td className="px-4 py-3 font-medium">
        <Link className="underline-offset-4 hover:underline" to={`/stock-verification/${row.id}`}>
          {row.verification_number}
        </Link>
      </td>
      <td className="px-4 py-3">{row.business_date}</td>
      <td className="px-4 py-3">{formatGodownLabel({ name: row.godown_name })}</td>
      <td className="px-4 py-3">
        <StatusBadge tone={statusTone[row.status]}>
          {queueLabel(row.status, row.returned_at)}
        </StatusBadge>
      </td>
      <td className="px-4 py-3">{row.scope_codes || `${row.crate_count} crates`}</td>
      <td className="px-4 py-3">{row.started_by_name ?? "Unknown"}</td>
      <td className="px-4 py-3">
        {row.counted_count}/{row.line_count} counted
        {row.completion_pct != null ? ` · ${row.completion_pct}%` : ""}
      </td>
      <td className="px-4 py-3">{row.discrepancy_count}</td>
    </tr>
  )
}

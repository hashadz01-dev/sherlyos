import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ClipboardCheck } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { useWarehouseSnapshot } from "@/features/administration/godowns/use-warehouse"
import { FilterSelect, FilterToolbar, SearchField } from "@/features/masters/MasterControls"
import {
  GodownCard,
  type GodownCardModel,
} from "@/features/stock-verification/components/GodownCard"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { matchesSearch } from "@/lib/masters/filters"
import {
  listDailyStockVerificationSummary,
  listStockVerifications,
  type DailyVerificationSummaryRow,
  type VerificationIndicator,
  type VerificationSummary,
} from "@/lib/verification/api"
import {
  caseText,
  formatBusinessDate,
  verificationStatusLabel,
} from "@/lib/verification/count-board"
import type { VerificationStatus } from "@/lib/verification/rules"
import { buildFloorMap } from "@/lib/warehouse/floor-map"
import { MILK_GODOWN_PLAN } from "@/lib/warehouse/floor-plan"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import type { WarehouseSnapshot } from "@/lib/warehouse/model"

const statusTone: Record<VerificationStatus, StatusTone> = {
  draft: "neutral",
  counting: "info",
  submitted: "info",
  recount: "warning",
  review: "warning",
  closed: "success",
}

type StatusFilter = "all" | "counting" | "review" | "recount" | "closed"

function matchesStatus(status: VerificationStatus, filter: StatusFilter) {
  if (filter === "all") return true
  if (filter === "counting") return status === "counting" || status === "draft"
  if (filter === "review") return status === "submitted" || status === "review"
  return status === filter
}

function today() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${month}-${day}`
}

/** Where the stock stands in one godown, for the small floor drawing. */
function godownStock(snapshot: WarehouseSnapshot, godownId: string): GodownCardModel["stock"] {
  const model = buildFloorMap(snapshot, godownId, MILK_GODOWN_PLAN)
  const places = [...model.zones.flatMap((zone) => zone.places), ...model.shelves]
    .filter((place) => (place.metrics?.onHand ?? 0) > 0)
    .map((place) => place.code)
  const offPlan = [...model.offPlanZones.flatMap((zone) => zone.crates), ...model.offPlanCrates]
  return {
    cases: model.godownCases,
    places,
    crates: places.length + offPlan.filter((row) => row.cases > 0).length,
  }
}

function differenceText(row: DailyVerificationSummaryRow | undefined) {
  if (!row) return null
  const parts = [
    row.short_cases ? `${caseText(Math.abs(row.short_cases))} short` : "",
    row.excess_cases ? `${caseText(Math.abs(row.excess_cases))} extra` : "",
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(", ") : null
}

function buildCard(input: {
  indicator: VerificationIndicator
  summary: DailyVerificationSummaryRow | undefined
  verifications: VerificationSummary[]
  stock: GodownCardModel["stock"]
  day: string
}): GodownCardModel {
  const { indicator, summary, verifications, stock, day } = input
  const mine = verifications.filter((row) => row.godown_id === indicator.godown_id)
  const open = mine.find((row) => row.id === indicator.open_verification_id)
  const ofDay = mine.find((row) => row.business_date === day)
  // A count left open from another day still blocks a new one, so it wins over "not counted".
  const shown = ofDay && ofDay.status === "closed" && open ? open : (ofDay ?? open)
  const base = {
    id: indicator.godown_id,
    name: formatGodownLabel({ code: summary?.godown_code, name: indicator.godown_name }),
    stock,
  }
  if (!shown) {
    return {
      ...base,
      state: "none",
      status: { tone: "neutral", text: "Not counted" },
      note: indicator.last_verification_date
        ? `Last closed count ${formatBusinessDate(indicator.last_verification_date)}`
        : "No closed count yet",
      difference: null,
      verificationId: null,
    }
  }
  const otherDay = shown.business_date === day ? "" : `From ${formatBusinessDate(shown.business_date)}. `
  return {
    ...base,
    state: shown.status === "closed" ? "done" : "open",
    status: { tone: statusTone[shown.status], text: verificationStatusLabel(shown.status) },
    note: `${otherDay}${shown.counted_count} of ${shown.line_count} ${shown.line_count === 1 ? "product" : "products"} counted`,
    difference: summary?.verification_id === shown.id ? differenceText(summary) : null,
    verificationId: shown.id,
  }
}

export function StockVerificationPage() {
  useDocumentTitle("Daily stock verification")
  const { can } = useAccess()
  const canStart = can("stock.count.start") || can("stock.verify")
  const canManage = can("stock.verify") || can("operations.monitor")
  const [day, setDay] = useState(today)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<StatusFilter>("all")
  const [godownId, setGodownId] = useState("all")
  const verifications = useQuery({
    queryKey: ["stock-verifications"],
    queryFn: listStockVerifications,
  })
  const summary = useQuery({
    queryKey: ["stock-verification-summary", day],
    enabled: canManage,
    queryFn: () => listDailyStockVerificationSummary(day),
  })
  const warehouse = useWarehouseSnapshot()
  const stockReady = warehouse.balances.isSuccess && warehouse.lots.isSuccess
  const snapshot = stockReady ? warehouse.ready : null
  const rows = useMemo(() => verifications.data?.verifications ?? [], [verifications.data])
  const indicators = useMemo(() => verifications.data?.indicators ?? [], [verifications.data])
  const stockByGodown = useMemo(
    () =>
      new Map(
        snapshot
          ? indicators.map((row) => [row.godown_id, godownStock(snapshot, row.godown_id)])
          : [],
      ),
    [snapshot, indicators],
  )
  const cards = indicators
    .map((indicator) =>
      buildCard({
        indicator,
        summary: summary.data?.find((row) => row.godown_id === indicator.godown_id),
        verifications: rows,
        stock: stockByGodown.get(indicator.godown_id) ?? null,
        day,
      }),
    )
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }))
  const visible = rows.filter(
    (row) =>
      (godownId === "all" || row.godown_id === godownId) &&
      matchesStatus(row.status, status) &&
      matchesSearch(search, [
        row.verification_number,
        row.godown_name,
        row.started_by_name,
        row.business_date,
        formatBusinessDate(row.business_date),
      ]),
  )
  const isToday = day === today()

  return (
    <section className="min-w-0">
      <PageHeader
        title="Daily stock verification"
        description="Pick a godown to count."
        action={
          <label className="flex items-center gap-2 text-sm font-medium">
            Date
            <input
              type="date"
              aria-label="Count date"
              className="h-11 rounded-lg border border-input bg-white px-2.5 font-normal"
              value={day}
              onChange={(event) => setDay(event.target.value || today())}
            />
          </label>
        }
      />
      {verifications.isLoading ? <LoadingBlock label="Loading godowns" /> : null}
      {verifications.error ? (
        <p role="alert" className="text-sm text-destructive">
          {verifications.error.message}
        </p>
      ) : null}
      {verifications.data ? (
        <>
          {can("receiving.verify") ? (
            <p className="mb-4 text-sm text-muted-foreground">
              Looking for supplier receipts?{" "}
              <Link className="text-brand underline underline-offset-2" to="/receiving?panel=verification">
                Verify them under Receiving
              </Link>
              .
            </p>
          ) : null}
          {cards.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No godowns"
              description="Godowns you are allowed to count will appear here."
            />
          ) : (
            <ul
              aria-label="Godowns"
              className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17.5rem),1fr))] gap-4"
            >
              {cards.map((card) => (
                <GodownCard
                  key={card.id}
                  card={card}
                  startHref={
                    canStart
                      ? `/stock-verification/new?godown=${card.id}${isToday ? "" : `&date=${day}`}`
                      : null
                  }
                />
              ))}
            </ul>
          )}

          <h2 className="mt-10 mb-3 text-lg font-semibold">All counts</h2>
          <FilterToolbar>
            <SearchField label="Search counts" value={search} onChange={setSearch} />
            <FilterSelect label="Godown" value={godownId} onChange={setGodownId}>
              <option value="all">All godowns</option>
              {cards.map((card) => (
                <option key={card.id} value={card.id}>
                  {card.name}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              label="Status"
              value={status}
              onChange={(value) => setStatus(value as StatusFilter)}
            >
              <option value="all">All statuses</option>
              <option value="counting">Counting</option>
              <option value="review">Waiting for review</option>
              <option value="recount">Recount needed</option>
              <option value="closed">Closed</option>
            </FilterSelect>
          </FilterToolbar>
          {visible.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No counts found"
              description={
                rows.length === 0
                  ? "Counts appear here once one is started."
                  : "Change the search or the filters to see more."
              }
            />
          ) : (
            <CountHistory rows={visible} />
          )}
        </>
      ) : null}
    </section>
  )
}

function CountHistory({ rows }: { rows: VerificationSummary[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-medium">Godown</th>
            <th className="px-4 py-3 font-medium">Date</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="hidden px-4 py-3 font-medium md:table-cell">Products counted</th>
            <th className="hidden px-4 py-3 font-medium md:table-cell">Differences</th>
            <th className="hidden px-4 py-3 font-medium lg:table-cell">Started by</th>
            <th className="hidden px-4 py-3 font-medium lg:table-cell">Count number</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-slate-100">
              <td className="px-4 py-3 font-medium">
                <Link
                  className="text-brand underline-offset-4 hover:underline"
                  aria-label={`${formatGodownLabel({ name: row.godown_name })}, ${formatBusinessDate(row.business_date)}, ${row.verification_number}`}
                  to={`/stock-verification/${row.id}`}
                >
                  {formatGodownLabel({ name: row.godown_name })}
                </Link>
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                {formatBusinessDate(row.business_date)}
              </td>
              <td className="px-4 py-3">
                <StatusBadge tone={statusTone[row.status]}>
                  {verificationStatusLabel(row.status)}
                </StatusBadge>
              </td>
              <td className="hidden px-4 py-3 md:table-cell">
                {row.counted_count} of {row.line_count}
              </td>
              <td className="hidden px-4 py-3 md:table-cell">{row.discrepancy_count}</td>
              <td className="hidden px-4 py-3 lg:table-cell">{row.started_by_name ?? "Unknown"}</td>
              <td className="hidden px-4 py-3 text-muted-foreground lg:table-cell">
                {row.verification_number}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

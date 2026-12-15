/**
 * Delivery plan.
 *
 * Office Manager: creates tomorrow's delivery notes from verified orders (by shop route and
 * salesperson), sets dates when auto-bucket cannot decide, builds run sheets and sends them to
 * the Godown Manager the working day before delivery.
 *
 * Godown Manager: sees only the run sheets sent to him.
 */
import { useMemo, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { RoutePeoplePanel } from "@/features/delivery-schedule/RoutePeoplePanel"
import { ScheduleNoteDialog } from "@/features/delivery-schedule/ScheduleNoteDialog"
import { TomorrowNotesPanel } from "@/features/delivery-schedule/TomorrowNotesPanel"
import { FilterSelect, FilterToolbar } from "@/features/masters/MasterControls"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import {
  buildDeliveryRuns,
  deliveryScheduleKeys,
  listDeliveryRuns,
  listDeliverySchedule,
  type DeliveryRunRow,
  type ScheduleRow,
} from "@/lib/delivery-schedule/api"
import {
  addDays,
  businessToday,
  formatDay,
  groupByDeliveryDay,
  groupByDeliveryPerson,
  notesWaitingForRunSheet,
  runStatusLabel,
  runStatusTone,
  sendDayFor,
  unscheduledRows,
} from "@/lib/delivery-schedule/rules"
import { notify } from "@/lib/utilities/notify"

type Tab = "schedule" | "runs" | "routes"

const TAB_LABEL: Record<Tab, string> = {
  schedule: "Delivery notes",
  runs: "Run sheets",
  routes: "Route delivery people",
}

/** How far back run sheets stay listed, so yesterday's accepted sheets are still reachable. */
const RUN_HISTORY_DAYS = 7

export function DeliverySchedulePage() {
  useDocumentTitle("Delivery plan")
  const { can } = useAccess()
  const canIssue = can("delivery_notes.issue")
  const canSchedule = can("delivery_notes.schedule")
  const canManage = can("delivery_runs.manage")
  const canReceive = can("delivery_runs.receive")
  const monitorOnly = can("operations.monitor") && !canSchedule && !canManage && !canIssue
  // The Godown Manager only works with run sheets; planners and monitors also see the notes.
  const showPlanning = canSchedule || canManage || canIssue || monitorOnly
  const tabs: Tab[] = showPlanning
    ? canManage
      ? ["schedule", "runs", "routes"]
      : ["schedule", "runs"]
    : ["runs"]
  const [tab, setTab] = useState<Tab>(tabs[0])
  const activeTab = tabs.includes(tab) ? tab : tabs[0]

  const godownInbox = !showPlanning && canReceive

  return (
    <section className="min-w-0">
      <PageHeader
        title={godownInbox ? "Run sheets" : "Delivery plan"}
        description={
          godownInbox
            ? "Run sheets arrive the working day before delivery. Pick the goods for each stop, load the assigned vehicle, then hand over when the delivery person arrives."
            : "Create tomorrow's delivery notes today by shop route and salesperson, send run sheets to the Godown Manager, and assign vehicle and crew on Dispatch."
        }
      />

      {tabs.length > 1 ? (
        <div role="tablist" aria-label="Delivery plan sections" className="mb-5 flex flex-wrap gap-2">
          {tabs.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={activeTab === name}
              onClick={() => setTab(name)}
              className={cn(
                "rounded-full px-4 py-1.5 text-sm font-medium ring-1 ring-border transition",
                activeTab === name
                  ? "bg-foreground text-background"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {TAB_LABEL[name]}
            </button>
          ))}
        </div>
      ) : null}

      {activeTab === "schedule" ? (
        <SchedulePanel
          canSchedule={canSchedule}
          canManage={canManage}
          canIssue={canIssue}
        />
      ) : null}
      {activeTab === "runs" ? <RunsPanel /> : null}
      {activeTab === "routes" ? <RoutePeoplePanel canEdit={canManage} /> : null}
    </section>
  )
}

/** Delivery notes waiting for a date, and scheduled ones grouped by delivery day. */
function SchedulePanel({
  canSchedule,
  canManage,
  canIssue,
}: {
  canSchedule: boolean
  canManage: boolean
  canIssue: boolean
}) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<ScheduleRow | null>(null)
  const schedule = useQuery({
    queryKey: deliveryScheduleKeys.schedule,
    queryFn: listDeliverySchedule,
  })

  const rows = useMemo(() => schedule.data ?? [], [schedule.data])
  const waiting = useMemo(() => unscheduledRows(rows), [rows])
  const days = useMemo(() => groupByDeliveryDay(rows), [rows])
  const today = businessToday()

  const build = useMutation({
    mutationFn: (day: string) => buildDeliveryRuns(day),
    onSuccess: async (result, day) => {
      notify.success(
        result.added > 0
          ? `Run sheets for ${formatDay(day)} updated: ${result.added} delivery ${
              result.added === 1 ? "note" : "notes"
            } added.`
          : `Run sheets for ${formatDay(day)} are already up to date.`,
      )
      await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.schedule })
      await queryClient.invalidateQueries({ queryKey: deliveryScheduleKeys.runsAll })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  if (schedule.isLoading) return <LoadingBlock label="Loading delivery notes" />
  if (schedule.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {schedule.error.message}
      </p>
    )
  }

  return (
    <div className="grid gap-8">
      <TomorrowNotesPanel canIssue={canIssue} />

      <section aria-labelledby="waiting-heading" className="grid gap-3">
        <h2 id="waiting-heading" className="text-sm font-medium">
          Needs a route decision
        </h2>
        <p className="text-sm text-muted-foreground">
          Notes land here when the shop has no route, several routes with different delivery
          people, or its route list has no delivery person yet. Map route lists first, or set the
          date by hand.
        </p>
        {waiting.length === 0 ? (
          <EmptyState
            title="Nothing waiting"
            description="Notes with a clear shop route are bucketed automatically when the Office Manager sends them."
          />
        ) : (
          <ul className="grid gap-2">
            {waiting.map((row) => (
              <NoteCard key={row.delivery_note_id} row={row}>
                {canSchedule ? (
                  <Button className="w-full sm:w-auto" onClick={() => setEditing(row)}>
                    Set delivery date
                  </Button>
                ) : null}
              </NoteCard>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="scheduled-heading" className="grid gap-4">
        <h2 id="scheduled-heading" className="text-sm font-medium">
          Route-day buckets
        </h2>
        {days.length === 0 ? (
          <EmptyState
            title="No buckets yet"
            description="When the Office Manager sends a note for a shop on a route, it appears here under that delivery day and delivery person."
          />
        ) : (
          days.map((day) => {
            const unbuilt = notesWaitingForRunSheet(day.rows)
            const sendDay = sendDayFor(day.date)
            const buckets = groupByDeliveryPerson(day.rows)
            return (
              <div key={day.date} className="grid gap-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="font-medium">{formatDay(day.date)}</h3>
                    <p className="text-sm text-muted-foreground">
                      {buckets.length}{" "}
                      {buckets.length === 1 ? "delivery person" : "delivery people"} ·{" "}
                      {day.rows.length}{" "}
                      {day.rows.length === 1 ? "delivery note" : "delivery notes"}
                      {" · "}
                      {sendDay < today
                        ? "send run sheets today"
                        : `send run sheets ${formatDay(sendDay)}`}
                    </p>
                  </div>
                  {/* Auto-bucket already creates draft sheets; Build only catches anything left off. */}
                  {canManage && day.date >= today && unbuilt > 0 ? (
                    <Button
                      disabled={build.isPending}
                      onClick={() => build.mutate(day.date)}
                    >
                      Add {unbuilt} to run sheets
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-3">
                  {buckets.map((bucket) => {
                    const runLink = bucket.rows.find((row) => row.run_id)
                    return (
                      <div
                        key={`${day.date}-${bucket.personId ?? "none"}`}
                        className="grid gap-2 rounded-2xl bg-muted/40 p-3 ring-1 ring-border"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-medium">{bucket.personName}</p>
                            <p className="text-sm text-muted-foreground">
                              {bucket.rows.length}{" "}
                              {bucket.rows.length === 1 ? "stop" : "stops"} ·{" "}
                              {bucket.rows.reduce((sum, row) => sum + (row.total_cases ?? 0), 0)}{" "}
                              cases
                            </p>
                          </div>
                          {runLink?.run_id ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                to={`/delivery-plan/runs/${runLink.run_id}`}
                                className="text-sm font-medium underline-offset-2 hover:underline"
                              >
                                {runLink.run_number}
                              </Link>
                              {runLink.run_status ? (
                                <StatusBadge tone={runStatusTone(runLink.run_status)}>
                                  {runStatusLabel(runLink.run_status)}
                                </StatusBadge>
                              ) : null}
                            </div>
                          ) : (
                            <StatusBadge tone="neutral">No run sheet yet</StatusBadge>
                          )}
                        </div>
                        <ul className="grid gap-2">
                          {bucket.rows.map((row) => (
                            <NoteCard key={row.delivery_note_id} row={row}>
                              <div className="flex flex-wrap items-center gap-2">
                                {canSchedule &&
                                (!row.run_status || row.run_status === "draft") ? (
                                  <Button variant="outline" onClick={() => setEditing(row)}>
                                    Change
                                  </Button>
                                ) : null}
                              </div>
                            </NoteCard>
                          ))}
                        </ul>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </section>

      <ScheduleNoteDialog row={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

/** One delivery note line: shop, note number, cases, and who delivers it when scheduled. */
function NoteCard({ row, children }: { row: ScheduleRow; children?: ReactNode }) {
  return (
    <li className="flex flex-col gap-3 rounded-2xl bg-card p-4 ring-1 ring-border sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/deliveries/${row.delivery_note_id}`}
            className="font-medium underline-offset-2 hover:underline"
          >
            {row.delivery_note_number}
          </Link>
          <span className="text-sm text-muted-foreground">Order {row.order_number}</span>
        </div>
        <p className="mt-1 text-sm">{row.shop_name}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {row.total_cases} cases
          {row.delivery_person_name ? ` · ${row.delivery_person_name}` : ""}
          {row.delivery_route_name ? ` · ${row.delivery_route_name}` : ""}
        </p>
      </div>
      {children}
    </li>
  )
}

/** Run sheets: the Office Manager's drafts and sent sheets, the Godown Manager's inbox. */
function RunsPanel() {
  const [status, setStatus] = useState("all")
  const from = addDays(businessToday(), -RUN_HISTORY_DAYS)
  const runs = useQuery({
    queryKey: deliveryScheduleKeys.runs(from, "", status),
    queryFn: () => listDeliveryRuns({ from, status }),
  })

  if (runs.isLoading) return <LoadingBlock label="Loading run sheets" />
  if (runs.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {runs.error.message}
      </p>
    )
  }

  const rows = runs.data ?? []
  return (
    <div className="grid gap-3">
      <FilterToolbar>
        <FilterSelect label="Status" value={status} onChange={setStatus}>
          <option value="all">All run sheets</option>
          <option value="draft">Not sent yet</option>
          <option value="sent">With Godown Manager</option>
          <option value="acknowledged">Accepted</option>
          <option value="cancelled">Cancelled</option>
        </FilterSelect>
      </FilterToolbar>
      {rows.length === 0 ? (
        <EmptyState
          title="No run sheets"
          description="Run sheets appear here once delivery notes are scheduled and built into sheets."
        />
      ) : (
        <ul className="grid gap-2">
          {rows.map((run) => (
            <RunCard key={run.id} run={run} />
          ))}
        </ul>
      )}
    </div>
  )
}

function RunCard({ run }: { run: DeliveryRunRow }) {
  return (
    <li>
      <Link
        to={`/delivery-plan/runs/${run.id}`}
        className="block rounded-2xl bg-card p-4 ring-1 ring-border transition hover:ring-foreground/20"
      >
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{run.run_number}</p>
          <StatusBadge tone={runStatusTone(run.status)}>{runStatusLabel(run.status)}</StatusBadge>
          {run.blocked_count ? (
            <StatusBadge tone="danger">
              {run.blocked_count} need{run.blocked_count === 1 ? "s" : ""} attention
            </StatusBadge>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatDay(run.delivery_date)} · {run.delivery_person_name ?? "Delivery person"}
          {run.godown_name ? ` · ${run.godown_name}` : ""}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {run.note_count ?? 0} {(run.note_count ?? 0) === 1 ? "delivery note" : "delivery notes"}
          {" · "}
          {run.total_cases ?? 0} cases
        </p>
      </Link>
    </li>
  )
}

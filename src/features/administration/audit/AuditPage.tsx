import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ScrollText } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { FilterBar } from "@/components/shared/FilterBar"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import {
  RecordCell,
  RecordHeadCell,
  RecordHeader,
  RecordRow,
  RecordTable,
} from "@/components/shared/RecordTable"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  AUDIT_FACT_PREVIEW,
  auditRowMatches,
  formatAuditAction,
  formatAuditMetadata,
  formatAuditRecord,
  formatAuditWhen,
  shortAuditId,
  type AuditMetadata,
} from "@/features/administration/audit/audit-display"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

type AuditRow = {
  id: string
  occurred_at: string
  actor_id: string | null
  action: string
  entity_table: string
  entity_id: string | null
  metadata: AuditMetadata | null
}

type AuditPayload = {
  rows: AuditRow[]
  actors: Record<string, string>
}

async function loadAuditHistory(): Promise<AuditPayload> {
  const supabase = getSupabaseBrowserClient()
  const result = await supabase
    ?.from("audit_logs")
    .select("id, occurred_at, actor_id, action, entity_table, entity_id, metadata")
    .order("occurred_at", { ascending: false })
    .limit(200)
  if (result?.error) throw new Error(result.error.message)

  const rows = (result?.data ?? []) as AuditRow[]
  const actorIds = [
    ...new Set(rows.map((row) => row.actor_id).filter((id): id is string => Boolean(id))),
  ]
  const actors: Record<string, string> = {}

  // Names are optional. A failed profile read still leaves the event list usable.
  if (supabase && actorIds.length > 0) {
    const people = await supabase.from("profiles").select("id, full_name, email").in("id", actorIds)
    if (!people.error) {
      for (const person of people.data ?? []) {
        actors[person.id] = person.full_name || person.email || person.id
      }
    }
  }

  return { rows, actors }
}

function actorLabel(actorId: string | null, actors: Record<string, string>) {
  if (!actorId) return "System"
  return actors[actorId] ?? shortAuditId(actorId)
}

function MetadataFacts({ metadata }: { metadata: AuditMetadata | null }) {
  const [expanded, setExpanded] = useState(false)
  const facts = formatAuditMetadata(metadata)
  if (facts.length === 0) {
    return <span className="text-muted-foreground">—</span>
  }

  const hiddenCount = Math.max(0, facts.length - AUDIT_FACT_PREVIEW)
  const visible = expanded || hiddenCount === 0 ? facts : facts.slice(0, AUDIT_FACT_PREVIEW)

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <ul className="flex flex-wrap gap-1.5">
        {visible.map((fact) => (
          <li
            key={fact.key}
            title={fact.title}
            className="max-w-full rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700"
          >
            <span className="font-medium capitalize">{fact.label}</span>
            {": "}
            <span className="break-all">{fact.value}</span>
          </li>
        ))}
      </ul>
      {hiddenCount > 0 ? (
        <button
          type="button"
          className="w-fit text-xs font-medium text-brand hover:underline"
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "Show fewer details" : `Show ${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  )
}

export function AuditPage() {
  useDocumentTitle("Audit history")
  const [action, setAction] = useState("")
  const logs = useQuery({
    queryKey: ["audit-logs"],
    queryFn: loadAuditHistory,
  })

  const term = action.trim().toLowerCase()
  const rows = (logs.data?.rows ?? []).filter((row) => auditRowMatches(row, term))
  const actors = logs.data?.actors ?? {}

  return (
    <section className="min-w-0">
      <PageHeader
        title="Audit history"
        description="Append-only security events. Ordinary users cannot read or change these rows."
      />
      <FilterBar label="Filter audit events">
        <div className="grid min-w-[16rem] flex-1 gap-1.5">
          <Label htmlFor="audit-action-filter">Action</Label>
          <Input
            id="audit-action-filter"
            aria-label="Filter by action"
            placeholder="Filter by action"
            value={action}
            onChange={(event) => setAction(event.target.value)}
          />
        </div>
        <p className="pb-1 text-sm text-muted-foreground">
          {logs.isLoading ? "Loading events" : `${rows.length} event${rows.length === 1 ? "" : "s"}`}
        </p>
      </FilterBar>

      {logs.isLoading ? (
        <div className="rounded-2xl bg-white ring-1 ring-slate-200/80">
          <LoadingBlock label="Loading audit history" />
        </div>
      ) : logs.isError ? (
        <div className="rounded-2xl bg-white ring-1 ring-slate-200/80">
          <EmptyState
            icon={ScrollText}
            title="Audit history could not be loaded"
            description={
              logs.error instanceof Error ? logs.error.message : "Try again."
            }
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-white ring-1 ring-slate-200/80">
          <EmptyState
            icon={ScrollText}
            title="No audit events"
            description="Events appear after privileged changes such as role assignment."
          />
        </div>
      ) : (
        <>
          {/* Wide screens scan as a table. Phones get the same facts in stacked cards. */}
          <div className="hidden md:block">
            {/* Keep columns from crushing each other; the wrapper scrolls sideways. */}
            <RecordTable className="min-w-[64rem]" caption="Audit events">
              <RecordHeader>
                <tr>
                  <RecordHeadCell className="whitespace-nowrap">When</RecordHeadCell>
                  <RecordHeadCell>Action</RecordHeadCell>
                  <RecordHeadCell>Record</RecordHeadCell>
                  <RecordHeadCell>Actor</RecordHeadCell>
                  <RecordHeadCell>Details</RecordHeadCell>
                </tr>
              </RecordHeader>
              <tbody>
                {rows.map((row) => (
                  <RecordRow key={row.id}>
                    <RecordCell className="whitespace-nowrap text-slate-600">
                      {formatAuditWhen(row.occurred_at)}
                    </RecordCell>
                    <RecordCell className="whitespace-nowrap font-medium text-foreground">
                      {formatAuditAction(row.action)}
                    </RecordCell>
                    <RecordCell className="whitespace-nowrap">
                      <span title={row.entity_id ?? undefined}>
                        {formatAuditRecord(row.entity_table, row.entity_id)}
                      </span>
                    </RecordCell>
                    <RecordCell className="whitespace-nowrap">
                      <span title={row.actor_id ?? undefined}>
                        {actorLabel(row.actor_id, actors)}
                      </span>
                    </RecordCell>
                    <RecordCell className="min-w-[16rem]">
                      <MetadataFacts metadata={row.metadata} />
                    </RecordCell>
                  </RecordRow>
                ))}
              </tbody>
            </RecordTable>
          </div>

          <ul className="grid gap-3 md:hidden">
            {rows.map((row) => (
              <li
                key={row.id}
                className="rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/80"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-medium text-foreground">{formatAuditAction(row.action)}</p>
                  <p className="text-xs text-muted-foreground">{formatAuditWhen(row.occurred_at)}</p>
                </div>
                <p className="mt-1 text-sm text-slate-600" title={row.entity_id ?? undefined}>
                  {formatAuditRecord(row.entity_table, row.entity_id)}
                </p>
                <p className="mt-1 text-sm text-slate-600" title={row.actor_id ?? undefined}>
                  {actorLabel(row.actor_id, actors)}
                </p>
                <div className="mt-2">
                  <MetadataFacts metadata={row.metadata} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

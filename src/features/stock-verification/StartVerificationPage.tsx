import { useMemo, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { useMutation, useQuery } from "@tanstack/react-query"
import { cn } from "cn"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import {
  FloorPicker,
  type PickerSelection,
  type PickerZone,
} from "@/features/stock-verification/components/FloorPicker"
import { stockPlaceView } from "@/features/stock-verification/components/place-view"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { notify } from "@/lib/utilities/notify"
import {
  listStockVerifications,
  listVerificationOptions,
  previewVerificationScope,
  startStockVerification,
  type VerificationOptions,
  type VerificationPreview,
} from "@/lib/verification/api"
import { caseText, planSlot, type CountZone } from "@/lib/verification/count-board"
import {
  openVerificationForGodown,
  scopeSelectionReady,
  startVerificationIssues,
  verificationErrorMessage,
} from "@/lib/verification/rules"
import { MILK_GODOWN_PLAN } from "@/lib/warehouse/floor-plan"
import { formatGodownLabel } from "@/lib/warehouse/labels"

const plan = MILK_GODOWN_PLAN

const kindOrder: Record<CountZone["kind"], number> = { floor: 0, rack: 1, "off-plan": 2 }

function today() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  return `${now.getFullYear()}-${month}-${day}`
}

/** Crates of the godown on the floor plan, with the stock the system holds in each. */
function stockZones(
  zones: VerificationOptions["zones"],
  crates: VerificationOptions["crates"],
  lines: VerificationPreview["lines"],
): PickerZone[] {
  return zones
    .map((zone) => {
      const rows = crates
        .filter((crate) => crate.zone_id === zone.id)
        .map((crate) => {
          const slot = planSlot(plan, zone.code, crate.code)
          const cases = lines
            .filter((line) => line.crate_id === crate.id)
            .reduce((sum, line) => sum + line.expected_cases, 0)
          const code = slot.place ?? crate.code
          return { id: crate.id, code, place: slot.place, cases, view: stockPlaceView(code, cases) }
        })
        .sort((left, right) => left.code.localeCompare(right.code, undefined, { numeric: true }))
      const slot = planSlot(plan, zone.code, "")
      const cases = rows.reduce((sum, row) => sum + row.cases, 0)
      return {
        key: slot.zoneKey,
        kind: slot.kind,
        note: cases > 0 ? `${cases.toLocaleString("en-IN")} cs` : "No stock",
        finished: false,
        crates: rows,
      }
    })
    .sort(
      (left, right) =>
        kindOrder[left.kind] - kindOrder[right.kind] || left.key.localeCompare(right.key),
    )
}

export function StartVerificationPage() {
  useDocumentTitle("Start stock verification")
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const godownId = params.get("godown") ?? ""
  const [businessDate, setBusinessDate] = useState(() => params.get("date") ?? today())
  const [selection, setSelection] = useState<PickerSelection>(null)
  const options = useQuery({
    queryKey: ["verification-options"],
    queryFn: listVerificationOptions,
  })
  // Indicators carry open_verification_id so we can block start before the RPC fails.
  const verifications = useQuery({
    queryKey: ["stock-verifications"],
    queryFn: listStockVerifications,
  })

  const godown = options.data?.godowns.find((row) => row.id === godownId) ?? null
  const zones = useMemo(
    () => (options.data?.zones ?? []).filter((zone) => zone.branch_id === godownId),
    [options.data, godownId],
  )
  // Daily checkup always includes every crate in the selected godown.
  const crates = useMemo(
    () =>
      (options.data?.crates ?? []).filter((crate) =>
        zones.some((zone) => zone.id === crate.zone_id),
      ),
    [options.data, zones],
  )
  const zoneIds = useMemo(() => zones.map((zone) => zone.id), [zones])
  const crateIds = useMemo(() => crates.map((crate) => crate.id), [crates])

  const openVerificationId = openVerificationForGodown(
    verifications.data?.indicators ?? [],
    godownId,
  )
  const ready = scopeSelectionReady({
    zoneIds,
    crateIds,
    crates: options.data?.crates ?? [],
  })
  const preview = useQuery({
    queryKey: ["verification-preview", godownId, zoneIds, crateIds],
    enabled: Boolean(godown) && ready && !openVerificationId,
    queryFn: () =>
      previewVerificationScope({
        target_godown: godownId,
        zone_ids: zoneIds,
        crate_ids: crateIds,
      }),
  })
  const pickerZones = useMemo(
    () => stockZones(zones, crates, preview.data?.lines ?? []),
    [zones, crates, preview.data?.lines],
  )
  const start = useMutation({
    // Daily target is the full godown layout: no partial zone or crate ticking.
    mutationFn: () =>
      startStockVerification({
        target_godown: godownId,
        verification_date: businessDate,
        zone_ids: zoneIds,
        crate_ids: crateIds,
        planned_crate_count: crateIds.length,
        daily_scope_kind: "full",
      }),
    onSuccess: (id) => {
      notify.success("Count started.")
      navigate(`/stock-verification/${id}`)
    },
  })
  const issues = startVerificationIssues({ godownId, businessDate, zoneIds, crateIds })
  const canStart =
    Boolean(godown) &&
    issues.length === 0 &&
    ready &&
    verifications.isSuccess &&
    !openVerificationId &&
    !start.isPending
  const lines = preview.data?.lines ?? []
  const cratesWithStock = new Set(
    lines.filter((line) => line.expected_cases > 0).map((line) => line.crate_id),
  ).size
  const crateLines = lines.filter((line) => line.crate_id === selection?.crateId)

  return (
    <section className="min-w-0">
      <PageHeader
        title={
          godown
            ? `Start count in ${formatGodownLabel({ code: godown.code, name: godown.name })}`
            : "Start count"
        }
        description="Starting fixes the system stock figures for this count. No stock is moved."
        action={
          <Button variant="outline" asChild>
            <Link to="/stock-verification">All godowns</Link>
          </Button>
        }
      />
      {options.isLoading ? <LoadingBlock label="Loading godowns" /> : null}
      {options.error ? (
        <p role="alert" className="text-sm break-words text-destructive">
          {options.error.message}
        </p>
      ) : null}
      {options.data ? (
        <div className="grid min-w-0 gap-4 text-sm">
          <div role="group" aria-label="Godown" className="flex flex-wrap gap-2">
            {options.data.godowns.map((row) => (
              <button
                key={row.id}
                type="button"
                aria-pressed={row.id === godownId}
                onClick={() => {
                  setSelection(null)
                  start.reset()
                  setParams({ godown: row.id }, { replace: true })
                }}
                className={cn(
                  "min-h-11 cursor-pointer rounded-xl border px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
                  row.id === godownId
                    ? "border-navy bg-navy text-white"
                    : "border-slate-300 bg-white text-navy",
                )}
              >
                {formatGodownLabel({ code: row.code, name: row.name })}
              </button>
            ))}
          </div>

          {!godown ? <p className="text-muted-foreground">Pick a godown to see its floor.</p> : null}

          {godown && openVerificationId ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-amber-950 ring-1 ring-amber-200"
            >
              <p>A count is already open in this godown. Close it before starting another.</p>
              <Button asChild className="h-11">
                <Link to={`/stock-verification/${openVerificationId}`}>Continue count</Link>
              </Button>
            </div>
          ) : null}

          {godown && !openVerificationId ? (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <p className="text-base font-semibold">
                  {preview.data
                    ? `${caseText(preview.data.expected_cases)} of ${preview.data.product_count} ${preview.data.product_count === 1 ? "product" : "products"} in ${cratesWithStock} ${cratesWithStock === 1 ? "crate" : "crates"}`
                    : ""}
                </p>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="grid gap-1 font-medium">
                    Count date
                    <input
                      type="date"
                      aria-label="Business date"
                      className="h-11 rounded-lg border border-input bg-white px-2.5 font-normal"
                      value={businessDate}
                      onChange={(event) => setBusinessDate(event.target.value)}
                    />
                  </label>
                  <Button
                    type="button"
                    className="h-11"
                    disabled={!canStart}
                    onClick={() => start.mutate()}
                  >
                    {start.isPending ? "Starting" : "Start count"}
                  </Button>
                </div>
              </div>
              {issues.length > 0 ? (
                <ul className="grid gap-1 text-destructive">
                  {issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              ) : null}
              {start.error ? (
                <p role="alert" className="break-words text-destructive">
                  {verificationErrorMessage(start.error)}
                </p>
              ) : null}
              {preview.isLoading ? <LoadingBlock label="Loading floor map" /> : null}
              {preview.error ? (
                <p role="alert" className="break-words text-destructive">
                  {preview.error.message}
                </p>
              ) : null}
              {preview.data ? (
                <FloorPicker
                  plan={plan}
                  zones={pickerZones}
                  selection={selection}
                  onSelect={setSelection}
                  legend={[
                    { tone: "stock", label: "Has stock to count" },
                    { tone: "empty", label: "Empty in the system" },
                  ]}
                  placeholder={
                    <div className="grid gap-1">
                      <h2 className="text-lg font-semibold">Before you start</h2>
                      <p className="text-muted-foreground">
                        Blue crates hold stock. Pick one to see its products, or start the count.
                      </p>
                    </div>
                  }
                >
                  {crateLines.length === 0 ? (
                    <p className="text-muted-foreground">The system has no stock here.</p>
                  ) : (
                    <ul className="grid gap-3">
                      {crateLines.map((line) => (
                        <li
                          key={line.product_id}
                          className="flex min-w-0 items-start justify-between gap-3"
                        >
                          <span className="min-w-0">
                            <span className="block font-medium">{line.product_name}</span>
                            <span className="block text-xs text-muted-foreground">{line.sku}</span>
                          </span>
                          <span className="shrink-0 font-semibold">
                            {caseText(line.expected_cases)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </FloorPicker>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

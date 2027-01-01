import { useMemo, useState } from "react"
import { Link, useParams } from "react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { CountLine } from "@/features/stock-verification/components/CountLine"
import { FinishPanel } from "@/features/stock-verification/components/FinishPanel"
import {
  FloorPicker,
  type PickerSelection,
  type PickerZone,
} from "@/features/stock-verification/components/FloorPicker"
import { FoundProductForm } from "@/features/stock-verification/components/FoundProductForm"
import {
  countLegend,
  countPlaceView,
} from "@/features/stock-verification/components/place-view"
import {
  emptyDraft,
  type QuantityDraft,
} from "@/features/stock-verification/components/quantity-draft"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { useAccess } from "@/lib/access/use-access"
import { getStockVerification, type VerificationDetail } from "@/lib/verification/api"
import {
  buildCountBoard,
  caseText,
  formatBusinessDate,
  isPending,
  lineStep,
  nextPendingCrate,
  verificationStatusLabel,
  type CountBoard,
} from "@/lib/verification/count-board"
import { verificationActions, type VerificationStatus } from "@/lib/verification/rules"
import { MILK_GODOWN_PLAN } from "@/lib/warehouse/floor-plan"
import { formatGodownLabel } from "@/lib/warehouse/labels"

const statusTone: Record<VerificationStatus, StatusTone> = {
  draft: "neutral",
  counting: "info",
  submitted: "info",
  recount: "warning",
  review: "warning",
  closed: "success",
}

// Every godown uses this plan today. See floorPlanForGodown.
const plan = MILK_GODOWN_PLAN

export function VerificationDetailPage() {
  const { verificationId = "" } = useParams()
  const detail = useQuery({
    queryKey: ["stock-verification", verificationId],
    enabled: Boolean(verificationId),
    queryFn: () => getStockVerification(verificationId),
  })
  const header = detail.data?.verification
  useDocumentTitle(header?.verification_number ?? "Stock verification")

  return (
    <section className="min-w-0">
      <PageHeader
        title={header ? formatGodownLabel({ name: header.godown_name }) : "Daily count"}
        description={
          header
            ? `Count ${header.verification_number} for ${formatBusinessDate(header.business_date)}, started by ${header.started_by_name ?? "Unknown"}`
            : undefined
        }
        action={
          <div className="flex items-center gap-3">
            {header ? (
              <StatusBadge tone={statusTone[header.status]}>
                {verificationStatusLabel(header.status)}
              </StatusBadge>
            ) : null}
            <Button variant="outline" asChild>
              <Link to="/stock-verification">All godowns</Link>
            </Button>
          </div>
        }
      />
      {detail.isLoading ? <LoadingBlock label="Loading count" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm break-words text-destructive">
          {detail.error.message}
        </p>
      ) : null}
      {detail.data ? <CountWorkspace key={verificationId} detail={detail.data} /> : null}
    </section>
  )
}

function CountWorkspace({ detail }: { detail: VerificationDetail }) {
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const { id, status } = detail.verification
  const board = useMemo(() => buildCountBoard(detail, plan), [detail])
  // Half-typed counts live here so opening another crate does not lose them.
  const [drafts, setDrafts] = useState<Record<string, QuantityDraft>>({})
  useUnsavedWorkGuard(
    `verification-${id}`,
    Object.values(drafts).some((draft) => draft.cases.trim() || draft.pieces.trim()),
  )
  const [selection, setSelection] = useState<PickerSelection>(() => {
    const first = nextPendingCrate(board, null)
    return first ? { zoneKey: first.zoneKey, crateId: first.id } : null
  })
  // The first crate opens by itself. Only a crate the keeper opens takes the keyboard.
  const [focusCount, setFocusCount] = useState(false)
  const actions = verificationActions({
    canVerify: can("stock.verify"),
    canCount: can("stock.count_assist"),
    canStart: can("stock.count.start") || can("stock.verify"),
    canSubmit: can("stock.count.submit") || can("stock.verify"),
    canReport: can("stock.discrepancy.report"),
    status,
  })
  const crate = board.crates.find((row) => row.id === selection?.crateId) ?? null
  const next = nextPendingCrate(board, crate?.id ?? null)

  function open(target: { zoneKey: string; id: string } | null) {
    setFocusCount(target !== null)
    setSelection(target ? { zoneKey: target.zoneKey, crateId: target.id } : null)
  }

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["stock-verification", id] })
    await queryClient.invalidateQueries({ queryKey: ["stock-verifications"] })
    await queryClient.invalidateQueries({ queryKey: ["stock-verification-summary"] })
  }

  /** After a save, move on by itself once nothing in this crate is waiting. */
  async function refreshLine() {
    await refresh()
    const latest = queryClient.getQueryData<VerificationDetail>(["stock-verification", id])
    if (!latest || !crate) return
    const latestBoard = buildCountBoard(latest, plan)
    const current = latestBoard.crates.find((row) => row.id === crate.id)
    if (!current || isPending(current.state)) return
    // Skip the move when the keeper already opened another crate while it was saving.
    const following = nextPendingCrate(latestBoard, crate.id)
    setFocusCount(following !== null)
    setSelection((now) =>
      now?.crateId !== crate.id
        ? now
        : following
          ? { zoneKey: following.zoneKey, crateId: following.id }
          : null,
    )
  }

  const zones: PickerZone[] = board.zones.map((zone) => ({
    key: zone.key,
    kind: zone.kind,
    note: zone.withStock === 0 ? "No stock" : `${zone.finished} of ${zone.withStock}`,
    finished: zone.withStock > 0 && zone.finished === zone.withStock,
    crates: zone.crates.map((row) => ({
      id: row.id,
      code: row.code,
      place: row.place,
      view: countPlaceView(row),
    })),
  }))
  const firstPendingLine = crate?.lines.find((line) => {
    const step = lineStep(line, status)
    return step === "count" || step === "recount"
  })

  return (
    <div className="grid min-w-0 gap-4">
      <Progress detail={detail} board={board} />
      <FloorPicker
        plan={plan}
        zones={zones}
        selection={selection}
        onSelect={(value) => {
          setFocusCount(Boolean(value?.crateId))
          setSelection(value)
        }}
        legend={countLegend}
        placeholder={
          <div className="grid gap-1">
            <h2 className="text-lg font-semibold">
              {status === "closed"
                ? "Count closed"
                : next
                  ? "Pick a crate"
                  : "All crates with stock are counted"}
            </h2>
            <p className="text-muted-foreground">
              {status === "closed"
                ? "Pick a crate to see what was counted."
                : next
                  ? "Pick a zone or a crate to start."
                  : "Finish the count below. To add a product found in an empty crate, pick that crate first."}
            </p>
          </div>
        }
      >
        {crate ? (
          <div key={crate.id} className="grid min-w-0 gap-4">
            {crate.lines.length === 0 ? (
              <p className="text-muted-foreground">
                The system has no stock here.
                {actions.canSaveCount ? " If the crate is empty, there is nothing to do." : ""}
              </p>
            ) : null}
            {crate.lines.map((line) => (
              <CountLine
                // A new version resets the reason and note fields to what was saved.
                key={`${line.id}-${line.line_version}`}
                line={line}
                status={status}
                actions={actions}
                draft={drafts[line.id] ?? emptyDraft}
                onDraft={(draft) => setDrafts((current) => ({ ...current, [line.id]: draft }))}
                autoFocus={focusCount && line.id === firstPendingLine?.id}
                onSaved={refreshLine}
              />
            ))}
            {actions.canSaveCount ? (
              <FoundProductForm
                verificationId={id}
                crate={crate}
                products={detail.products}
                onSaved={refreshLine}
              />
            ) : null}
            {next && next.id !== crate.id ? (
              <Button
                type="button"
                variant={isPending(crate.state) ? "outline" : "default"}
                className="h-11"
                onClick={() => open(next)}
              >
                Go to {next.code}
              </Button>
            ) : null}
          </div>
        ) : null}
      </FloorPicker>
      <FinishPanel
        detail={detail}
        actions={actions}
        board={board}
        onSaved={refresh}
        onShow={(state) => open(nextPendingCrate(board, crate?.id ?? null, state))}
      />
    </div>
  )
}

function productText(count: number) {
  return `${count} ${count === 1 ? "product" : "products"}`
}

function Progress({ detail, board }: { detail: VerificationDetail; board: CountBoard }) {
  const header = detail.verification
  const { shortages, overages } = detail.closure
  const system = detail.lines.reduce((sum, line) => sum + line.expected_cases, 0)
  const counted = detail.lines.reduce(
    (sum, line) => sum + (line.recount_cases ?? line.counted_cases ?? 0),
    0,
  )
  const correction = header.closure_result && header.closure_result !== "matched"
  return (
    <div className="grid min-w-0 gap-3 text-sm break-words">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="text-base font-semibold">
          {board.finished} of {board.withStock} {board.withStock === 1 ? "crate" : "crates"} with
          stock counted
        </p>
        <p className="text-muted-foreground">
          System {caseText(system)}, counted {caseText(counted)}
          {shortages > 0 ? `, ${productText(shortages)} short` : ""}
          {overages > 0 ? `, ${productText(overages)} over` : ""}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label="Crates with stock counted"
        aria-valuemin={0}
        aria-valuemax={board.withStock}
        aria-valuenow={board.finished}
        className="h-2 overflow-hidden rounded-full bg-slate-200"
      >
        <div
          className="h-full rounded-full bg-emerald-600 transition-[width] duration-200 motion-reduce:transition-none"
          style={{
            width: `${board.withStock === 0 ? 0 : (board.finished / board.withStock) * 100}%`,
          }}
        />
      </div>
      {header.manager_return_note ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-950 ring-1 ring-amber-200">
          Returned by {header.returned_by_name ?? "the reviewer"}: {header.manager_return_note}
        </p>
      ) : null}
      {detail.unassigned_movements.length > 0 ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-950 ring-1 ring-amber-200">
          Stock that is not on this count moved into a crate:{" "}
          {detail.unassigned_movements
            .map((row) => {
              const code = detail.scopes.find((scope) => scope.crate_id === row.crate_id)?.crate_code
              return `${row.product_name}${code ? ` in ${code}` : ""}`
            })
            .join(", ")}
          . Open that crate and add the product before closing.
        </p>
      ) : null}
      {header.closure_result ? (
        <p>
          Result: {header.closure_result.replaceAll("_", " ")}
          {header.closure_note ? `. Note: ${header.closure_note}` : ""}
        </p>
      ) : null}
      {correction ? (
        <p>
          Stock was not changed by this count. To correct it,{" "}
          <Link className="text-brand underline underline-offset-2" to="/stock-adjustments/new">
            request a stock adjustment
          </Link>
          .
        </p>
      ) : null}
    </div>
  )
}

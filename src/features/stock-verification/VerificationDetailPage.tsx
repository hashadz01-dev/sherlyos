import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { Link, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { VerificationGeoCamera } from "@/features/stock-verification/VerificationGeoCamera"
import { Input } from "@/components/ui/input"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { useAccess } from "@/lib/access/use-access"
import { getProduct } from "@/lib/masters/product-search"
import { parseUnitsPerCase } from "@/lib/orders/line-quantity"
import { notify } from "@/lib/utilities/notify"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import {
  addVerificationFoundProduct,
  closeStockVerification,
  getStockVerification,
  reportStockDiscrepancy,
  requestVerificationRecount,
  returnStockVerification,
  reviewVerificationDiscrepancy,
  reviewVerificationInactiveObject,
  saveVerificationCount,
  saveVerificationRecount,
  setVerificationVarianceReason,
  submitStockVerification,
  uploadVerificationPhoto,
  verificationPhotoPreview,
  type VerificationDetail,
  type VerificationLine,
} from "@/lib/verification/api"
import {
  canCloseVerification,
  countStatus,
  evidenceSatisfiesClosure,
  finalConfirmedCases,
  parsePhysicalCount,
  photoUploadTransition,
  recountRequired,
  sameIdSet,
  suggestedClosureResult,
  varianceReasonCodes,
  varianceReasonLabels,
  verificationActions,
  verificationErrorMessage,
  type ClosureResult,
  type PhotoUploadState,
  type VarianceReasonCode,
  type VerificationStatus,
} from "@/lib/verification/rules"

const statusTone: Record<VerificationStatus, StatusTone> = {
  draft: "neutral",
  counting: "info",
  submitted: "info",
  recount: "warning",
  review: "warning",
  closed: "success",
}

const closeCopy =
  "Closing this verification permanently records the physical stock check and its discrepancies. Inventory balances will not change."

/** Full-width on phones so long option labels cannot stretch the card past the viewport. */
const selectClassName =
  "h-10 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"

/** ISO strings from the API wrap poorly on narrow screens; prefer a local clock. */
function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

/** Pack size for a selected SKU. Verification still posts whole carton cases. */
function useProductPack(productId: string) {
  const product = useQuery({
    queryKey: ["product-by-id", productId],
    queryFn: () => getProduct(productId),
    enabled: productId !== "",
  })
  return {
    unitsPerCase: parseUnitsPerCase(product.data?.billed_units_per_case),
    billingUnit: product.data?.billing_unit || "pieces",
    loading: product.isLoading,
  }
}

/**
 * Cases and pieces sit together so a keeper can record a carton count plus loose units.
 * Pieces stay blank until a product is chosen.
 */
function PhysicalQuantityFields({
  sku,
  cases,
  pieces,
  onCasesChange,
  onPiecesChange,
  unitsPerCase,
  billingUnit,
  disabled = false,
}: {
  sku: string
  cases: string
  pieces: string
  onCasesChange: (value: string) => void
  onPiecesChange: (value: string) => void
  unitsPerCase: number | null
  billingUnit: string
  disabled?: boolean
}) {
  return (
    <div className="grid min-w-0 gap-2">
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">
          Cases
          <Input
            aria-label={`Count ${sku}`}
            inputMode="numeric"
            value={cases}
            disabled={disabled}
            onChange={(event) => onCasesChange(event.target.value)}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          Pieces
          <Input
            aria-label={`Pieces ${sku}`}
            inputMode="numeric"
            value={pieces}
            disabled={disabled}
            onChange={(event) => onPiecesChange(event.target.value)}
          />
        </label>
      </div>
      {unitsPerCase ? (
        <p className="text-xs text-muted-foreground">
          {unitsPerCase} {billingUnit} per case. Extra pieces must fill whole cases.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          This product has no pack size. Count whole cases; leave pieces at 0.
        </p>
      )}
    </div>
  )
}

export function VerificationDetailPage() {
  const { verificationId = "" } = useParams()
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const detail = useQuery({
    queryKey: ["stock-verification", verificationId],
    enabled: Boolean(verificationId),
    queryFn: () => getStockVerification(verificationId),
  })
  useDocumentTitle(detail.data?.verification.verification_number ?? "Stock verification")
  // Lines ticked for recount are shared with the closure panel so Close stays disabled
  // while a recount is being requested.
  const [recountLineIds, setRecountLineIds] = useState<string[]>([])

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["stock-verification", verificationId] })
    await queryClient.invalidateQueries({ queryKey: ["stock-verifications"] })
  }

  const actions = detail.data
    ? verificationActions({
        canVerify: can("stock.verify"),
        canCount: can("stock.count_assist"),
        canStart: can("stock.count.start") || can("stock.verify"),
        canSubmit: can("stock.count.submit") || can("stock.verify"),
        canReport: can("stock.discrepancy.report"),
        status: detail.data.verification.status,
      })
    : null

  return (
    <section className="min-w-0">
      <PageHeader
        title={detail.data?.verification.verification_number ?? "Stock verification"}
        description="Store Keeper counts against the frozen snapshot, then reviews and closes without posting stock."
        action={
          <Button variant="outline" className="w-full sm:w-auto" asChild>
            <Link to="/stock-verification">Back</Link>
          </Button>
        }
      />
      {detail.isLoading ? <LoadingBlock label="Loading verification" /> : null}
      {detail.error ? (
        <p role="alert" className="text-sm break-words text-destructive">
          {detail.error.message}
        </p>
      ) : null}
      {detail.data && actions ? (
        <div className="grid min-w-0 gap-6">
          <Summary detail={detail.data} />
          <Lines detail={detail.data} actions={actions} onSaved={refresh} />
          <FoundProduct detail={detail.data} actions={actions} onSaved={refresh} />
          <Evidence detail={detail.data} actions={actions} onSaved={refresh} />
          <ManagerReturnPanel
            detail={detail.data}
            actions={actions}
            onSaved={refresh}
            lineIds={recountLineIds}
            setLineIds={setRecountLineIds}
          />
          <ClosurePanel
            detail={detail.data}
            actions={actions}
            onSaved={refresh}
            recountLineCount={recountLineIds.length}
          />
        </div>
      ) : null}
    </section>
  )
}

function Summary({ detail }: { detail: VerificationDetail }) {
  const header = detail.verification
  const closure = detail.closure
  const planned = header.planned_crate_count ?? detail.scopes.length
  const checked = detail.scopes.filter((scope) =>
    detail.lines
      .filter((line) => line.crate_id === scope.crate_id)
      .every((line) => line.counted_cases !== null),
  ).length
  return (
    <div className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200 md:grid-cols-2">
      <p>
        Status <StatusBadge tone={statusTone[header.status]}>{header.status}</StatusBadge>
      </p>
      <p>Business date {header.business_date}</p>
      <p>Godown {formatGodownLabel({ name: header.godown_name })}</p>
      <p>Lead checker {header.started_by_name ?? "Unknown"}</p>
      <p className="md:col-span-2">
        Scope {detail.scopes.map((scope) => `${scope.zone_code}/${scope.crate_code}`).join(", ")}
      </p>
      <p>
        Planned crates {planned} · Checked crates {checked} · Completion{" "}
        {planned > 0 ? Math.round((checked / planned) * 100) : 0}%
        {header.daily_scope_kind ? ` · ${header.daily_scope_kind}` : ""}
      </p>
      <p>
        Progress {closure.lines_counted}/{closure.lines_total} counted
      </p>
      <p>Matched {closure.matched}</p>
      <p>
        Shortages {closure.shortages} · Overages {closure.overages}
      </p>
      <p>Movement-affected lines {closure.movement_affected}</p>
      <p>Verified photos {closure.verified_photos}</p>
      {header.submission_revision ? <p>Submission revision {header.submission_revision}</p> : null}
      {header.manager_return_note ? (
        <p className="md:col-span-2 rounded-xl bg-amber-50 px-3 py-2 text-amber-950 ring-1 ring-amber-200">
          Manager return note ({header.returned_by_name ?? "Store Keeper"}): {header.manager_return_note}
        </p>
      ) : null}
      {header.closure_result ? <p>Result {header.closure_result.replaceAll("_", " ")}</p> : null}
      {header.closure_note ? <p>Closure note {header.closure_note}</p> : null}
      {header.correction_request_status === "requested" ? (
        <p>
          A correction is requested. Stock has not been adjusted.{" "}
          <Link className="underline underline-offset-2" to="/stock-adjustments/new">
            Open adjustment request
          </Link>
        </p>
      ) : null}
      {header.closure_result === "variance_recorded" || header.closure_result === "correction_requested" ? (
        <p>
          Count approval does not post inventory. Use{" "}
          <Link className="underline underline-offset-2" to="/stock-adjustments">
            Stock adjustments
          </Link>{" "}
          for a separate authorization.
        </p>
      ) : null}
    </div>
  )
}

function Lines({
  detail,
  actions,
  onSaved,
}: {
  detail: VerificationDetail
  actions: ReturnType<typeof verificationActions>
  onSaved: () => Promise<void>
}) {
  return (
    <div className="grid min-w-0 gap-4">
      {detail.unassigned_movements.length > 0 ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm break-words text-amber-900 ring-1 ring-amber-200">
          Stock moved into a selected crate for a product that is not on this verification. Add that
          product before closure.
        </p>
      ) : null}
      {detail.lines.map((line) => (
        <LineCard key={line.id} line={line} actions={actions} onSaved={onSaved} />
      ))}
      {detail.lines.length === 0 ? (
        <p className="text-sm break-words text-muted-foreground">
          No positive balances were in the selected crates. Add a physically found product if one is present.
        </p>
      ) : null}
    </div>
  )
}

function LineCard({
  line,
  actions,
  onSaved,
}: {
  line: VerificationLine
  actions: ReturnType<typeof verificationActions>
  onSaved: () => Promise<void>
}) {
  const [count, setCount] = useState("")
  const [countPieces, setCountPieces] = useState("")
  const [recount, setRecount] = useState("")
  const [recountPieces, setRecountPieces] = useState("")
  const pack = useProductPack(line.product_id)
  const [reason, setReason] = useState(line.discrepancy_reason ?? "")
  const [reasonCode, setReasonCode] = useState<VarianceReasonCode | "">(
    (line.variance_reason_code as VarianceReasonCode | null) ?? "",
  )
  const [reasonNote, setReasonNote] = useState(line.variance_reason_note ?? "")
  const [inactiveReason, setInactiveReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  // In-progress physical counts must not be wiped by a PWA skipWaiting reload.
  const lineDraftDirty =
    count.trim() !== "" ||
    countPieces.trim() !== "" ||
    recount.trim() !== "" ||
    recountPieces.trim() !== "" ||
    inactiveReason.trim() !== "" ||
    reason !== (line.discrepancy_reason ?? "") ||
    reasonNote !== (line.variance_reason_note ?? "") ||
    reasonCode !== ((line.variance_reason_code as VarianceReasonCode | null) ?? "")
  useUnsavedWorkGuard(`verification-line-${line.id}`, lineDraftDirty)
  const initialVariance =
    line.counted_cases === null ? null : line.counted_cases - line.expected_cases
  const variance = line.final_variance_cases ?? initialVariance
  const needsRecount = recountRequired(variance, line.recount_cases)
  const confirmed = finalConfirmedCases({
    expectedCases: line.expected_cases,
    countedCases: line.counted_cases,
    recountCases: line.recount_cases,
  })
  const allowPreSubmitRecount =
    actions.canSaveRecount &&
    line.counted_cases !== null &&
    line.counted_cases !== line.expected_cases &&
    (line.recount_requested || line.recount_cases === null)
  const movementsPending =
    (line.movement_ids.length > 0 || (variance !== null && variance !== 0)) &&
    !sameIdSet(line.acknowledged_ledger_ids, line.movement_ids)
  const inactive =
    !line.product_active || !line.crate_active || !line.zone_active
  const run = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => {
      setError(null)
      await action()
    },
    onSuccess: async () => {
      notify.success("Verification updated.")
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })

  return (
    <article className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 flex-1 font-medium">
          {line.zone_code} · {line.crate_code} · {line.sku} {line.product_name}
        </h2>
        <StatusBadge tone={needsRecount ? "warning" : "neutral"}>
          {countStatus({
            countedCases: line.counted_cases,
            recountCases: line.recount_cases,
            recountRequested: line.recount_requested,
          })}
        </StatusBadge>
      </header>
      <div className="grid min-w-0 gap-1 sm:grid-cols-2">
        <p>System cases {line.expected_cases}</p>
        <p>Physical cases {line.counted_cases ?? "Not counted"}</p>
        <p>Recount {line.recount_cases ?? "No recount"}</p>
        <p>Final confirmed {confirmed ?? "Waiting"}</p>
        <p>Ledger movement {line.ledger_movement_cases}</p>
        <p>Reconciled expected {line.reconciled_expected_cases ?? "Waiting for a count"}</p>
        <p>
          Variance {variance ?? "Waiting"}{" "}
          {variance === null ? "" : variance === 0 ? "(Match)" : variance < 0 ? "(Short)" : "(Excess)"}
        </p>
        {line.variance_reason_code ? (
          <p>
            Reason{" "}
            {varianceReasonLabels[line.variance_reason_code as VarianceReasonCode] ??
              line.variance_reason_code}
            {line.variance_reason_note ? ` · ${line.variance_reason_note}` : ""}
          </p>
        ) : null}
      </div>
      {line.first_counted_at ? (
        <p>
          First count by {line.first_counted_by_name ?? "Unknown"} at {formatWhen(line.first_counted_at)}
        </p>
      ) : null}
      {line.recounted_at ? (
        <p>
          Recount by {line.recounted_by_name ?? "Unknown"} at {formatWhen(line.recounted_at)}
        </p>
      ) : null}
      {line.movements.length > 0 ? (
        <ul className="grid min-w-0 gap-1">
          {line.movements.map((movement) => (
            <li key={movement.ledger_id}>
              {movement.transaction_type} {movement.reference_number}: {movement.quantity} cases
            </li>
          ))}
        </ul>
      ) : (
        <p>No ledger movement since the snapshot.</p>
      )}
      {inactive ? (
        <p className="text-amber-800">
          This crate, zone, or product became inactive. The snapshot and counts stay on the verification.
        </p>
      ) : null}
      {line.reviewed_at ? (
        <p>
          Reviewed by {line.reviewed_by_name ?? "Unknown"}
          {line.discrepancy_reason ? `: ${line.discrepancy_reason}` : ""}
        </p>
      ) : null}
      {line.inactive_reviewed_at ? (
        <p>
          Inactive review by {line.inactive_reviewed_by_name ?? "Unknown"}: {line.inactive_review_reason}
        </p>
      ) : null}
      {actions.canSaveCount && line.counted_cases === null ? (
        <div className="grid min-w-0 gap-2">
          <PhysicalQuantityFields
            sku={line.sku}
            cases={count}
            pieces={countPieces}
            onCasesChange={setCount}
            onPiecesChange={setCountPieces}
            unitsPerCase={pack.unitsPerCase}
            billingUnit={pack.billingUnit}
          />
          <Button
            type="button"
            className="w-full sm:w-auto"
            onClick={() => {
              const parsed = parsePhysicalCount({
                casesText: count,
                piecesText: countPieces,
                unitsPerCase: pack.unitsPerCase,
              })
              if (!parsed.ok) {
                setError(parsed.message)
                return
              }
              run.mutate(() => saveVerificationCount(line.id, parsed.cases, line.line_version))
            }}
          >
            Save count
          </Button>
        </div>
      ) : null}
      {actions.canSetVarianceReason &&
      line.counted_cases !== null &&
      line.counted_cases !== line.expected_cases ? (
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">
            Variance reason
            <select
              aria-label={`Variance reason ${line.sku}`}
              className={selectClassName}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value as VarianceReasonCode | "")}
            >
              <option value="">Select a reason</option>
              {varianceReasonCodes.map((code) => (
                <option key={code} value={code}>
                  {varianceReasonLabels[code]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1">
            Other remarks
            <Input
              aria-label={`Variance remarks ${line.sku}`}
              value={reasonNote}
              onChange={(event) => setReasonNote(event.target.value)}
              disabled={reasonCode !== "other" && reasonCode !== ""}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            disabled={!reasonCode}
            onClick={() =>
              run.mutate(() =>
                setVerificationVarianceReason(line.id, reasonCode, reasonNote || null),
              )
            }
          >
            Save variance reason
          </Button>
        </div>
      ) : null}
      {actions.canRequestRecount && line.counted_cases !== null && variance !== 0 ? (
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          onClick={() => run.mutate(() => requestVerificationRecount(line.id))}
        >
          Request recount
        </Button>
      ) : null}
      {allowPreSubmitRecount ? (
        <div className="grid min-w-0 gap-2">
          <p className="font-medium">Recount</p>
          <PhysicalQuantityFields
            sku={`recount ${line.sku}`}
            cases={recount}
            pieces={recountPieces}
            onCasesChange={setRecount}
            onPiecesChange={setRecountPieces}
            unitsPerCase={pack.unitsPerCase}
            billingUnit={pack.billingUnit}
          />
          <Button
            type="button"
            className="w-full sm:w-auto"
            onClick={() => {
              const parsed = parsePhysicalCount({
                casesText: recount,
                piecesText: recountPieces,
                unitsPerCase: pack.unitsPerCase,
              })
              if (!parsed.ok) {
                setError(parsed.message)
                return
              }
              run.mutate(() => saveVerificationRecount(line.id, parsed.cases, line.line_version))
            }}
          >
            Save recount
          </Button>
        </div>
      ) : null}
      {actions.canReport && variance !== null && (variance !== 0 || line.movement_ids.length > 0) ? (
        <div className="grid min-w-0 gap-2 sm:flex sm:flex-wrap sm:items-end">
          <label className="grid min-w-0 flex-1 gap-1">
            Discrepancy reason
            <Input aria-label={`Reason ${line.sku}`} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => run.mutate(() => reportStockDiscrepancy(line.id, reason))}
          >
            Report discrepancy
          </Button>
        </div>
      ) : null}
      {actions.canReview && line.counted_cases !== null && !line.recount_requested && (needsRecount === false) && (variance !== 0 || movementsPending) ? (
        <Button
          type="button"
          className="w-full sm:w-auto"
          onClick={() =>
            run.mutate(() => reviewVerificationDiscrepancy(line.id, reason, line.movement_ids))
          }
        >
          Review discrepancy
        </Button>
      ) : null}
      {actions.canReviewInactive && inactive && !line.inactive_reviewed_at ? (
        <div className="grid min-w-0 gap-2 sm:flex sm:flex-wrap sm:items-end">
          <label className="grid min-w-0 flex-1 gap-1">
            Inactive review reason
            <Input
              aria-label={`Inactive review ${line.sku}`}
              value={inactiveReason}
              onChange={(event) => setInactiveReason(event.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() =>
              run.mutate(() => reviewVerificationInactiveObject("line", line.id, inactiveReason))
            }
          >
            Review inactive item
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
    </article>
  )
}

function FoundProduct({
  detail,
  actions,
  onSaved,
}: {
  detail: VerificationDetail
  actions: ReturnType<typeof verificationActions>
  onSaved: () => Promise<void>
}) {
  const [crateId, setCrateId] = useState(detail.scopes[0]?.crate_id ?? "")
  const [productId, setProductId] = useState("")
  const [cases, setCases] = useState("")
  const [pieces, setPieces] = useState("")
  const [error, setError] = useState<string | null>(null)
  const pack = useProductPack(productId)
  const selectedProduct = detail.products.find((product) => product.id === productId)
  // Snapshot lines already carry expected cases for this crate and SKU.
  const existingLine = detail.lines.find(
    (line) => line.crate_id === crateId && line.product_id === productId,
  )
  const countedCases = existingLine?.counted_cases ?? null
  const alreadyCounted = countedCases !== null
  const pieceTotal =
    countedCases !== null && pack.unitsPerCase ? countedCases * pack.unitsPerCase : null
  const add = useMutation({
    mutationFn: async (countedCases: number) => {
      if (existingLine) {
        if (existingLine.counted_cases !== null) {
          throw new Error("count was already recorded")
        }
        await saveVerificationCount(existingLine.id, countedCases, existingLine.line_version)
        return
      }
      const lineId = await addVerificationFoundProduct({
        target_verification: detail.verification.id,
        target_crate: crateId,
        target_product: productId,
      })
      // New found lines start at version 1 and still need the physical count.
      await saveVerificationCount(lineId, countedCases, 1)
    },
    onSuccess: async () => {
      setError(null)
      setProductId("")
      setCases("")
      setPieces("")
      notify.success(
        existingLine ? "Physical count saved." : "Found product added with the physical count.",
      )
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })
  if (!actions.canSaveCount || detail.verification.status === "closed") return null
  return (
    <form
      className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200"
      onSubmit={(event) => {
        event.preventDefault()
        if (alreadyCounted) {
          setError("This product is already counted on the selected crate.")
          return
        }
        const parsed = parsePhysicalCount({
          casesText: cases,
          piecesText: pieces,
          unitsPerCase: pack.unitsPerCase,
        })
        if (!parsed.ok) {
          setError(parsed.message)
          return
        }
        add.mutate(parsed.cases)
      }}
    >
      <h2 className="font-medium">Physically found product</h2>
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <label className="grid min-w-0 gap-1">
          Crate
          <select
            aria-label="Found product crate"
            className={selectClassName}
            value={crateId}
            onChange={(event) => {
              const nextCrateId = event.target.value
              setCrateId(nextCrateId)
              const nextLine = detail.lines.find(
                (line) => line.crate_id === nextCrateId && line.product_id === productId,
              )
              setCases(
                nextLine?.counted_cases == null ? "" : String(nextLine.counted_cases),
              )
              setPieces(nextLine?.counted_cases == null ? "" : "0")
              setError(null)
            }}
          >
            {detail.scopes.map((scope) => (
              <option key={scope.crate_id} value={scope.crate_id}>
                {scope.crate_code}
              </option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-1">
          Product
          <select
            aria-label="Found product"
            className={selectClassName}
            value={productId}
            onChange={(event) => {
              const nextId = event.target.value
              setProductId(nextId)
              const nextLine = detail.lines.find(
                (line) => line.crate_id === crateId && line.product_id === nextId,
              )
              // Prefill a saved count so selecting the product shows cases and pieces.
              setCases(nextLine?.counted_cases === null || nextLine?.counted_cases === undefined ? "" : String(nextLine.counted_cases))
              setPieces(nextLine?.counted_cases == null ? "" : "0")
              setError(null)
            }}
          >
            <option value="">Select a product</option>
            {detail.products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.sku} · {product.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {productId ? (
        <div className="grid min-w-0 gap-2">
          <p>
            System cases {existingLine ? existingLine.expected_cases : 0}
            {selectedProduct ? ` · ${selectedProduct.sku}` : ""}
          </p>
          {alreadyCounted ? (
            <p>
              Physical cases {existingLine?.counted_cases}
              {pieceTotal !== null ? ` · ${pieceTotal} ${pack.billingUnit}` : ""}
            </p>
          ) : null}
          {pack.loading ? (
            <p className="text-muted-foreground">Loading pack size</p>
          ) : (
            <PhysicalQuantityFields
              sku={selectedProduct?.sku ?? "found product"}
              cases={cases}
              pieces={pieces}
              onCasesChange={setCases}
              onPiecesChange={setPieces}
              unitsPerCase={pack.unitsPerCase}
              billingUnit={pack.billingUnit}
              disabled={alreadyCounted}
            />
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        className="w-full sm:w-auto"
        disabled={
          !crateId || !productId || alreadyCounted || add.isPending || pack.loading
        }
      >
        {existingLine ? "Save count" : "Add product"}
      </Button>
    </form>
  )
}

function Evidence({
  detail,
  actions,
  onSaved,
}: {
  detail: VerificationDetail
  actions: ReturnType<typeof verificationActions>
  onSaved: () => Promise<void>
}) {
  const [cameraOpen, setCameraOpen] = useState(false)
  const [photo, setPhoto] = useState<PhotoUploadState>({ status: "idle", message: null })
  const [preview, setPreview] = useState<string | null>(null)
  const ready = evidenceSatisfiesClosure(
    detail.evidence.map((item) => ({ verifiedAt: item.verified_at })),
  )
  // Camera-only proof: stamped JPEG includes GPS + date/time; no gallery upload.
  const upload = useMutation({
    mutationFn: (file: File) => uploadVerificationPhoto(detail.verification.id, file, ""),
    onSuccess: async () => {
      setPhoto(photoUploadTransition(photo, { type: "finish" }))
      notify.success("Photo attached.")
      await onSaved()
    },
    onError: (caught) =>
      setPhoto(photoUploadTransition(photo, { type: "fail", message: verificationErrorMessage(caught) })),
  })

  function attachCapturedPhoto(file: File) {
    if (file.type !== "image/jpeg" || file.size > 10_485_760) {
      setPhoto(
        photoUploadTransition(photo, {
          type: "invalid",
          message: "Captured photo must be a JPEG up to 10 MB.",
        }),
      )
      return
    }
    setPhoto(photoUploadTransition(photo, { type: "start" }))
    upload.mutate(file)
  }

  return (
    <section className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200">
      <h2 className="font-medium">Photo evidence</h2>
      <p>
        {ready
          ? "A godown photo is attached."
          : "Open the camera and capture a geo-tagged photo of the godown during verification. Location, date, and time are stamped on the image — you do not need a separate photo for each crate or zone."}
      </p>
      {actions.canUpload ? (
        <div className="grid min-w-0 gap-2">
          {!cameraOpen ? (
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={upload.isPending}
              onClick={() => setCameraOpen(true)}
            >
              Open camera
            </Button>
          ) : null}
          <VerificationGeoCamera
            open={cameraOpen}
            disabled={upload.isPending}
            onCapture={attachCapturedPhoto}
            onClose={() => setCameraOpen(false)}
          />
          {photo.status === "uploading" ? <p>Uploading photo</p> : null}
          {photo.message ? (
            <p role="alert" className="break-words text-destructive">
              {photo.message}
            </p>
          ) : null}
        </div>
      ) : null}
      <ul className="grid min-w-0 gap-2">
        {detail.evidence.map((item) => (
          <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 break-words">
              {item.verified_at ? "Verified" : "Not finalized"} · {item.uploaded_by_name ?? "Unknown"} ·{" "}
              {formatWhen(item.uploaded_at)}
            </span>
            {item.verified_at ? (
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() =>
                  verificationPhotoPreview(item.id)
                    .then(setPreview)
                    .catch((caught: unknown) =>
                      setPhoto(
                        photoUploadTransition(photo, {
                          type: "fail",
                          message: verificationErrorMessage(caught),
                        }),
                      ),
                    )
                }
              >
                Preview
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {preview ? (
        <img
          alt="Verification evidence"
          className="max-h-64 w-full max-w-full rounded-lg object-contain"
          src={preview}
        />
      ) : null}
    </section>
  )
}

function ManagerReturnPanel({
  detail,
  actions,
  onSaved,
  lineIds,
  setLineIds,
}: {
  detail: VerificationDetail
  actions: ReturnType<typeof verificationActions>
  onSaved: () => Promise<void>
  /** Ticked lines live in the page so the closure panel can react to them. */
  lineIds: string[]
  setLineIds: Dispatch<SetStateAction<string[]>>
}) {
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  // Set when the manager clicks Return without remarks, so the field can be flagged.
  const [remarksMissing, setRemarksMissing] = useState(false)
  const remarksRef = useRef<HTMLTextAreaElement>(null)

  /** Remarks are validated on click (not by disabling) so the button lights up as soon as a line is ticked. */
  function handleReturn() {
    if (note.trim().length === 0) {
      setRemarksMissing(true)
      setError("You should fill in the manager remarks before returning to the Store Keeper.")
      remarksRef.current?.focus()
      return
    }
    setError(null)
    run.mutate()
  }
  const run = useMutation({
    mutationFn: () => returnStockVerification(detail.verification.id, note, lineIds),
    onSuccess: async () => {
      notify.success("Verification returned for recount.")
      // Selection is consumed by the return; clear it so the panel starts fresh.
      setLineIds([])
      setNote("")
      setRemarksMissing(false)
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })
  if (!actions.canReturn) return null
  return (
    <section className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200">
      <h2 className="font-medium">Return for recount</h2>
      <p>Require a mandatory remark and select the lines the Store Keeper must recount.</p>
      <label className="grid min-w-0 gap-1">
        Manager remarks
        <textarea
          ref={remarksRef}
          aria-label="Manager return remarks"
          aria-invalid={remarksMissing}
          className={`min-h-24 w-full min-w-0 rounded-lg border px-2.5 py-2 ${
            remarksMissing ? "border-destructive" : "border-input"
          }`}
          value={note}
          onChange={(event) => {
            setNote(event.target.value)
            // Typing remarks clears the "missing remarks" warning.
            if (remarksMissing && event.target.value.trim()) {
              setRemarksMissing(false)
              setError(null)
            }
          }}
        />
      </label>
      <fieldset className="grid min-w-0 gap-2">
        <legend className="font-medium">Lines to recount</legend>
        {detail.lines.map((line) => (
          <label key={line.id} className="flex min-w-0 items-start gap-2">
            <input
              type="checkbox"
              className="mt-1 shrink-0"
              checked={lineIds.includes(line.id)}
              onChange={() =>
                setLineIds((current) =>
                  current.includes(line.id)
                    ? current.filter((id) => id !== line.id)
                    : [...current, line.id],
                )
              }
            />
            <span className="min-w-0 break-words">
              {line.zone_code}/{line.crate_code} · {line.sku}
            </span>
          </label>
        ))}
      </fieldset>
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        // Highlighted as soon as at least one line is ticked; remarks are checked on click.
        variant={lineIds.length > 0 ? "default" : "outline"}
        className="w-full sm:w-auto"
        disabled={run.isPending || lineIds.length === 0}
        onClick={handleReturn}
      >
        Return to Store Keeper
      </Button>
    </section>
  )
}

function ClosurePanel({
  detail,
  actions,
  onSaved,
  recountLineCount,
}: {
  detail: VerificationDetail
  actions: ReturnType<typeof verificationActions>
  onSaved: () => Promise<void>
  /** Lines currently ticked for recount; any value above zero blocks closing. */
  recountLineCount: number
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")
  const [result, setResult] = useState<ClosureResult>(
    suggestedClosureResult(detail.closure.shortages + detail.closure.overages),
  )
  const [error, setError] = useState<string | null>(null)
  const closed = detail.verification.status === "closed"
  // A failed close on a stale tab leaves this message in state after the reload shows closed.
  useEffect(() => {
    if (!closed) return
    setError(null)
    setOpen(false)
  }, [closed])
  const allowed = canCloseVerification({
    canVerify: actions.canClose,
    status: detail.verification.status,
    blockers: detail.closure.blockers,
    recountLineCount,
  })
  const close = useMutation({
    mutationFn: () => closeStockVerification(detail.verification.id, result, note.trim()),
    onSuccess: async () => {
      setOpen(false)
      notify.success("Verification closed. Inventory balances were not changed.")
      await onSaved()
    },
    onError: async (caught) => {
      setError(verificationErrorMessage(caught))
      // A stale tab can still show Close after the count is already closed.
      await onSaved()
    },
  })
  const inactiveScopes = detail.scopes.filter(
    (scope) => (!scope.crate_active || !scope.zone_active) && !scope.inactive_reviewed_at,
  )

  return (
    <section className="grid min-w-0 gap-3 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200">
      <h2 className="font-medium">Closure</h2>
      {actions.canClose && detail.verification.status === "counting" ? (
        <p className="text-muted-foreground">
          Store Keepers can close after the godown photo and counts are complete. A separate submit
          step is not required.
        </p>
      ) : null}
      {actions.canSubmit ? <SubmitButton id={detail.verification.id} onSaved={onSaved} /> : null}
      {actions.canReviewInactive
        ? inactiveScopes.map((scope) => (
            <InactiveScope key={scope.id} scopeId={scope.id} label={scope.crate_code} onSaved={onSaved} />
          ))
        : null}
      {detail.closure.blockers.length > 0 && detail.verification.status !== "closed" ? (
        <ul className="grid min-w-0 gap-1">
          {detail.closure.blockers.map((blocker) => (
            <li key={blocker}>{blocker}</li>
          ))}
        </ul>
      ) : null}
      {actions.canClose && recountLineCount > 0 ? (
        <p role="status" className="text-amber-800">
          {recountLineCount} line{recountLineCount === 1 ? " is" : "s are"} selected for recount. Return
          them to the Store Keeper, or untick them, before closing.
        </p>
      ) : null}
      {actions.canClose ? (
        <Button type="button" className="w-full sm:w-auto" disabled={!allowed} onClick={() => setOpen(true)}>
          Close verification
        </Button>
      ) : null}
      {error && !closed ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <AppModal
        open={open && !closed}
        onOpenChange={setOpen}
        title="Close verification"
        description={closeCopy}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Keep open
            </Button>
            <Button type="button" disabled={close.isPending} onClick={() => close.mutate()}>
              Close verification
            </Button>
          </>
        }
      >
        <div className="grid min-w-0 gap-3">
          <label className="grid min-w-0 gap-1 text-sm">
            Result
            <select
              aria-label="Closure result"
              className={selectClassName}
              value={result}
              onChange={(event) => setResult(event.target.value as ClosureResult)}
            >
              <option value="matched">Matched</option>
              <option value="variance_recorded">Variance recorded</option>
              <option value="correction_requested">Correction requested</option>
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            Closure note (optional)
            <textarea
              aria-label="Closure note"
              className="min-h-24 w-full min-w-0 rounded-lg border border-input px-2.5 py-2"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
      </AppModal>
    </section>
  )
}

function SubmitButton({ id, onSaved }: { id: string; onSaved: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  const submit = useMutation({
    mutationFn: () => submitStockVerification(id),
    onSuccess: async () => {
      notify.success("Verification submitted.")
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })
  return (
    <div className="grid min-w-0 gap-2">
      <Button
        type="button"
        className="w-full sm:w-auto"
        onClick={() => submit.mutate()}
        disabled={submit.isPending}
      >
        Submit counts
      </Button>
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function InactiveScope({
  scopeId,
  label,
  onSaved,
}: {
  scopeId: string
  label: string
  onSaved: () => Promise<void>
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const review = useMutation({
    mutationFn: () => reviewVerificationInactiveObject("scope", scopeId, reason),
    onSuccess: onSaved,
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })
  return (
    <div className="grid min-w-0 gap-2 break-words">
      <p>{label} is inactive and needs a manager review.</p>
      <Input aria-label={`Review ${label}`} value={reason} onChange={(event) => setReason(event.target.value)} />
      <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => review.mutate()}>
        Review inactive crate
      </Button>
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

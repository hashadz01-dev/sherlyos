import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { StatusBadge, type StatusTone } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { emptyDraft, type QuantityDraft } from "@/features/stock-verification/components/quantity-draft"
import { QuantityEntry } from "@/features/stock-verification/components/QuantityEntry"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { formatIst } from "@/lib/datetime/ist"
import { notify } from "@/lib/utilities/notify"
import {
  reportStockDiscrepancy,
  requestVerificationRecount,
  reviewVerificationDiscrepancy,
  reviewVerificationInactiveObject,
  saveVerificationCount,
  saveVerificationRecount,
  setVerificationVarianceReason,
  type VerificationLine,
} from "@/lib/verification/api"
import {
  caseText,
  lineStep,
  lineVariance,
  movementsPending,
  physicalCases,
  varianceLabel,
} from "@/lib/verification/count-board"
import {
  recountRequired,
  varianceReasonCodes,
  varianceReasonLabels,
  verificationErrorMessage,
  type VarianceReasonCode,
  type verificationActions,
  type VerificationStatus,
} from "@/lib/verification/rules"

export type VerificationActions = ReturnType<typeof verificationActions>

/** Full-width on phones so long option labels cannot stretch the card past the viewport. */
export const selectClassName =
  "h-11 w-full min-w-0 max-w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"

function resultBadge(
  line: VerificationLine,
  status: VerificationStatus,
): { tone: StatusTone; text: string } {
  const step = lineStep(line, status)
  if (step === "count") return { tone: "info", text: "To count" }
  if (step === "recount") return { tone: "warning", text: "Recount" }
  const variance = lineVariance(line) ?? 0
  if (variance === 0) return { tone: "success", text: "Matched" }
  return { tone: step === "done" ? "danger" : "warning", text: varianceLabel(variance) }
}

/** One product in the open crate: what the system has, what was counted, and the next step. */
export function CountLine({
  line,
  status,
  actions,
  draft,
  onDraft,
  autoFocus,
  onSaved,
}: {
  line: VerificationLine
  status: VerificationStatus
  actions: VerificationActions
  draft: QuantityDraft
  onDraft: (draft: QuantityDraft) => void
  autoFocus: boolean
  onSaved: () => Promise<void>
}) {
  const [reviewNote, setReviewNote] = useState(line.discrepancy_reason ?? "")
  const [reasonCode, setReasonCode] = useState<VarianceReasonCode | "">(
    (line.variance_reason_code as VarianceReasonCode | null) ?? "",
  )
  const [reasonNote, setReasonNote] = useState(line.variance_reason_note ?? "")
  const [inactiveReason, setInactiveReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  // Typed notes must not be wiped by a PWA skipWaiting reload. Counts are guarded by the page.
  useUnsavedWorkGuard(
    `verification-line-${line.id}`,
    inactiveReason.trim() !== "" ||
      reviewNote !== (line.discrepancy_reason ?? "") ||
      reasonNote !== (line.variance_reason_note ?? "") ||
      reasonCode !== (line.variance_reason_code ?? ""),
  )

  const step = lineStep(line, status)
  const variance = lineVariance(line)
  const badge = resultBadge(line, status)
  const inactive = !line.product_active || !line.crate_active || !line.zone_active
  const canRecount =
    actions.canSaveRecount &&
    line.counted_cases !== null &&
    (line.recount_requested ||
      (line.recount_cases === null && line.counted_cases !== line.expected_cases))
  const canReason =
    actions.canSetVarianceReason &&
    !canRecount &&
    line.counted_cases !== null &&
    physicalCases(line) !== line.expected_cases
  const reasonSaved =
    reasonCode === (line.variance_reason_code ?? "") &&
    reasonNote === (line.variance_reason_note ?? "")

  const run = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => {
      setError(null)
      await action()
    },
    onSuccess: async () => {
      notify.success("Saved.")
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })

  function saveQuantity(save: () => Promise<unknown>) {
    run.mutate(async () => {
      await save()
      onDraft(emptyDraft)
    })
  }

  return (
    <article
      aria-label={line.product_name}
      className="grid min-w-0 gap-3 border-t border-slate-200 pt-4 break-words first:border-t-0 first:pt-0"
    >
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base leading-snug font-semibold">{line.product_name}</h3>
          <p className="text-xs text-muted-foreground">{line.sku}</p>
        </div>
        <span className="shrink-0">
          <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
        </span>
      </header>

      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        <Figure label="System" value={caseText(line.expected_cases)} />
        {line.counted_cases !== null ? (
          <Figure label="Counted" value={caseText(line.counted_cases)} />
        ) : null}
        {line.recount_cases !== null ? (
          <Figure label="Recounted" value={caseText(line.recount_cases)} />
        ) : null}
      </dl>

      {line.movement_ids.length > 0 ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-950 ring-1 ring-amber-200">
          Stock moved after this count started.{" "}
          {line.reconciled_expected_cases === null
            ? "See details below."
            : `The system now expects ${caseText(line.reconciled_expected_cases)}.`}
        </p>
      ) : null}

      {actions.canSaveCount && line.counted_cases === null ? (
        <QuantityEntry
          productId={line.product_id}
          name={line.sku}
          draft={draft}
          onDraft={onDraft}
          systemCases={line.expected_cases}
          saveLabel="Save count"
          pending={run.isPending}
          autoFocus={autoFocus}
          onSave={(cases) =>
            saveQuantity(() => saveVerificationCount(line.id, cases, line.line_version))
          }
        />
      ) : null}

      {canRecount ? (
        <div className="grid min-w-0 gap-2">
          <p>Count this product once more and enter the new figure.</p>
          <QuantityEntry
            productId={line.product_id}
            name={`recount ${line.sku}`}
            draft={draft}
            onDraft={onDraft}
            systemCases={line.expected_cases}
            saveLabel="Save recount"
            pending={run.isPending}
            autoFocus={autoFocus}
            onSave={(cases) =>
              saveQuantity(() => saveVerificationRecount(line.id, cases, line.line_version))
            }
          />
        </div>
      ) : null}

      {canReason ? (
        <form
          className="grid min-w-0 gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            run.mutate(() =>
              setVerificationVarianceReason(line.id, reasonCode, reasonNote.trim() || null),
            )
          }}
        >
          <label className="grid min-w-0 gap-1 font-medium">
            Why is it different?
            <select
              aria-label={`Variance reason ${line.sku}`}
              className={`${selectClassName} font-normal`}
              value={reasonCode}
              onChange={(event) => {
                const next = event.target.value as VarianceReasonCode | ""
                setReasonCode(next)
                if (next !== "other") setReasonNote("")
              }}
            >
              <option value="">Select a reason</option>
              {varianceReasonCodes.map((code) => (
                <option key={code} value={code}>
                  {varianceReasonLabels[code]}
                </option>
              ))}
            </select>
          </label>
          {reasonCode === "other" ? (
            <label className="grid min-w-0 gap-1 font-medium">
              Describe the reason
              <Input
                aria-label={`Variance remarks ${line.sku}`}
                className="h-11"
                value={reasonNote}
                onChange={(event) => setReasonNote(event.target.value)}
              />
            </label>
          ) : null}
          {reasonSaved ? null : (
            <Button
              type="submit"
              className="h-11"
              disabled={
                !reasonCode || (reasonCode === "other" && !reasonNote.trim()) || run.isPending
              }
            >
              Save reason
            </Button>
          )}
        </form>
      ) : line.variance_reason_code ? (
        <p>
          Reason:{" "}
          {varianceReasonLabels[line.variance_reason_code as VarianceReasonCode] ??
            line.variance_reason_code}
          {line.variance_reason_note ? `, ${line.variance_reason_note}` : ""}
        </p>
      ) : null}

      <ReviewActions
        line={line}
        actions={actions}
        variance={variance}
        note={reviewNote}
        onNote={setReviewNote}
        pending={run.isPending}
        onRun={(action) => run.mutate(action)}
      />

      {inactive ? (
        <p className="text-amber-800">
          This crate, zone or product was switched off after the count started.
        </p>
      ) : null}
      {actions.canReviewInactive && inactive && !line.inactive_reviewed_at ? (
        <div className="grid min-w-0 gap-2">
          <label className="grid min-w-0 gap-1 font-medium">
            Review note
            <Input
              aria-label={`Inactive review ${line.sku}`}
              className="h-11"
              value={inactiveReason}
              onChange={(event) => setInactiveReason(event.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={run.isPending}
            onClick={() =>
              run.mutate(() => reviewVerificationInactiveObject("line", line.id, inactiveReason))
            }
          >
            Review switched-off item
          </Button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}

      {step === "count" && line.movement_ids.length === 0 ? null : <LineDetails line={line} />}
    </article>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  )
}

/** Reviewer steps. They appear only after the count was sent for review. */
function ReviewActions({
  line,
  actions,
  variance,
  note,
  onNote,
  pending,
  onRun,
}: {
  line: VerificationLine
  actions: VerificationActions
  variance: number | null
  note: string
  onNote: (note: string) => void
  pending: boolean
  onRun: (action: () => Promise<unknown>) => void
}) {
  if (line.counted_cases === null || variance === null) return null
  const canReport = actions.canReport && (variance !== 0 || line.movement_ids.length > 0)
  const canRequestRecount = actions.canRequestRecount && variance !== 0 && !line.recount_requested
  const canReview =
    actions.canReview &&
    !line.recount_requested &&
    !recountRequired(variance, line.recount_cases) &&
    (variance !== 0 || movementsPending(line))
  if (!canReport && !canRequestRecount && !canReview) return null
  return (
    <div className="grid min-w-0 gap-2">
      {canReport || canReview ? (
        <label className="grid min-w-0 gap-1 font-medium">
          Review note
          <Input
            aria-label={`Reason ${line.sku}`}
            className="h-11"
            value={note}
            onChange={(event) => onNote(event.target.value)}
          />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canReview ? (
          <Button
            type="button"
            className="h-11"
            disabled={pending}
            onClick={() =>
              onRun(() => reviewVerificationDiscrepancy(line.id, note, line.movement_ids))
            }
          >
            {line.reviewed_at ? "Review again" : "Accept difference"}
          </Button>
        ) : null}
        {canRequestRecount ? (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={pending}
            onClick={() => onRun(() => requestVerificationRecount(line.id))}
          >
            Ask for a recount
          </Button>
        ) : null}
        {canReport ? (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={pending}
            onClick={() => onRun(() => reportStockDiscrepancy(line.id, note))}
          >
            Report difference
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Who counted, when, and any stock that moved. Kept for checking, out of the way for counting. */
function LineDetails({ line }: { line: VerificationLine }) {
  return (
    <details className="text-muted-foreground">
      <summary className="w-fit cursor-pointer rounded font-medium focus-visible:outline-2 focus-visible:outline-brand">
        Details
      </summary>
      <ul className="mt-2 grid gap-1">
        {line.first_counted_at ? (
          <li>
            Counted by {line.first_counted_by_name ?? "Unknown"}, {formatIst(line.first_counted_at)}
          </li>
        ) : null}
        {line.recounted_at ? (
          <li>
            Recounted by {line.recounted_by_name ?? "Unknown"}, {formatIst(line.recounted_at)}
          </li>
        ) : null}
        {line.movements.map((movement) => (
          <li key={movement.ledger_id}>
            {movement.transaction_type} {movement.reference_number}:{" "}
            {caseText(movement.quantity)}
          </li>
        ))}
        {line.movements.length === 0 ? <li>No stock moved since the count started.</li> : null}
        {line.reviewed_at ? (
          <li>
            Reviewed by {line.reviewed_by_name ?? "Unknown"}
            {line.discrepancy_reason ? `: ${line.discrepancy_reason}` : ""}
          </li>
        ) : null}
        {line.inactive_reviewed_at ? (
          <li>
            Switched-off item reviewed by {line.inactive_reviewed_by_name ?? "Unknown"}:{" "}
            {line.inactive_review_reason}
          </li>
        ) : null}
      </ul>
    </details>
  )
}

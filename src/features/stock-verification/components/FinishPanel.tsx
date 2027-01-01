import { useRef, useState, type ReactNode } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Camera, Check, Circle, Eye } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { type VerificationActions } from "@/features/stock-verification/components/CountLine"
import { VerificationGeoCamera } from "@/features/stock-verification/VerificationGeoCamera"
import { formatIst } from "@/lib/datetime/ist"
import { notify } from "@/lib/utilities/notify"
import {
  closeStockVerification,
  returnStockVerification,
  reviewVerificationInactiveObject,
  submitStockVerification,
  uploadVerificationPhoto,
  verificationPhotoPreview,
  type VerificationDetail,
} from "@/lib/verification/api"
import {
  caseText,
  closureFindings,
  lineVariance,
  otherBlockers,
  varianceLabel,
  type ClosureFinding,
  type CountBoard,
  type CrateState,
} from "@/lib/verification/count-board"
import {
  canCloseVerification,
  evidenceSatisfiesClosure,
  photoUploadTransition,
  suggestedClosureResult,
  verificationErrorMessage,
  type PhotoUploadState,
} from "@/lib/verification/rules"
import { formatGodownLabel } from "@/lib/warehouse/labels"

const todoText: Record<keyof CountBoard["todo"], [string, string]> = {
  count: ["product still to count", "products still to count"],
  recount: ["product to recount", "products to recount"],
  reason: ["difference without a reason", "differences without a reason"],
  review: ["difference to review", "differences to review"],
}

type PanelProps = {
  detail: VerificationDetail
  actions: VerificationActions
  onSaved: () => Promise<void>
}

/** What is left before the count can be closed, the photo, and the closing button. */
export function FinishPanel({
  detail,
  actions,
  board,
  onSaved,
  onShow,
}: PanelProps & {
  board: CountBoard
  /** Opens the next crate that is waiting for this step. */
  onShow: (state: CrateState) => void
}) {
  // Lines ticked for recount keep Close disabled until they are returned or unticked.
  const [recountLineIds, setRecountLineIds] = useState<string[]>([])
  const closed = detail.verification.status === "closed"
  const photoReady = evidenceSatisfiesClosure(
    detail.evidence.map((item) => ({ verifiedAt: item.verified_at })),
  )
  const findings = closureFindings(detail.lines)
  const waiting = (Object.keys(todoText) as (keyof CountBoard["todo"])[]).filter(
    (step) => board.todo[step] > 0,
  )
  return (
    <div className="grid min-w-0 gap-4">
      <section
        aria-label="Finish the count"
        className="grid min-w-0 gap-4 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200"
      >
        <h2 className="text-lg font-semibold">{closed ? "Photo" : "Finish the count"}</h2>
        {findings.length > 0 ? <ClosureFindings findings={findings} closed={closed} /> : null}
        {closed ? null : (
          <ul className="grid gap-2">
            {waiting.length === 0 ? <Row done>All crates with stock are counted</Row> : null}
            {waiting.map((step) => (
              <Row key={step}>
                {board.todo[step]} {todoText[step][board.todo[step] === 1 ? 0 : 1]}
                <button
                  type="button"
                  className="ml-2 min-h-8 cursor-pointer rounded font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand"
                  onClick={() => onShow(step)}
                >
                  Show
                </button>
              </Row>
            ))}
            <Row done={photoReady}>
              {photoReady ? "Godown photo attached" : "One photo of the godown"}
            </Row>
            {otherBlockers(
              // The review row above already says this.
              detail.closure.blockers.filter(
                (blocker) => board.todo.review === 0 || blocker !== "movement must be reconciled",
              ),
            ).map((text) => (
              <Row key={text}>{text}</Row>
            ))}
          </ul>
        )}
        <Evidence
          detail={detail}
          actions={actions}
          onSaved={onSaved}
          ready={photoReady}
          next={waiting.length === 0 && !photoReady}
        />
        <Closure
          detail={detail}
          actions={actions}
          board={board}
          onSaved={onSaved}
          photoReady={photoReady}
          recountLineCount={recountLineIds.length}
        />
      </section>
      <ReturnPanel
        detail={detail}
        actions={actions}
        onSaved={onSaved}
        lineIds={recountLineIds}
        setLineIds={setRecountLineIds}
      />
    </div>
  )
}

function Row({ done = false, children }: { done?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      {done ? (
        <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-700" />
      ) : (
        <Circle aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
      )}
      <span className="min-w-0">{children}</span>
    </li>
  )
}

/** Signed preview for one godown photo. The URL lasts a minute, so refresh before it expires. */
function useGodownPhoto(evidenceId: string, active: boolean) {
  const [expired, setExpired] = useState(false)
  const signed = useQuery({
    queryKey: ["verification-photo", evidenceId],
    queryFn: () => verificationPhotoPreview(evidenceId),
    enabled: active,
    staleTime: 45_000,
    retry: 1,
  })
  return {
    imageSrc: !expired ? signed.data : undefined,
    isLoading: active && signed.isLoading,
    expired,
    errorMessage: signed.error instanceof Error ? signed.error.message : null,
    refresh: () => {
      setExpired(false)
      void signed.refetch()
    },
    markExpired: () => setExpired(true),
  }
}

function GodownPhotoThumb({ evidenceId }: { evidenceId: string }) {
  const { imageSrc, isLoading, markExpired } = useGodownPhoto(evidenceId, true)
  if (isLoading) {
    return (
      <div
        className="h-14 w-11 shrink-0 rounded-md bg-muted"
        aria-busy="true"
        aria-label="Loading godown photo"
      />
    )
  }
  if (!imageSrc) {
    return (
      <div
        className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-[10px] text-muted-foreground"
        aria-label="Godown photo unavailable"
      >
        —
      </div>
    )
  }
  return (
    <img
      src={imageSrc}
      alt="Godown photo"
      className="h-14 w-11 shrink-0 rounded-md object-cover ring-1 ring-border"
      onError={markExpired}
    />
  )
}

function GodownPhotoModalImage({ evidenceId }: { evidenceId: string }) {
  const { imageSrc, isLoading, expired, errorMessage, refresh, markExpired } = useGodownPhoto(
    evidenceId,
    true,
  )
  if (isLoading) {
    return (
      <div
        className="min-h-64 w-full rounded-lg bg-muted"
        aria-busy="true"
        aria-label="Loading godown photo"
      />
    )
  }
  if (!imageSrc) {
    return (
      <div className="grid gap-2">
        <p role="alert" className="text-sm text-destructive">
          {expired ? "The photo preview expired." : (errorMessage ?? "Photo preview is unavailable.")}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={refresh}>
          Refresh preview
        </Button>
      </div>
    )
  }
  return (
    <img
      src={imageSrc}
      alt="Godown photo"
      className="max-h-[min(72vh,40rem)] w-full rounded-lg bg-slate-950 object-contain"
      onError={markExpired}
    />
  )
}

function Evidence({
  detail,
  actions,
  onSaved,
  ready,
  next,
}: PanelProps & {
  ready: boolean
  /** The photo is the next thing to do, so its button stands out. */
  next: boolean
}) {
  const [cameraOpen, setCameraOpen] = useState(false)
  const [photo, setPhoto] = useState<PhotoUploadState>({ status: "idle", message: null })
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const viewable = detail.evidence.filter((item) => item.verified_at)
  const viewing = viewerIndex !== null ? (viewable[viewerIndex] ?? null) : null
  // Camera-only proof: stamped JPEG includes GPS + date/time; no gallery upload.
  const upload = useMutation({
    mutationFn: ({ file, stampNote }: { file: File; stampNote: string }) =>
      uploadVerificationPhoto(detail.verification.id, file, stampNote),
    onSuccess: async () => {
      setPhoto({ status: "attached", message: null })
      notify.success("Photo attached.")
      await onSaved()
    },
    onError: (caught) => setPhoto({ status: "error", message: verificationErrorMessage(caught) }),
  })

  function attachCapturedPhoto(file: File, stampNote = "") {
    if (file.type !== "image/jpeg" || file.size > 10_485_760) {
      setPhoto({ status: "error", message: "Captured photo must be a JPEG up to 10 MB." })
      return
    }
    // Start from idle so a retry after a failed upload shows as uploading again.
    setPhoto(photoUploadTransition({ status: "idle", message: null }, { type: "start" }))
    upload.mutate({ file, stampNote })
  }

  if (!actions.canUpload && detail.evidence.length === 0) return null
  return (
    <div className="grid min-w-0 gap-3">
      {actions.canUpload && !cameraOpen ? (
        <Button
          type="button"
          variant={next ? "default" : "outline"}
          className="h-11 w-full sm:w-fit"
          disabled={upload.isPending}
          onClick={() => setCameraOpen(true)}
        >
          <Camera aria-hidden="true" />
          {upload.isPending ? "Uploading photo" : ready ? "Take another photo" : "Take photo"}
        </Button>
      ) : null}
      {actions.canUpload ? (
        <VerificationGeoCamera
          open={cameraOpen}
          disabled={upload.isPending}
          onCapture={attachCapturedPhoto}
          onClose={() => setCameraOpen(false)}
        />
      ) : null}
      {photo.status === "error" ? (
        <p role="alert" className="text-destructive">
          {photo.message}
        </p>
      ) : null}
      {detail.evidence.length > 0 ? (
        <ul className="divide-y divide-border overflow-hidden rounded-xl ring-1 ring-border">
          {detail.evidence.map((item) => {
            const viewIndex = viewable.findIndex((row) => row.id === item.id)
            return (
              <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-3 px-3 py-2.5">
                {item.verified_at ? <GodownPhotoThumb evidenceId={item.id} /> : null}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {item.verified_at ? "Godown photo" : "Unfinished photo"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {item.uploaded_by_name ?? "Unknown"}, {formatIst(item.uploaded_at)}
                  </p>
                </div>
                {item.verified_at ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 gap-1.5 rounded-full"
                    aria-label="View godown photo"
                    onClick={() => setViewerIndex(viewIndex)}
                  >
                    <Eye className="size-3.5" aria-hidden />
                    View
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      <AppModal
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewerIndex(null)
        }}
        title="Godown photo"
        description={
          viewing
            ? `${viewing.uploaded_by_name ?? "Unknown"}, ${formatIst(viewing.uploaded_at)}`
            : "Proof of the godown count"
        }
        contentClassName="max-h-[92vh] overflow-y-auto sm:max-w-3xl"
        footer={
          viewing && viewable.length > 1 ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Photo {(viewerIndex ?? 0) + 1} of {viewable.length}
              </p>
              <span className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={(viewerIndex ?? 0) <= 0}
                  onClick={() =>
                    setViewerIndex((current) =>
                      current !== null && current > 0 ? current - 1 : current,
                    )
                  }
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={(viewerIndex ?? 0) >= viewable.length - 1}
                  onClick={() =>
                    setViewerIndex((current) =>
                      current !== null && current < viewable.length - 1 ? current + 1 : current,
                    )
                  }
                >
                  Next
                </Button>
              </span>
            </div>
          ) : null
        }
      >
        {viewing ? (
          <div className="grid min-w-0 gap-3">
            <GodownPhotoModalImage evidenceId={viewing.id} />
            {viewing.note ? (
              <p className="whitespace-pre-line text-sm leading-6">{viewing.note}</p>
            ) : null}
          </div>
        ) : null}
      </AppModal>
    </div>
  )
}

function ClosureFindings({
  findings,
  closed,
}: {
  findings: ClosureFinding[]
  closed: boolean
}) {
  const differences = findings.filter((item) => !item.found)
  const found = findings.filter((item) => item.found)
  return (
    <div className="grid min-w-0 gap-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
      <p className="font-medium">
        {closed
          ? "Recorded on this closed count"
          : "This count will record these differences"}
      </p>
      {differences.length > 0 ? (
        <ul className="grid gap-1">
          {differences.map((item) => (
            <li key={item.lineId}>
              {item.crateCode}, {item.productName}: system {caseText(item.expectedCases)}, counted{" "}
              {caseText(item.countedCases)}, {varianceLabel(item.variance)}
            </li>
          ))}
        </ul>
      ) : null}
      {found.length > 0 ? (
        <div className="grid gap-1">
          <p className="font-medium">Product found</p>
          <ul className="grid gap-1">
            {found.map((item) => (
              <li key={item.lineId}>
                {item.crateCode}, {item.productName} ({item.sku}): {caseText(item.countedCases)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function Closure({
  detail,
  actions,
  board,
  onSaved,
  photoReady,
  recountLineCount,
}: PanelProps & { board: CountBoard; photoReady: boolean; recountLineCount: number }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { status } = detail.verification
  // The counts already decide the result. A remaining case difference is a variance.
  const varianceLines = detail.lines.filter((line) => (lineVariance(line) ?? 0) !== 0).length
  const result = suggestedClosureResult(varianceLines)
  const godown = formatGodownLabel({ name: detail.verification.godown_name })
  const findings = closureFindings(detail.lines)
  const counting = status === "counting" || status === "recount"
  const countsDone = board.todo.count + board.todo.recount + board.todo.reason === 0
  /*
   * Differences are reviewed after the count is sent in. The server allows that step
   * for reviewers too, and without it a real difference could never be closed.
   */
  const needsReview = detail.closure.blockers.includes("movement must be reconciled")
  const showSubmit = actions.canSubmit || (actions.canClose && counting && needsReview)
  const allowed =
    countsDone &&
    canCloseVerification({
      canVerify: actions.canClose,
      status,
      blockers: detail.closure.blockers,
      recountLineCount,
    })

  const submit = useMutation({
    mutationFn: () => submitStockVerification(detail.verification.id),
    onSuccess: async () => {
      setError(null)
      notify.success("Count sent for review.")
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })
  const close = useMutation({
    mutationFn: () => closeStockVerification(detail.verification.id, result, ""),
    onSuccess: async () => {
      setOpen(false)
      notify.success(`${godown} stock verification closed.`)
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
  if (status === "closed") return null

  return (
    <div className="grid min-w-0 gap-3">
      {actions.canReviewInactive
        ? inactiveScopes.map((scope) => (
            <InactiveScope
              key={scope.id}
              scopeId={scope.id}
              label={scope.crate_code}
              onSaved={onSaved}
            />
          ))
        : null}
      {actions.canClose && recountLineCount > 0 ? (
        <p role="status" className="text-amber-800">
          {recountLineCount} {recountLineCount === 1 ? "product is" : "products are"} ticked for a
          recount below. Return or untick {recountLineCount === 1 ? "it" : "them"} before closing.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {showSubmit ? (
          <Button
            type="button"
            className="h-11 w-full sm:w-auto"
            disabled={submit.isPending || !countsDone || !photoReady}
            onClick={() => submit.mutate()}
          >
            {submit.isPending ? "Sending" : "Send for review"}
          </Button>
        ) : null}
        {actions.canClose && !showSubmit ? (
          <Button
            type="button"
            className="h-11 w-full sm:w-auto"
            disabled={!allowed}
            onClick={() => setOpen(true)}
          >
            Close count
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <AppModal
        open={open}
        onOpenChange={setOpen}
        title={`Close ${godown} stock verification?`}
        description={
          findings.length > 0
            ? "Are you sure you want to close this stock verification? The difference in cases and any product found will be saved on this count."
            : "Are you sure you want to close this stock verification? The counted cases match, and this count will be saved."
        }
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              No
            </Button>
            <Button type="button" disabled={close.isPending} onClick={() => close.mutate()}>
              {close.isPending ? "Closing" : "Yes"}
            </Button>
          </>
        }
      >
        {findings.length > 0 ? <ClosureFindings findings={findings} closed={false} /> : null}
      </AppModal>
    </div>
  )
}

function ReturnPanel({
  detail,
  actions,
  onSaved,
  lineIds,
  setLineIds,
}: PanelProps & { lineIds: string[]; setLineIds: (ids: string[]) => void }) {
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  // Set when Return is pressed without remarks, so the field can be flagged.
  const [remarksMissing, setRemarksMissing] = useState(false)
  const remarksRef = useRef<HTMLTextAreaElement>(null)
  const run = useMutation({
    mutationFn: () => returnStockVerification(detail.verification.id, note, lineIds),
    onSuccess: async () => {
      notify.success("Count returned for recount.")
      // Selection is consumed by the return; clear it so the panel starts fresh.
      setLineIds([])
      setNote("")
      setRemarksMissing(false)
      await onSaved()
    },
    onError: (caught) => setError(verificationErrorMessage(caught)),
  })
  if (!actions.canReturn) return null

  // Differences come first: they are the lines a reviewer sends back.
  const differs = (id: string) => {
    const line = detail.lines.find((row) => row.id === id)
    return line && lineVariance(line) !== 0 ? 0 : 1
  }
  const lines = [...detail.lines].sort((left, right) => differs(left.id) - differs(right.id))

  return (
    <details className="min-w-0 rounded-2xl bg-white p-4 text-sm break-words ring-1 ring-slate-200">
      <summary className="w-fit cursor-pointer rounded text-base font-semibold focus-visible:outline-2 focus-visible:outline-brand">
        Return for a recount
      </summary>
      <div className="mt-3 grid min-w-0 gap-3">
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-1 font-medium">Products to recount</legend>
          {lines.map((line) => (
            <label key={line.id} className="flex min-w-0 items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0"
                checked={lineIds.includes(line.id)}
                onChange={() =>
                  setLineIds(
                    lineIds.includes(line.id)
                      ? lineIds.filter((id) => id !== line.id)
                      : [...lineIds, line.id],
                  )
                }
              />
              <span className="min-w-0">
                {line.crate_code}, {line.product_name}
              </span>
            </label>
          ))}
        </fieldset>
        <label className="grid min-w-0 gap-1 font-medium">
          Remarks for the Store Keeper
          <textarea
            ref={remarksRef}
            aria-label="Manager return remarks"
            aria-invalid={remarksMissing}
            className={`min-h-24 w-full min-w-0 rounded-lg border px-2.5 py-2 font-normal ${
              remarksMissing ? "border-destructive" : "border-input"
            }`}
            value={note}
            onChange={(event) => {
              setNote(event.target.value)
              if (remarksMissing && event.target.value.trim()) {
                setRemarksMissing(false)
                setError(null)
              }
            }}
          />
        </label>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button
          type="button"
          className="h-11 w-full sm:w-fit"
          disabled={run.isPending || lineIds.length === 0}
          onClick={() => {
            if (!note.trim()) {
              setRemarksMissing(true)
              setError("Write a remark for the Store Keeper first.")
              remarksRef.current?.focus()
              return
            }
            setError(null)
            run.mutate()
          }}
        >
          Return to Store Keeper
        </Button>
      </div>
    </details>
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
    <div className="grid min-w-0 gap-2">
      <p>{label} was switched off and needs a review.</p>
      <Input
        aria-label={`Review ${label}`}
        className="h-11"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full sm:w-fit"
        disabled={review.isPending}
        onClick={() => review.mutate()}
      >
        Review crate {label}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

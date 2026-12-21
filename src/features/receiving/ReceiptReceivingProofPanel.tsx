import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Eye } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { PhotoAttachFields } from "@/components/shared/PhotoAttachFields"
import { Button } from "@/components/ui/button"
import { ReceivingProofCamera } from "@/features/receiving/ReceivingProofCamera"
import {
  discardReceiptReceivingProof,
  receiptReceivingProofPreview,
  uploadReceiptReceivingProof,
  type StockReceipt,
} from "@/lib/receiving/api"
import {
  canEditReceiptReceivingProofs,
  isSupportedReceiptReceivingProofMime,
  receiptReceivingProofMaxBytes,
  receiptReceivingProofMaxCount,
  receivingErrorMessage,
} from "@/lib/receiving/rules"

type SessionProof = {
  id: string
  url: string
  name: string
  note?: string | null
}

type VisibleProof = {
  id: string
  label: string
  caption?: string | null
  proofId?: string
  src?: string
}

/** Loads a signed or session URL for thumbnail / modal display. */
function useProofImageSrc(proofId?: string, src?: string, active = true) {
  const [expired, setExpired] = useState(false)
  const signed = useQuery({
    queryKey: ["receipt-receiving-proof", proofId],
    queryFn: () => receiptReceivingProofPreview(proofId!),
    enabled: active && !src && Boolean(proofId),
    staleTime: 45_000,
    retry: 1,
  })
  return {
    imageSrc: src ?? (!expired ? signed.data : undefined),
    isLoading: active && !src && signed.isLoading,
    expired,
    errorMessage: signed.error?.message,
    refresh: () => {
      setExpired(false)
      void signed.refetch()
    },
    markExpired: () => {
      if (!src) setExpired(true)
    },
  }
}

function ProofThumbnail({
  proofId,
  src,
  label,
}: {
  proofId?: string
  src?: string
  label: string
}) {
  const { imageSrc, isLoading, markExpired } = useProofImageSrc(proofId, src)

  if (isLoading) {
    return (
      <div
        className="h-14 w-11 shrink-0 rounded-md bg-muted"
        aria-busy="true"
        aria-label={`Loading ${label}`}
      />
    )
  }

  if (!imageSrc) {
    return (
      <div
        className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-[10px] text-muted-foreground"
        aria-label={`${label} unavailable`}
      >
        —
      </div>
    )
  }

  return (
    <img
      src={imageSrc}
      alt=""
      className="h-14 w-11 shrink-0 rounded-md object-cover ring-1 ring-border"
      onError={markExpired}
    />
  )
}

function ProofModalImage({
  proofId,
  src,
  label,
}: {
  proofId?: string
  src?: string
  label: string
}) {
  const { imageSrc, isLoading, expired, errorMessage, refresh, markExpired } =
    useProofImageSrc(proofId, src)

  if (isLoading) {
    return (
      <div
        className="min-h-64 w-full rounded-lg bg-muted"
        aria-busy="true"
        aria-label="Loading receiving proof"
      />
    )
  }

  if (!imageSrc) {
    return (
      <div className="grid gap-2">
        <p role="alert" className="text-sm text-destructive">
          {expired
            ? "Signed preview expired."
            : (errorMessage ?? "Preview is not available.")}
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
      alt={label}
      className="max-h-[70vh] w-full rounded-lg object-contain bg-slate-950"
      onError={markExpired}
    />
  )
}

/**
 * Required photo proof that stock was physically received.
 * Compact thumbnail + View opens a modal; camera and file share one upload path.
 */
export function ReceiptReceivingProofPanel({
  receipt,
  canEdit,
  onChanged,
}: {
  receipt: StockReceipt
  canEdit: boolean
  onChanged: () => Promise<void> | void
}) {
  const proofs = receipt.receiving_proofs ?? []
  const editable = canEdit && canEditReceiptReceivingProofs(receipt.status)
  const [pending, setPending] = useState<"uploading" | "finalizing" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sessionProofs, setSessionProofs] = useState<SessionProof[]>([])
  const sessionRef = useRef<SessionProof[]>([])
  const [removingId, setRemovingId] = useState<string | null>(null)
  // Index into `visible` while the proof viewer modal is open.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const finalized = proofs.filter((row) => row.finalized)
  const unfinalized = proofs.filter((row) => !row.finalized)
  const busy = !editable || pending !== null || removingId !== null
  const atLimit = proofs.length >= receiptReceivingProofMaxCount
  const hasRequiredProof = finalized.length > 0

  useEffect(() => {
    sessionRef.current = sessionProofs
  }, [sessionProofs])

  useEffect(() => {
    return () => {
      for (const photo of sessionRef.current) {
        URL.revokeObjectURL(photo.url)
      }
    }
  }, [])

  async function onFile(file: File | undefined) {
    if (!file || !editable) return
    setError(null)
    if (!isSupportedReceiptReceivingProofMime(file.type)) {
      setError("Use a JPEG, PNG, or WebP image.")
      return
    }
    if (file.size > receiptReceivingProofMaxBytes) {
      setError("Image must be 10 MB or smaller.")
      return
    }
    if (atLimit) {
      setError("At most five receiving proof images are allowed.")
      return
    }
    try {
      setPending("uploading")
      // Receiving proof has no operator note; upload with an empty note.
      const proofId = await uploadReceiptReceivingProof(
        receipt.id,
        file,
        "",
        (status) => setPending(status),
      )
      const localUrl = URL.createObjectURL(file)
      setSessionProofs((current) => [
        ...current,
        {
          id: proofId,
          url: localUrl,
          name: file.name,
          note: null,
        },
      ])
      await onChanged()
    } catch (caught) {
      setError(receivingErrorMessage(caught))
    } finally {
      setPending(null)
    }
  }

  async function removeProof(proof: { id: string }) {
    setError(null)
    setRemovingId(proof.id)
    try {
      await discardReceiptReceivingProof(proof.id)
      setSessionProofs((current) => {
        const next = current.filter((row) => row.id !== proof.id)
        const removed = current.find((row) => row.id === proof.id)
        if (removed) URL.revokeObjectURL(removed.url)
        return next
      })
      setViewerIndex(null)
      await onChanged()
    } catch (caught) {
      setError(receivingErrorMessage(caught))
    } finally {
      setRemovingId(null)
    }
  }

  const visible: VisibleProof[] =
    finalized.length > 0
      ? finalized.map((row, index) => ({
          id: row.id,
          proofId: row.id,
          label:
            index === 0
              ? "Receiving proof"
              : `Receiving proof ${index + 1}`,
          caption: row.note ?? null,
        }))
      : sessionProofs.map((row, index) => ({
          id: row.id,
          proofId: row.id,
          src: row.url,
          label: `Receiving proof ${index + 1}`,
          caption: row.note || row.name,
        }))

  const viewing =
    viewerIndex !== null && viewerIndex >= 0 && viewerIndex < visible.length
      ? visible[viewerIndex]
      : null

  // Keep attach/capture status in operator language; server finalize is still the
  // same attach action from the Store Keeper's point of view.
  const pendingLabel = pending !== null ? "Attaching file…" : null

  return (
    <section className="mt-8 grid min-w-0 gap-3 rounded-2xl bg-card p-4 text-sm ring-1 ring-border">
      <div>
        <h2 className="font-medium">Proof of receiving</h2>
        <p className="text-muted-foreground">
          Required. Attach at least one photo as proof that the product was
          physically received. Choose a file or take a photo. This does not post
          stock.
        </p>
      </div>

      {editable ? (
        <>
          <PhotoAttachFields
            showNote={false}
            fileAriaLabel="Select receiving proof image"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy || atLimit}
            onFile={(file) => {
              setCameraOpen(false)
              void onFile(file)
            }}
            dualActions={{
              chooseLabel: "Choose a file",
              takePhotoLabel: "Take a photo",
              onTakePhoto: () => setCameraOpen(true),
              takePhotoDisabled: cameraOpen,
            }}
          >
            <ReceivingProofCamera
              open={cameraOpen}
              disabled={busy || atLimit}
              onCapture={(file) => void onFile(file)}
              onClose={() => setCameraOpen(false)}
            />
          </PhotoAttachFields>
          <p className="text-muted-foreground">
            JPEG, PNG, or WebP up to 10 MB. Up to {receiptReceivingProofMaxCount}{" "}
            images. The file is stored privately and must verify on the server.
          </p>
          {!hasRequiredProof ? (
            <p role="status" className="text-destructive">
              Add at least one receiving proof before submitting this receipt.
            </p>
          ) : null}
        </>
      ) : null}

      {pendingLabel ? <p className="text-muted-foreground">{pendingLabel}</p> : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}

      {unfinalized.length > 0 ? (
        <p role="status" className="text-destructive">
          {unfinalized.length} earlier image
          {unfinalized.length === 1 ? "" : "s"} did not finish verification and
          cannot be previewed. Attach a new image once it appears below.
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="text-muted-foreground">
          {editable
            ? "No receiving proof attached yet — required before submit."
            : "No receiving proof was attached to this receipt."}
        </p>
      ) : (
        <div className="grid gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Receipt
          </p>
          <ul className="divide-y divide-border rounded-xl ring-1 ring-border">
            {visible.map((row, index) => (
              <li
                key={row.id}
                className="flex items-center gap-3 px-3 py-2.5"
              >
                <ProofThumbnail
                  proofId={row.proofId}
                  src={row.src}
                  label={row.label}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{row.label}</p>
                  {row.caption ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {row.caption}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0 gap-1.5 rounded-full"
                  onClick={() => setViewerIndex(index)}
                >
                  <Eye className="size-3.5" aria-hidden />
                  View
                </Button>
                {editable ? (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    className="shrink-0"
                    disabled={removingId === row.id}
                    onClick={() => void removeProof(row)}
                  >
                    {removingId === row.id ? "Removing…" : "Remove"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      <AppModal
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewerIndex(null)
        }}
        title={receipt.receipt_number}
        description="Proof of receiving"
        contentClassName="sm:max-w-2xl"
        footer={
          viewing && visible.length > 1 ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Photo {(viewerIndex ?? 0) + 1} of {visible.length}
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
                  disabled={(viewerIndex ?? 0) >= visible.length - 1}
                  onClick={() =>
                    setViewerIndex((current) =>
                      current !== null && current < visible.length - 1
                        ? current + 1
                        : current,
                    )
                  }
                >
                  Next
                </Button>
              </span>
            </div>
          ) : (
            <p className="w-full text-sm text-muted-foreground">
              Photo 1 of {Math.max(visible.length, 1)}
            </p>
          )
        }
      >
        {viewing ? (
          <ProofModalImage
            proofId={viewing.proofId}
            src={viewing.src}
            label={viewing.label}
          />
        ) : null}
      </AppModal>
    </section>
  )
}

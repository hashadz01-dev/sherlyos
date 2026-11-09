import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { PhotoAttachFields } from "@/components/shared/PhotoAttachFields"
import { Button } from "@/components/ui/button"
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

function ProofPreview({
  proofId,
  src,
  label,
  active,
}: {
  proofId?: string
  src?: string
  label: string
  active: boolean
}) {
  const [expired, setExpired] = useState(false)
  const signed = useQuery({
    queryKey: ["receipt-receiving-proof", proofId],
    queryFn: () => receiptReceivingProofPreview(proofId!),
    enabled: active && !src && Boolean(proofId),
    staleTime: 45_000,
    retry: 1,
  })
  const imageSrc = src ?? (!expired ? signed.data : undefined)

  if (active && !src && signed.isLoading) {
    return (
      <div
        className="min-h-16 w-full rounded-lg bg-muted"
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
            : (signed.error?.message ?? "Preview is not available.")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setExpired(false)
            void signed.refetch()
          }}
        >
          Refresh preview
        </Button>
      </div>
    )
  }

  return (
    <img
      src={imageSrc}
      alt={label}
      className="max-h-64 w-full rounded-lg object-contain"
      onError={() => {
        if (!src) setExpired(true)
      }}
    />
  )
}

/**
 * Optional photo proof that stock was physically received.
 * Upload is available on draft, submitted, and held receipts only.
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
  const [note, setNote] = useState("")
  const [pending, setPending] = useState<"uploading" | "finalizing" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sessionProofs, setSessionProofs] = useState<SessionProof[]>([])
  const sessionRef = useRef<SessionProof[]>([])
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const finalized = proofs.filter((row) => row.finalized)
  const unfinalized = proofs.filter((row) => !row.finalized)
  const busy = !editable || pending !== null || removingId !== null
  const atLimit = proofs.length >= receiptReceivingProofMaxCount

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
      const proofId = await uploadReceiptReceivingProof(
        receipt.id,
        file,
        note,
        (status) => setPending(status),
      )
      const localUrl = URL.createObjectURL(file)
      setSessionProofs((current) => [
        ...current,
        {
          id: proofId,
          url: localUrl,
          name: file.name,
          note: note.trim() || null,
        },
      ])
      setNote("")
      setPreviewId(proofId)
      await onChanged()
    } catch (caught) {
      setError(receivingErrorMessage(caught))
    } finally {
      setPending(null)
    }
  }

  // Visible rows are a display shape; discard only needs the proof id.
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
      if (previewId === proof.id) setPreviewId(null)
      await onChanged()
    } catch (caught) {
      setError(receivingErrorMessage(caught))
    } finally {
      setRemovingId(null)
    }
  }

  const visible: Array<{
    id: string
    label: string
    caption?: string | null
    proofId?: string
    src?: string
  }> =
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

  const pendingLabel =
    pending === "uploading"
      ? "Uploading receiving proof…"
      : pending === "finalizing"
        ? "Verifying receiving proof…"
        : null

  return (
    <section className="mt-8 grid min-w-0 gap-3 rounded-2xl bg-card p-4 text-sm ring-1 ring-border">
      <div>
        <h2 className="font-medium">Proof of receiving</h2>
        <p className="text-muted-foreground">
          Attach a photo as proof that the product was physically received.
          This is optional and does not post stock.
        </p>
      </div>

      {editable ? (
        <>
          <PhotoAttachFields
            note={note}
            onNoteChange={setNote}
            noteAriaLabel="Receiving proof note"
            fileAriaLabel="Select receiving proof image"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy || atLimit}
            onFile={(file) => void onFile(file)}
          />
          <p className="text-muted-foreground">
            JPEG, PNG, or WebP up to 10 MB. Up to {receiptReceivingProofMaxCount}{" "}
            images. The file is stored privately and must verify on the server.
          </p>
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
            ? "No receiving proof attached yet."
            : "No receiving proof was attached to this receipt."}
        </p>
      ) : (
        <ul className="grid gap-3">
          {visible.map((row) => {
            const active = previewId === row.id
            return (
              <li key={row.id} className="grid gap-2 rounded-xl bg-muted/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{row.label}</p>
                    {row.caption ? (
                      <p className="text-muted-foreground">{row.caption}</p>
                    ) : null}
                  </div>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPreviewId(active ? null : row.id)}
                    >
                      {active ? "Hide" : "Preview"}
                    </Button>
                    {editable ? (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={removingId === row.id}
                        onClick={() => void removeProof(row)}
                      >
                        {removingId === row.id ? "Removing…" : "Remove"}
                      </Button>
                    ) : null}
                  </span>
                </div>
                {active ? (
                  <ProofPreview
                    proofId={row.proofId}
                    src={row.src}
                    label={row.label}
                    active={active}
                  />
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

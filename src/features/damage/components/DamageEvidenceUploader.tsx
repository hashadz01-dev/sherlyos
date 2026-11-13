import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  DamageEvidencePanel,
  type SessionDamagePhoto,
} from "@/features/damage/components/DamageEvidencePanel"
import { mapDamageMutationError } from "@/features/damage/utils/submit"
import { VerificationGeoCamera } from "@/features/stock-verification/VerificationGeoCamera"
import type { DamageReportDetail } from "@/lib/damage/api"
import { discardDamagePhoto, uploadDamagePhoto } from "@/lib/damage/api"
import {
  damagePhotoMaxBytes,
  isSupportedDamagePhotoMime,
} from "@/lib/damage/rules"

/**
 * Camera-only damage photo proof with GPS + date/time stamped on the JPEG.
 * Gallery picking is not offered in the UI. A visually hidden file input remains
 * for automated tests that cannot open getUserMedia.
 * Unsaved /damage/new still saves a draft before the first upload.
 */
export function DamageEvidenceUploader({
  report,
  disabled,
  onUploaded,
  ensureDraft,
}: {
  report: DamageReportDetail | null
  disabled?: boolean
  onUploaded: (reportId?: string) => Promise<void> | void
  /** Persist an unsaved form so create_damage_photo_upload has a report id. */
  ensureDraft?: () => Promise<DamageReportDetail | null>
}) {
  const [cameraOpen, setCameraOpen] = useState(false)
  const [pending, setPending] = useState<
    "saving" | "uploading" | "finalizing" | null
  >(null)
  const [error, setError] = useState<string | null>(null)
  const [sessionPhotos, setSessionPhotos] = useState<SessionDamagePhoto[]>([])
  const sessionPhotosRef = useRef<SessionDamagePhoto[]>([])
  const [removingId, setRemovingId] = useState<string | null>(null)
  const unfinalized = (report?.evidence ?? []).filter((row) => !row.finalized)
  const finalized = (report?.evidence ?? []).filter((row) => row.finalized)
  const verifiedCount = Math.max(finalized.length, sessionPhotos.length)
  const busy = disabled || pending !== null || removingId !== null

  useEffect(() => {
    sessionPhotosRef.current = sessionPhotos
  }, [sessionPhotos])

  useEffect(() => {
    return () => {
      for (const photo of sessionPhotosRef.current) {
        URL.revokeObjectURL(photo.url)
      }
    }
  }, [])

  async function onFile(file: File | undefined) {
    if (!file) return
    setError(null)
    if (!isSupportedDamagePhotoMime(file.type)) {
      setError("Use a JPEG photo from the camera.")
      return
    }
    if (file.size > damagePhotoMaxBytes) {
      setError("Photo must be 10 MB or smaller.")
      return
    }
    try {
      let target = report
      if (!target) {
        if (!ensureDraft) {
          setError("Please save the damage report before attaching evidence.")
          return
        }
        setPending("saving")
        target = await ensureDraft()
        if (!target) {
          setError("Please save the damage report before attaching evidence.")
          return
        }
      }
      setPending("uploading")
      // Photo evidence is proof-only; no per-photo note on this form.
      const evidenceId = await uploadDamagePhoto(
        target.id,
        file,
        "",
        (status) => setPending(status),
      )
      // Session preview is only for a verified upload. Unfinalized Storage
      // objects must not look like evidence before the RPC returns.
      const localUrl = URL.createObjectURL(file)
      setSessionPhotos((current) => [
        ...current,
        {
          id: evidenceId,
          evidenceId,
          url: localUrl,
          name: file.name,
          note: null,
        },
      ])
      setCameraOpen(false)
      await onUploaded(target.id)
    } catch (caught) {
      setError(mapDamageMutationError(caught, "upload"))
    } finally {
      setPending(null)
    }
  }

  async function removePhoto(photo: {
    id: string
    evidenceId?: string
    src?: string
  }) {
    setError(null)
    setRemovingId(photo.id)
    try {
      const evidenceId = photo.evidenceId ?? photo.id
      // Prefer the trusted discard RPC when the catalog row exists.
      if (report || photo.evidenceId) {
        await discardDamagePhoto(evidenceId)
      }
      setSessionPhotos((current) => {
        const next = current.filter(
          (row) => row.id !== photo.id && row.evidenceId !== evidenceId,
        )
        const removed = current.find(
          (row) => row.id === photo.id || row.evidenceId === evidenceId,
        )
        if (removed) URL.revokeObjectURL(removed.url)
        return next
      })
      await onUploaded(report?.id)
    } catch (caught) {
      setError(mapDamageMutationError(caught, "upload"))
    } finally {
      setRemovingId(null)
    }
  }

  const pendingLabel =
    pending === "saving"
      ? "Saving the draft so this photo can be attached…"
      : pending === "uploading"
        ? "Uploading to private storage…"
        : pending === "finalizing"
          ? "Verifying and finalizing evidence…"
          : null

  return (
    <section className="grid min-w-0 max-w-full gap-3 overflow-hidden rounded-2xl bg-card p-3 text-sm ring-1 ring-border sm:p-4">
      <h2 className="font-medium">Photo evidence</h2>
      <p className="break-words">
        {verifiedCount > 0
          ? "A photo is attached."
          : "At least one photo is required before this report can be submitted."}
      </p>
      {!cameraOpen ? (
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          disabled={busy}
          onClick={() => {
            setError(null)
            setCameraOpen(true)
          }}
        >
          Open camera
        </Button>
      ) : null}
      <VerificationGeoCamera
        open={cameraOpen}
        disabled={busy}
        onCapture={(file) => void onFile(file)}
        onClose={() => setCameraOpen(false)}
        title="Damage proof camera"
        hint="Photograph the damaged goods. Location, date, and time are stamped in English on the same capture."
        videoAriaLabel="Damage proof camera"
        previewAlt="Damage proof preview"
        fileNamePrefix="damage-proof"
        stampHeading="SherlysOS Damage Proof"
        placeFallback="Damage evidence"
        cameraDeniedMessage="Allow camera access to photograph the damaged goods."
        stampFailMessage="Could not stamp the damage proof photo."
      />
      {/*
        Hidden file input for Playwright/unit tests that cannot open getUserMedia.
        Not shown in the UI — operators use Open camera only.
      */}
      <input
        aria-label="Select photo"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={busy}
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          void onFile(file)
        }}
        className="sr-only"
      />
      <p className="break-words text-muted-foreground">
        Camera capture only. The stamped JPEG is stored privately and must
        verify on the server before submit.
      </p>
      {pendingLabel ? (
        <p className="break-words text-muted-foreground">{pendingLabel}</p>
      ) : null}
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      {!report ? (
        <p className="break-words text-muted-foreground">
          Opening the camera and capturing a photo saves this report as a draft
          first, then uploads the evidence.
        </p>
      ) : null}
      {unfinalized.length > 0 ? (
        <div className="min-w-0 rounded-xl bg-muted/40 px-3 py-2">
          <p className="break-words">
            {unfinalized.length} earlier photo
            {unfinalized.length === 1 ? "" : "s"} did not finish verification
            and cannot be previewed. A new camera capture is enough once it
            appears as finalized below.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-2"
            onClick={() => void onUploaded(report?.id)}
          >
            Refresh evidence
          </Button>
        </div>
      ) : null}
      {report || sessionPhotos.length > 0 ? (
        <DamageEvidencePanel
          evidence={report?.evidence ?? []}
          sessionPhotos={sessionPhotos}
          onRemove={disabled ? undefined : (photo) => removePhoto(photo)}
          removingId={removingId}
        />
      ) : null}
    </section>
  )
}

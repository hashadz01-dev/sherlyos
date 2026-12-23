import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Eye } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"
import { formatTimestamp } from "@/features/damage/utils/labels"
import { damagePhotoPreview } from "@/lib/damage/api"

export type DamageViewablePhoto = {
  id: string
  label: string
  caption?: string | null
  uploadedAt?: string | null
  finalized?: boolean
  /** Local object URL. When set, the signed Storage preview is not fetched. */
  src?: string
  /** Finalized evidence id used to mint a short-lived signed URL. */
  evidenceId?: string
}

function useSignedPhoto(evidenceId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["damage-photo", evidenceId],
    queryFn: () => damagePhotoPreview(evidenceId!),
    enabled: enabled && Boolean(evidenceId),
    // Signed URLs last an hour; refresh well before the image src expires.
    staleTime: 45 * 60_000,
    retry: 1,
  })
}

function usePhotoSrc(photo: DamageViewablePhoto) {
  const [expired, setExpired] = useState(false)
  // Finalized photos have no local file after reload, so mint the preview immediately.
  const signed = useSignedPhoto(photo.evidenceId, !photo.src)
  return {
    imageSrc: photo.src ?? (!expired ? signed.data : undefined),
    isLoading: !photo.src && signed.isLoading,
    expired,
    errorMessage: signed.error?.message,
    refresh: () => {
      setExpired(false)
      void signed.refetch()
    },
    markExpired: () => {
      if (!photo.src) setExpired(true)
    },
  }
}

function PhotoThumb({ photo }: { photo: DamageViewablePhoto }) {
  const { imageSrc, isLoading, markExpired } = usePhotoSrc(photo)

  if (isLoading) {
    return (
      <div
        className="h-14 w-11 shrink-0 rounded-md bg-muted"
        aria-busy="true"
        aria-label="Loading photo"
      />
    )
  }

  if (!imageSrc) {
    return (
      <div
        className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-[10px] text-muted-foreground"
        aria-label={`${photo.label} unavailable`}
      >
        —
      </div>
    )
  }

  return (
    <img
      src={imageSrc}
      alt={photo.label}
      className="h-14 w-11 shrink-0 rounded-md object-cover ring-1 ring-border"
      onError={markExpired}
    />
  )
}

function PhotoModalImage({ photo }: { photo: DamageViewablePhoto }) {
  const { imageSrc, isLoading, expired, errorMessage, refresh, markExpired } =
    usePhotoSrc(photo)

  if (isLoading) {
    return (
      <div
        className="min-h-64 w-full rounded-lg bg-muted"
        aria-busy="true"
        aria-label="Loading photo"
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
      alt={photo.label}
      className="max-h-[70vh] w-full rounded-lg bg-slate-950 object-contain"
      onError={markExpired}
    />
  )
}

/**
 * Compact thumbnail + View, matching receiving proof. The modal shows the
 * photo at a readable size instead of stretching a tall capture across the card.
 */
export function DamageEvidenceViewer({
  photos,
  onRemove,
  removingId,
}: {
  photos: DamageViewablePhoto[]
  /** Present on editable drafts so a wrong attach can be replaced. */
  onRemove?: (photo: DamageViewablePhoto) => void | Promise<void>
  removingId?: string | null
}) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const viewing =
    viewerIndex !== null ? (photos[viewerIndex] ?? null) : null

  if (photos.length === 0) return null

  return (
    <>
      <ul className="divide-y divide-border overflow-hidden rounded-xl ring-1 ring-border">
        {photos.map((photo, index) => {
          const status = photo.finalized === false ? "Not finalized" : "Verified"
          const when = photo.uploadedAt ? formatTimestamp(photo.uploadedAt) : null
          const detail = [status, when, photo.caption]
            .filter(Boolean)
            .join(" · ")
          return (
            <li
              key={photo.id}
              className="flex min-w-0 flex-wrap items-center gap-3 px-3 py-2.5"
            >
              <PhotoThumb photo={photo} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{photo.label}</p>
                {detail ? (
                  <p className="truncate text-xs text-muted-foreground">
                    {detail}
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
              {onRemove ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  disabled={removingId === photo.id}
                  onClick={() => void onRemove(photo)}
                >
                  {removingId === photo.id ? "Deleting…" : "Delete image"}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>

      <AppModal
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewerIndex(null)
        }}
        title={
          photos.length > 1
            ? `Evidence (${photos.length})`
            : "Evidence"
        }
        description="Damage photo proof"
        contentClassName="sm:max-w-2xl"
        footer={
          viewing && photos.length > 1 ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Photo {(viewerIndex ?? 0) + 1} of {photos.length}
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
                  disabled={(viewerIndex ?? 0) >= photos.length - 1}
                  onClick={() =>
                    setViewerIndex((current) =>
                      current !== null && current < photos.length - 1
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
              Photo 1 of {Math.max(photos.length, 1)}
            </p>
          )
        }
      >
        {viewing ? <PhotoModalImage photo={viewing} /> : null}
      </AppModal>
    </>
  )
}

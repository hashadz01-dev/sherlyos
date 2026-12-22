import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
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

function PhotoImage({
  photo,
  alt,
  className,
}: {
  photo: DamageViewablePhoto
  alt: string
  className?: string
}) {
  const [expired, setExpired] = useState(false)
  // Finalized photos have no local file after reload, so mint the preview immediately.
  const signed = useSignedPhoto(photo.evidenceId, !photo.src)
  const src = photo.src ?? (!expired ? signed.data : undefined)

  if (!photo.src && signed.isLoading) {
    return (
      <div
        className="min-h-40 w-full rounded-lg bg-muted"
        aria-busy="true"
        aria-label="Loading photo"
      />
    )
  }
  if (!src) {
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
      src={src}
      alt={alt}
      className={className}
      onError={() => {
        if (!photo.src) setExpired(true)
      }}
    />
  )
}

/**
 * Show each attached photo as an on-page preview. Signed URLs stay in img src only.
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
  if (photos.length === 0) return null

  return (
    <ul className="grid min-w-0 gap-3">
      {photos.map((photo) => {
        const status = photo.finalized === false ? "Not finalized" : "Verified"
        const when = photo.uploadedAt ? formatTimestamp(photo.uploadedAt) : null
        const detail = [status, when, photo.caption || photo.label]
          .filter(Boolean)
          .join(" · ")
        return (
          <li
            key={photo.id}
            className="grid min-w-0 gap-2 rounded-xl bg-muted/30 p-3 ring-1 ring-border"
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words">{detail}</span>
              {onRemove ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={removingId === photo.id}
                  onClick={() => void onRemove(photo)}
                >
                  {removingId === photo.id ? "Deleting…" : "Delete image"}
                </Button>
              ) : null}
            </div>
            <PhotoImage
              photo={photo}
              alt={photo.label}
              className="max-h-72 w-full rounded-lg bg-background object-contain"
            />
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Playback for an attached order voice note (warehouse / accounts / monitor).
 */
import { useEffect, useState } from "react"
import { resolveOrderVoiceNoteUrl } from "@/lib/orders/api"

export function OrderVoiceNotePlayer({
  path,
}: {
  path: string | null | undefined
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!path?.trim()) {
      setUrl(null)
      setError(null)
      return
    }
    setError(null)
    void resolveOrderVoiceNoteUrl(path)
      .then((signed) => {
        if (!cancelled) setUrl(signed)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setUrl(null)
          setError(err instanceof Error ? err.message : "Voice note unavailable.")
        }
      })
    return () => {
      cancelled = true
    }
  }, [path])

  if (!path?.trim()) {
    return <p className="text-sm text-muted-foreground">No voice note.</p>
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    )
  }

  if (!url) {
    return <p className="text-sm text-muted-foreground">Loading voice note…</p>
  }

  return (
    <audio className="w-full max-w-md" controls src={url} preload="metadata">
      Your browser cannot play this voice note.
    </audio>
  )
}

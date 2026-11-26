/**
 * Record / preview / clear an optional voice note for order capture.
 * Only the order-taker uses this field; listeners play via OrderVoiceNotePlayer.
 */
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  mapMicrophoneError,
  openMicrophoneStream,
} from "@/lib/media/open-microphone"
import { resolveOrderVoiceNoteUrl } from "@/lib/orders/api"

const MAX_SECONDS = 120

function pickRecorderMime() {
  if (typeof MediaRecorder === "undefined") return ""
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg",
  ]
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? ""
}

function formatElapsed(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

export function OrderVoiceNoteField({
  existingPath,
  disabled,
  onBlobChange,
  onClearExisting,
  title = "Voice note",
  hint = "Optional · up to 2 minutes · order taker only",
  description = "Record a short spoken requirement. Warehouse and accounts can play it on the order after you save.",
}: {
  /** Saved path when editing an order that already has a voice note. */
  existingPath?: string | null
  disabled?: boolean
  /** Local recording to upload after the order is saved; null clears a pending take. */
  onBlobChange: (blob: Blob | null) => void
  /** When the taker removes a previously saved note on edit. */
  onClearExisting?: () => void
  title?: string
  hint?: string
  description?: string
}) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [micLabel, setMicLabel] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [savedUrl, setSavedUrl] = useState<string | null>(null)
  const [hasLocalTake, setHasLocalTake] = useState(false)
  const [clearedSaved, setClearedSaved] = useState(false)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const streamRef = useRef<MediaStream | null>(null)
  const timerRef = useRef<number | null>(null)
  const previewUrlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearInterval(timerRef.current)
      streamRef.current?.getTracks().forEach((track) => track.stop())
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!existingPath || clearedSaved || hasLocalTake) {
      setSavedUrl(null)
      return
    }
    void resolveOrderVoiceNoteUrl(existingPath)
      .then((url) => {
        if (!cancelled) setSavedUrl(url)
      })
      .catch(() => {
        if (!cancelled) setSavedUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [existingPath, clearedSaved, hasLocalTake])

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }

  function clearTimer() {
    if (timerRef.current != null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  function replacePreview(url: string | null) {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    previewUrlRef.current = url
    setPreviewUrl(url)
  }

  async function startRecording() {
    setError(null)
    setMicLabel(null)
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot record audio. Type the note instead.")
      return
    }
    try {
      // Opens default mic, then retries ideal constraints / each listed input
      // so a PC with only a TWS Hands-Free mic can still record.
      const { stream, label } = await openMicrophoneStream()
      streamRef.current = stream
      setMicLabel(label)
      const mime = pickRecorderMime()
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream)
      chunksRef.current = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        clearTimer()
        stopTracks()
        setRecording(false)
        setMicLabel(null)
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || mime || "audio/webm",
        })
        chunksRef.current = []
        if (blob.size < 1) {
          setError("Recording was empty. Try again.")
          return
        }
        replacePreview(URL.createObjectURL(blob))
        setHasLocalTake(true)
        setClearedSaved(false)
        onBlobChange(blob)
      }
      mediaRecorderRef.current = recorder
      recorder.start()
      setElapsed(0)
      setRecording(true)
      timerRef.current = window.setInterval(() => {
        setElapsed((current) => {
          if (current + 1 >= MAX_SECONDS) {
            mediaRecorderRef.current?.stop()
            return MAX_SECONDS
          }
          return current + 1
        })
      }, 1000)
    } catch (caught) {
      stopTracks()
      setMicLabel(null)
      setError(mapMicrophoneError(caught))
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== "inactive") {
      recorder.stop()
    }
  }

  function clearLocalTake() {
    replacePreview(null)
    setHasLocalTake(false)
    onBlobChange(null)
  }

  function clearSavedNote() {
    clearLocalTake()
    setClearedSaved(true)
    setSavedUrl(null)
    onClearExisting?.()
  }

  const showSaved = Boolean(savedUrl && !hasLocalTake && !clearedSaved)

  return (
    <div className="grid gap-2 rounded-xl border border-border/80 bg-card/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <p className="text-xs text-muted-foreground">{description}</p>

      <div className="flex flex-wrap items-center gap-2">
        {!recording ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => void startRecording()}
          >
            {hasLocalTake || showSaved ? "Re-record" : "Record voice note"}
          </Button>
        ) : (
          <Button type="button" variant="outline" disabled={disabled} onClick={stopRecording}>
            Stop · {formatElapsed(elapsed)}
          </Button>
        )}
        {hasLocalTake ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={clearLocalTake}
          >
            Remove take
          </Button>
        ) : null}
        {showSaved ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={clearSavedNote}
          >
            Remove saved note
          </Button>
        ) : null}
      </div>

      {recording ? (
        <div role="status" className="grid gap-1">
          <p className="text-sm text-destructive">
            Recording… {formatElapsed(elapsed)}
          </p>
          {micLabel ? (
            <p className="text-xs text-muted-foreground">Using mic: {micLabel}</p>
          ) : null}
        </div>
      ) : null}

      {previewUrl ? (
        <audio className="w-full max-w-md" controls src={previewUrl} preload="metadata" />
      ) : null}
      {showSaved && savedUrl ? (
        <audio className="w-full max-w-md" controls src={savedUrl} preload="metadata" />
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

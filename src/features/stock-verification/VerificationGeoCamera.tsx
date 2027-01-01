import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  canvasToJpegFile,
  drawPodGeoStamp,
  geoStampNote,
  lookupPodPlaceLabel,
  readPodGeoTag,
  type PodGeoTag,
  type PodPlaceLabel,
} from "@/features/dispatch/pod-geo-stamp"

type PrefetchedLocation = {
  geo: PodGeoTag
  place: PodPlaceLabel | null
}

/**
 * On-demand rear camera with GPS + date/time stamped into the JPEG.
 * Prefetches location while the live view is open so Capture stamps in one pass.
 * Used for daily-check godown proof and damage photo evidence.
 */
export function VerificationGeoCamera({
  open,
  disabled,
  onCapture,
  onClose,
  title = "Godown camera",
  hint = "Photograph the godown. Location, date, and time are stamped in English on the same capture.",
  videoAriaLabel = "Godown verification camera",
  previewAlt = "Godown verification preview",
  fileNamePrefix = "godown-check",
  stampHeading = "SherlysOS Daily Check",
  placeFallback = "Godown verification",
  cameraDeniedMessage = "Allow camera access to photograph the godown.",
  stampFailMessage = "Could not stamp the photo.",
  facingMode = "environment",
}: {
  open: boolean
  disabled?: boolean
  onCapture: (file: File, stampNote?: string) => void
  onClose: () => void
  title?: string
  hint?: string
  videoAriaLabel?: string
  previewAlt?: string
  fileNamePrefix?: string
  stampHeading?: string
  placeFallback?: string
  /** Context-specific copy when getUserMedia is denied. */
  cameraDeniedMessage?: string
  stampFailMessage?: string
  /** Front camera for a delivery-attendance selfie. Godown and POD stay on the rear camera. */
  facingMode?: "user" | "environment"
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  // Unstamped frame kept for Refresh geo tag without retaking.
  const rawFrameRef = useRef<HTMLCanvasElement | null>(null)
  const prefetchRef = useRef<PrefetchedLocation | null>(null)
  const prefetchPromiseRef = useRef<Promise<PrefetchedLocation> | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [locationReady, setLocationReady] = useState(false)
  const [geoPending, setGeoPending] = useState(false)
  const [encoding, setEncoding] = useState(false)
  const [pendingPreview, setPendingPreview] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [hasRawFrame, setHasRawFrame] = useState(false)
  const [geo, setGeo] = useState<PodGeoTag | null>(null)
  const [placeLabel, setPlaceLabel] = useState<PodPlaceLabel | null>(null)

  function stopCamera() {
    for (const track of streamRef.current?.getTracks() ?? []) {
      track.stop()
    }
    streamRef.current = null
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraReady(false)
  }

  function clearPending() {
    if (pendingPreview) URL.revokeObjectURL(pendingPreview)
    setPendingPreview(null)
    setPendingFile(null)
    setHasRawFrame(false)
    setGeo(null)
    setPlaceLabel(null)
    setGeoError(null)
    setGeoPending(false)
    rawFrameRef.current = null
  }

  function resetPrefetch() {
    prefetchRef.current = null
    prefetchPromiseRef.current = null
    setLocationReady(false)
  }

  /** Prefer the requested camera; fall back to any camera when facingMode is unsupported. */
  async function openMediaStream() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("This device cannot open the camera.")
    }
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
    } catch {
      // Some phones reject environment constraints; any camera still stamps geo.
      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: true,
      })
    }
  }

  /** GPS + English place name; started while framing so Capture does not wait twice. */
  function startLocationPrefetch() {
    if (prefetchPromiseRef.current) return prefetchPromiseRef.current
    setLocationReady(false)
    setGeoError(null)
    const promise = (async () => {
      const nextGeo = await readPodGeoTag()
      const place = await lookupPodPlaceLabel(nextGeo.latitude, nextGeo.longitude)
      const bundled: PrefetchedLocation = { geo: nextGeo, place }
      prefetchRef.current = bundled
      setLocationReady(true)
      setGeoError(null)
      return bundled
    })()
    prefetchPromiseRef.current = promise
    promise.catch((caught) => {
      // Clear so Retry location / Capture can start a fresh fix.
      prefetchPromiseRef.current = null
      setLocationReady(false)
      setGeoError(
        caught instanceof Error ? caught.message : "Location unavailable.",
      )
    })
    return promise
  }

  useEffect(() => {
    // Camera stays off until Open camera, and off again while reviewing a frame.
    if (!open || pendingPreview || disabled) {
      stopCamera()
      return
    }

    let cancelled = false
    setCameraError(null)
    // Warm GPS while the operator frames the shot.
    void startLocationPrefetch()

    async function startCamera() {
      try {
        const stream = await openMediaStream()
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          // iOS needs playsInline + play(); ignore AbortError if effect cleaned up.
          await video.play().catch(() => undefined)
        }
        setCameraReady(true)
      } catch {
        if (!cancelled) {
          setCameraError(cameraDeniedMessage)
          setCameraReady(false)
        }
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      stopCamera()
    }
    // cameraDeniedMessage is stable copy from the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open/pending/disabled drive the stream
  }, [open, pendingPreview, disabled, cameraDeniedMessage])

  useEffect(() => {
    if (!open) {
      clearPending()
      resetPrefetch()
      setCameraError(null)
      setGeoError(null)
      stopCamera()
    }
    // Reset only when the parent closes the panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional open-edge reset
  }, [open])

  useEffect(() => {
    return () => {
      if (pendingPreview) URL.revokeObjectURL(pendingPreview)
      stopCamera()
    }
  }, [pendingPreview])

  if (!open) return null

  async function publishStampedPhoto(nextGeo: PodGeoTag, place: PodPlaceLabel | null) {
    const raw = rawFrameRef.current
    if (!raw) return null
    const stamped = document.createElement("canvas")
    stamped.width = raw.width
    stamped.height = raw.height
    const ctx = stamped.getContext("2d")
    if (!ctx) return null
    ctx.drawImage(raw, 0, 0)
    drawPodGeoStamp(ctx, stamped.width, stamped.height, nextGeo, place, {
      heading: stampHeading,
      placeFallback,
    })
    return canvasToJpegFile(stamped, `${fileNamePrefix}-${Date.now()}.jpg`)
  }

  async function resolveLocation(forceRefresh: boolean): Promise<PrefetchedLocation> {
    if (!forceRefresh && prefetchRef.current) return prefetchRef.current
    if (!forceRefresh && prefetchPromiseRef.current) return prefetchPromiseRef.current
    resetPrefetch()
    return startLocationPrefetch()
  }

  async function stampWithLocation(forceRefresh: boolean) {
    setGeoPending(true)
    setGeoError(null)
    try {
      const bundled = await resolveLocation(forceRefresh)
      // Stamp clock uses capture/refresh time, not the earlier prefetch moment.
      const stampGeo: PodGeoTag = {
        ...bundled.geo,
        capturedAt: new Date().toISOString(),
      }
      const file = await publishStampedPhoto(stampGeo, bundled.place)
      if (!file) {
        setGeoError(stampFailMessage)
        return
      }
      if (pendingPreview) URL.revokeObjectURL(pendingPreview)
      setPendingFile(file)
      setPendingPreview(URL.createObjectURL(file))
      setGeo(stampGeo)
      setPlaceLabel(bundled.place)
    } catch (error) {
      setGeo(null)
      setGeoError(error instanceof Error ? error.message : "Location unavailable.")
    } finally {
      setGeoPending(false)
    }
  }

  async function takePhoto() {
    const video = videoRef.current
    if (!video || video.videoWidth === 0) return

    setEncoding(true)
    setCameraError(null)
    setGeoError(null)
    try {
      const raw = document.createElement("canvas")
      raw.width = video.videoWidth
      raw.height = video.videoHeight
      const ctx = raw.getContext("2d")
      if (!ctx) {
        setCameraError("Could not capture from the camera.")
        return
      }
      ctx.drawImage(video, 0, 0)
      rawFrameRef.current = raw
      setHasRawFrame(true)
      stopCamera()

      // One pass: frame + prefetched English geo stamp together (no unstamped interim).
      await stampWithLocation(false)
    } catch (caught) {
      setCameraError(
        caught instanceof Error ? caught.message : "Could not capture the photo.",
      )
    } finally {
      setEncoding(false)
    }
  }

  function retake() {
    clearPending()
    // Keep warm location cache; only re-fetch if Capture needs a fresh fix.
  }

  function usePhoto() {
    if (!pendingFile || !geo) return
    const file = pendingFile
    const stampNote = geoStampNote(geo, placeLabel, placeFallback)
    clearPending()
    resetPrefetch()
    onCapture(file, stampNote)
    onClose()
  }

  function cancelCamera() {
    clearPending()
    resetPrefetch()
    stopCamera()
    onClose()
  }

  function retryLocation() {
    resetPrefetch()
    setGeoError(null)
    void startLocationPrefetch()
  }

  return (
    <div className="grid min-w-0 max-w-full gap-2 overflow-hidden rounded-xl bg-muted/30 p-2 sm:p-3">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium break-words">{title}</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0"
          disabled={disabled}
          onClick={cancelCamera}
        >
          Close
        </Button>
      </div>
      <p className="text-xs break-words text-muted-foreground">{hint}</p>

      {!pendingPreview ? (
        <div className="grid min-w-0 gap-2">
          <video
            ref={videoRef}
            aria-label={videoAriaLabel}
            className="aspect-video max-h-56 w-full max-w-full rounded-lg bg-slate-900 object-cover"
            playsInline
            muted
            autoPlay
          />
          <Button
            type="button"
            size="sm"
            className="w-full sm:w-auto"
            disabled={disabled || !cameraReady || encoding}
            onClick={() => void takePhoto()}
          >
            {encoding ? "Capturing…" : "Capture"}
          </Button>
          {locationReady ? (
            <p className="text-xs break-words text-muted-foreground" aria-live="polite">
              Location ready — capture will stamp immediately.
            </p>
          ) : geoError ? (
            <div className="grid min-w-0 gap-2">
              <p role="alert" className="text-sm break-words text-destructive">
                {geoError}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full sm:w-auto"
                disabled={disabled || geoPending}
                onClick={retryLocation}
              >
                Retry location
              </Button>
            </div>
          ) : (
            <p className="text-xs break-words text-muted-foreground" aria-live="polite">
              Getting location in the background…
            </p>
          )}
        </div>
      ) : (
        <div className="grid min-w-0 gap-2">
          <img
            src={pendingPreview}
            alt={previewAlt}
            className="max-h-80 w-full max-w-full rounded-lg bg-muted object-contain"
          />
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto"
              disabled={disabled || geoPending || !geo}
              onClick={usePhoto}
            >
              Use this photo
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              disabled={disabled}
              onClick={retake}
            >
              Retake
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              disabled={disabled || geoPending || !hasRawFrame}
              onClick={() => void stampWithLocation(true)}
            >
              {geoPending ? "Stamping location…" : "Refresh geo tag"}
            </Button>
          </div>
          {geoPending ? (
            <p className="text-xs break-words text-muted-foreground" aria-live="polite">
              Stamping location and time…
            </p>
          ) : geo ? (
            <p className="text-xs break-words text-muted-foreground" aria-live="polite">
              Stamped · {placeLabel?.title ?? `${geo.latitude.toFixed(5)}, ${geo.longitude.toFixed(5)}`}
            </p>
          ) : null}
          {geoError ? (
            <p role="alert" className="text-sm break-words text-destructive">
              {geoError}
            </p>
          ) : null}
        </div>
      )}

      {cameraError ? (
        <p role="alert" className="text-sm break-words text-destructive">
          {cameraError}
        </p>
      ) : null}
    </div>
  )
}

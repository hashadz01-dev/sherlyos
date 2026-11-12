import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  canvasToJpegFile,
  drawPodGeoStamp,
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
 * On-demand rear camera for daily-check godown proof.
 * Prefetches GPS + English place label while the live view is open so Capture
 * stamps the JPEG in one pass (no separate wait after the photo).
 */
export function VerificationGeoCamera({
  open,
  disabled,
  onCapture,
  onClose,
}: {
  open: boolean
  disabled?: boolean
  onCapture: (file: File) => void
  onClose: () => void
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

  /** GPS + English place name; started while framing so Capture does not wait twice. */
  function startLocationPrefetch() {
    if (prefetchPromiseRef.current) return prefetchPromiseRef.current
    setLocationReady(false)
    const promise = (async () => {
      const nextGeo = await readPodGeoTag()
      const place = await lookupPodPlaceLabel(nextGeo.latitude, nextGeo.longitude)
      const bundled: PrefetchedLocation = { geo: nextGeo, place }
      prefetchRef.current = bundled
      setLocationReady(true)
      return bundled
    })()
    prefetchPromiseRef.current = promise
    promise.catch(() => {
      // Keep the failed promise so Capture surfaces the same error once.
      setLocationReady(false)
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
    // Warm GPS while the operator frames the godown.
    void startLocationPrefetch()

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("This device cannot open the camera.")
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        })
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop()
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play()
        }
        setCameraReady(true)
      } catch {
        if (!cancelled) {
          setCameraError("Allow camera access to photograph the godown.")
          setCameraReady(false)
        }
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      stopCamera()
    }
  }, [open, pendingPreview, disabled])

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
      heading: "SherlysOS Daily Check",
      placeFallback: "Godown verification",
    })
    return canvasToJpegFile(stamped, `godown-check-${Date.now()}.jpg`)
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
        setGeoError("Could not stamp the godown photo.")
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
    clearPending()
    resetPrefetch()
    onCapture(file)
    onClose()
  }

  function cancelCamera() {
    clearPending()
    resetPrefetch()
    stopCamera()
    onClose()
  }

  return (
    <div className="grid min-w-0 gap-2 rounded-xl bg-muted/30 p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Godown camera</p>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={cancelCamera}>
          Close
        </Button>
      </div>
      <p className="text-xs break-words text-muted-foreground">
        Photograph the godown. Location, date, and time are stamped in English on the same capture.
      </p>

      {!pendingPreview ? (
        <div className="grid min-w-0 gap-2">
          <video
            ref={videoRef}
            aria-label="Godown verification camera"
            className="max-h-56 w-full max-w-full rounded-lg bg-slate-900 object-cover"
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
            <p className="text-xs text-muted-foreground" aria-live="polite">
              Location ready — capture will stamp immediately.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              Getting location in the background…
            </p>
          )}
        </div>
      ) : (
        <div className="grid min-w-0 gap-2">
          <img
            src={pendingPreview}
            alt="Godown verification preview"
            className="max-h-56 w-full max-w-full rounded-lg bg-muted object-contain"
          />
          <div className="flex min-w-0 flex-wrap gap-2">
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
            <p className="text-xs text-muted-foreground" aria-live="polite">
              Stamping location and time…
            </p>
          ) : geo ? (
            <p className="text-xs break-words text-muted-foreground" aria-live="polite">
              Stamped · {placeLabel?.title ?? `${geo.latitude.toFixed(5)}, ${geo.longitude.toFixed(5)}`}
            </p>
          ) : null}
        </div>
      )}

      {cameraError ? (
        <p role="alert" className="text-sm text-destructive">
          {cameraError}
        </p>
      ) : null}
      {geoError ? (
        <p role="alert" className="text-sm text-destructive">
          {geoError}
        </p>
      ) : null}
    </div>
  )
}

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

export type { PodGeoTag }

/**
 * Live rear-camera capture for store-front POD. Geo is burned into the bottom
 * of the JPEG (GPS Map Camera style), not only shown as helper text.
 */
export function StorePhotoCapture({
  disabled,
  photo,
  geo,
  onPhotoChange,
  onGeoChange,
}: {
  disabled?: boolean
  photo: File | null
  geo: PodGeoTag | null
  onPhotoChange: (file: File | null) => void
  onGeoChange: (geo: PodGeoTag | null) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  // Unstamped frame so Refresh geo tag can rebuild the banner without retaking.
  const rawFrameRef = useRef<HTMLCanvasElement | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [geoPending, setGeoPending] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [hasRawFrame, setHasRawFrame] = useState(false)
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

  useEffect(() => {
    if (photo || disabled) {
      stopCamera()
      return
    }

    let cancelled = false
    setCameraError(null)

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
          setCameraError("Allow camera access to photograph the store front.")
          setCameraReady(false)
        }
      }
    }

    void startCamera()
    return () => {
      cancelled = true
      stopCamera()
    }
  }, [photo, disabled])

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(photo)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  async function publishStampedPhoto(nextGeo: PodGeoTag, place: PodPlaceLabel | null) {
    const raw = rawFrameRef.current
    if (!raw) return
    const stamped = document.createElement("canvas")
    stamped.width = raw.width
    stamped.height = raw.height
    const ctx = stamped.getContext("2d")
    if (!ctx) return
    ctx.drawImage(raw, 0, 0)
    drawPodGeoStamp(ctx, stamped.width, stamped.height, nextGeo, place)
    const file = await canvasToJpegFile(stamped, `store-front-${Date.now()}.jpg`)
    onPhotoChange(file)
    onGeoChange(nextGeo)
    setPlaceLabel(place)
  }

  async function locateAndStamp() {
    setGeoPending(true)
    setGeoError(null)
    try {
      // Started from a click so browsers treat this as a user gesture.
      const nextGeo = await readPodGeoTag()
      const place = await lookupPodPlaceLabel(nextGeo.latitude, nextGeo.longitude)
      await publishStampedPhoto(nextGeo, place)
    } catch (error) {
      onGeoChange(null)
      setGeoError(error instanceof Error ? error.message : "Location unavailable.")
    } finally {
      setGeoPending(false)
    }
  }

  async function takePhoto() {
    const video = videoRef.current
    if (!video || video.videoWidth === 0) return

    const raw = document.createElement("canvas")
    raw.width = video.videoWidth
    raw.height = video.videoHeight
    const ctx = raw.getContext("2d")
    if (!ctx) return
    ctx.drawImage(video, 0, 0)
    rawFrameRef.current = raw
    setHasRawFrame(true)
    stopCamera()

    // Show an unstamped preview immediately, then replace once geo is ready.
    const pending = await canvasToJpegFile(raw, `store-front-pending-${Date.now()}.jpg`)
    onPhotoChange(pending)
    onGeoChange(null)
    setPlaceLabel(null)

    await locateAndStamp()
  }

  function retake() {
    rawFrameRef.current = null
    setHasRawFrame(false)
    onPhotoChange(null)
    onGeoChange(null)
    setPlaceLabel(null)
    setGeoError(null)
    setGeoPending(false)
  }

  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium text-slate-800">POD geo-tagged photo</p>
      <p className="text-xs text-slate-600">
        One proof: photograph the store front and stamp location on the same image. Signature unlocks after this is ready.
      </p>

      {!photo ? (
        <div className="grid gap-2">
          <video
            ref={videoRef}
            aria-label="Store delivery camera"
            className="max-h-56 w-full rounded-lg bg-slate-900 object-cover"
            playsInline
            muted
            autoPlay
          />
          <Button type="button" size="sm" disabled={disabled || !cameraReady} onClick={() => void takePhoto()}>
            Take photo
          </Button>
        </div>
      ) : (
        <div className="grid gap-2">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Store delivery preview"
              className="max-h-56 w-full rounded-lg bg-slate-50 object-contain"
            />
          ) : null}
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={retake}>
            Retake photo
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {photo ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || geoPending || !hasRawFrame}
            onClick={() => void locateAndStamp()}
          >
            {geoPending ? "Stamping location…" : "Refresh geo tag"}
          </Button>
        ) : null}
        {geoPending ? (
          <p className="text-xs text-slate-600" aria-live="polite">
            Capturing location for the photo stamp…
          </p>
        ) : geo ? (
          <p className="text-xs text-slate-600" aria-live="polite">
            Stamped · {placeLabel?.title ?? `${geo.latitude.toFixed(5)}, ${geo.longitude.toFixed(5)}`}
          </p>
        ) : null}
      </div>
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

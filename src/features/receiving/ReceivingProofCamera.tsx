import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"

/**
 * Encode the captured frame as a JPEG File for the receiving-proof upload path.
 * Kept local so receiving does not depend on dispatch POD geo helpers.
 */
function canvasToJpegFile(canvas: HTMLCanvasElement, name: string) {
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not encode the receiving proof photo."))
          return
        }
        resolve(new File([blob], name, { type: "image/jpeg" }))
      },
      "image/jpeg",
      0.88,
    )
  })
}

/**
 * Live rear-camera capture for mandatory receiving proof.
 * Only opens when `open` is true (after Take a photo). Produces a JPEG File
 * for the same upload path as Choose a file.
 */
export function ReceivingProofCamera({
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
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [pendingPreview, setPendingPreview] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [encoding, setEncoding] = useState(false)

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
  }

  useEffect(() => {
    // Keep the stream off until the operator clicks Take a photo.
    if (!open || pendingPreview || disabled) {
      stopCamera()
      return
    }

    let cancelled = false
    setCameraError(null)

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("This device cannot open the camera. Use Choose a file instead.")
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
          setCameraError(
            "Allow camera access to photograph the goods, or use Choose a file.",
          )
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
      setCameraError(null)
      stopCamera()
    }
    // Only reset when the parent closes the camera panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional open-edge reset
  }, [open])

  useEffect(() => {
    return () => {
      if (pendingPreview) URL.revokeObjectURL(pendingPreview)
      stopCamera()
    }
  }, [pendingPreview])

  if (!open) return null

  async function takePhoto() {
    const video = videoRef.current
    if (!video || video.videoWidth === 0) return

    setEncoding(true)
    setCameraError(null)
    try {
      const canvas = document.createElement("canvas")
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        setCameraError("Could not capture from the camera.")
        return
      }
      ctx.drawImage(video, 0, 0)
      const file = await canvasToJpegFile(
        canvas,
        `receiving-proof-${Date.now()}.jpg`,
      )
      stopCamera()
      const url = URL.createObjectURL(file)
      setPendingFile(file)
      setPendingPreview(url)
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
  }

  function attachPhoto() {
    if (!pendingFile) return
    const file = pendingFile
    clearPending()
    onCapture(file)
    onClose()
  }

  function cancelCamera() {
    clearPending()
    stopCamera()
    onClose()
  }

  return (
    <div className="grid gap-2 rounded-xl bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Camera</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={cancelCamera}
        >
          Close
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Photograph the received goods. Confirm the frame before it uploads as proof.
      </p>

      {!pendingPreview ? (
        <div className="grid gap-2">
          <video
            ref={videoRef}
            aria-label="Receiving proof camera"
            className="max-h-56 w-full rounded-lg bg-slate-900 object-cover"
            playsInline
            muted
            autoPlay
          />
          <Button
            type="button"
            size="sm"
            disabled={disabled || !cameraReady || encoding}
            onClick={() => void takePhoto()}
          >
            {encoding ? "Capturing…" : "Capture"}
          </Button>
        </div>
      ) : (
        <div className="grid gap-2">
          <img
            src={pendingPreview}
            alt="Receiving proof preview"
            className="max-h-56 w-full rounded-lg bg-muted object-contain"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={attachPhoto}
            >
              Use this photo
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={retake}
            >
              Retake
            </Button>
          </div>
        </div>
      )}

      {cameraError ? (
        <p role="alert" className="text-sm text-destructive">
          {cameraError}
        </p>
      ) : null}
    </div>
  )
}

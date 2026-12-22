/**
 * Lets the signed-in person drag and zoom a chosen photo so the face sits in
 * the center of the profile circle before the picture is saved.
 */
import { useEffect, useRef, useState, type PointerEvent } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  PROFILE_CROP_VIEW,
  centeredPhotoOffset,
  clampPhotoOffset,
  cropProfilePhoto,
  drawnSize,
} from "@/lib/employees/photo-crop"

export function ProfilePhotoCropDialog({
  file,
  open,
  saving,
  onOpenChange,
  onConfirm,
}: {
  file: File | null
  open: boolean
  saving: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (file: File) => void
}) {
  const imageRef = useRef<HTMLImageElement>(null)
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(
    null,
  )
  const [sourceUrl, setSourceUrl] = useState<string | null>(null)
  const [natural, setNatural] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ offsetX: 0, offsetY: 0 })
  const [preparing, setPreparing] = useState(false)

  useEffect(() => {
    if (!file) {
      setSourceUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setSourceUrl(url)
    setZoom(1)
    setNatural({ width: 0, height: 0 })
    return () => URL.revokeObjectURL(url)
  }, [file])

  function placeCentered(width: number, height: number, nextZoom: number) {
    setOffset(centeredPhotoOffset(width, height, PROFILE_CROP_VIEW, nextZoom))
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!natural.width) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.offsetX,
      originY: offset.offsetY,
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId || !natural.width) return
    const drawn = drawnSize({
      naturalWidth: natural.width,
      naturalHeight: natural.height,
      view: PROFILE_CROP_VIEW,
      zoom,
    })
    setOffset(
      clampPhotoOffset(
        drag.originX + (event.clientX - drag.startX),
        drag.originY + (event.clientY - drag.startY),
        drawn.width,
        drawn.height,
        PROFILE_CROP_VIEW,
      ),
    )
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null
  }

  function onZoom(nextZoom: number) {
    if (!natural.width) {
      setZoom(nextZoom)
      return
    }
    // Keep the current center of the frame under the same image point while zooming.
    const previous = drawnSize({
      naturalWidth: natural.width,
      naturalHeight: natural.height,
      view: PROFILE_CROP_VIEW,
      zoom,
    })
    const next = drawnSize({
      naturalWidth: natural.width,
      naturalHeight: natural.height,
      view: PROFILE_CROP_VIEW,
      zoom: nextZoom,
    })
    const centerX = (PROFILE_CROP_VIEW / 2 - offset.offsetX) / previous.scale
    const centerY = (PROFILE_CROP_VIEW / 2 - offset.offsetY) / previous.scale
    setZoom(nextZoom)
    setOffset(
      clampPhotoOffset(
        PROFILE_CROP_VIEW / 2 - centerX * next.scale,
        PROFILE_CROP_VIEW / 2 - centerY * next.scale,
        next.width,
        next.height,
        PROFILE_CROP_VIEW,
      ),
    )
  }

  async function saveCrop() {
    const image = imageRef.current
    if (!image || !natural.width) return
    setPreparing(true)
    try {
      const cropped = await cropProfilePhoto(image, {
        naturalWidth: natural.width,
        naturalHeight: natural.height,
        view: PROFILE_CROP_VIEW,
        zoom,
        offsetX: offset.offsetX,
        offsetY: offset.offsetY,
      })
      onConfirm(cropped)
    } finally {
      setPreparing(false)
    }
  }

  const drawn = natural.width
    ? drawnSize({
        naturalWidth: natural.width,
        naturalHeight: natural.height,
        view: PROFILE_CROP_VIEW,
        zoom,
      })
    : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Position photo</DialogTitle>
          <DialogDescription>
            Drag the picture left, right, up, or down to center the face, then save. The circle is what Profile shows.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4">
          <div
            className="relative touch-none overflow-hidden rounded-full bg-slate-100 ring-1 ring-slate-200"
            style={{ width: PROFILE_CROP_VIEW, height: PROFILE_CROP_VIEW, cursor: "grab" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {sourceUrl ? (
              <img
                ref={imageRef}
                src={sourceUrl}
                alt=""
                draggable={false}
                className="absolute max-w-none select-none"
                style={
                  drawn
                    ? {
                        width: drawn.width,
                        height: drawn.height,
                        transform: `translate(${offset.offsetX}px, ${offset.offsetY}px)`,
                      }
                    : { opacity: 0 }
                }
                onLoad={(event) => {
                  const image = event.currentTarget
                  setNatural({ width: image.naturalWidth, height: image.naturalHeight })
                  placeCentered(image.naturalWidth, image.naturalHeight, 1)
                }}
              />
            ) : null}
          </div>

          <label className="grid w-full gap-1.5 text-sm font-medium text-slate-700">
            <span>Zoom</span>
            <input
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              aria-label="Photo zoom"
              onChange={(event) => onZoom(Number(event.target.value))}
            />
          </label>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={!natural.width || saving || preparing}
            onClick={() => {
              setZoom(1)
              placeCentered(natural.width, natural.height, 1)
            }}
          >
            Center
          </Button>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!natural.width || saving || preparing}
            onClick={() => void saveCrop()}
          >
            {saving || preparing ? "Saving…" : "Save photo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

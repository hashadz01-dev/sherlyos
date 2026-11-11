import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"

type Point = { x: number; y: number }
type Stroke = Point[]

/**
 * Shop-owner digital signature (docseal). Drawing stays local until Save;
 * Save commits the PNG and shows an explicit Saved confirmation.
 */
export function DocSealPad({
  disabled,
  onSignatureChange,
}: {
  disabled?: boolean
  onSignatureChange: (file: File | null) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)
  const strokesRef = useRef<Stroke[]>([])
  const activeRef = useRef<Stroke>([])
  const [strokeCount, setStrokeCount] = useState(0)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  function ensureCanvasSize() {
    const canvas = canvasRef.current
    if (!canvas) return null
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    const ratio = window.devicePixelRatio || 1
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (width === 0 || height === 0) return null
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      canvas.width = Math.floor(width * ratio)
      canvas.height = Math.floor(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    return { canvas, ctx, width, height }
  }

  function redraw() {
    const sized = ensureCanvasSize()
    if (!sized) return
    const { ctx, width, height } = sized
    ctx.clearRect(0, 0, width, height)
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.strokeStyle = "#1d4ed8"
    ctx.lineWidth = 2.5
    const all = [...strokesRef.current, activeRef.current]
    for (const stroke of all) {
      if (stroke.length === 0) continue
      ctx.beginPath()
      ctx.moveTo(stroke[0].x, stroke[0].y)
      for (let index = 1; index < stroke.length; index += 1) {
        ctx.lineTo(stroke[index].x, stroke[index].y)
      }
      ctx.stroke()
    }
  }

  useEffect(() => {
    redraw()
    function onResize() {
      redraw()
    }
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  function pointFromPointer(clientX: number, clientY: number): Point | null {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    }
  }

  function clear() {
    strokesRef.current = []
    activeRef.current = []
    setStrokeCount(0)
    setSaved(false)
    setSaveError(null)
    redraw()
    onSignatureChange(null)
  }

  function undo() {
    strokesRef.current = strokesRef.current.slice(0, -1)
    activeRef.current = []
    setStrokeCount(strokesRef.current.length)
    setSaved(false)
    setSaveError(null)
    redraw()
    onSignatureChange(null)
  }

  function finishStroke() {
    if (!drawing.current) return
    drawing.current = false
    if (activeRef.current.length === 0) return
    strokesRef.current = [...strokesRef.current, activeRef.current]
    activeRef.current = []
    setStrokeCount(strokesRef.current.length)
    // New ink invalidates the previous Save until the driver confirms again.
    setSaved(false)
    setSaveError(null)
    onSignatureChange(null)
    redraw()
  }

  function saveSignature() {
    const canvas = canvasRef.current
    if (!canvas || strokesRef.current.length === 0) {
      setSaveError("Draw a signature before saving.")
      setSaved(false)
      onSignatureChange(null)
      return
    }
    setSaveError(null)
    canvas.toBlob((blob) => {
      if (!blob) {
        setSaveError("Could not save the signature. Try again.")
        setSaved(false)
        onSignatureChange(null)
        return
      }
      onSignatureChange(new File([blob], "shop-owner-signature.png", { type: "image/png" }))
      setSaved(true)
    }, "image/png")
  }

  return (
    <div className="grid gap-2">
      <p className="text-center text-sm font-semibold text-slate-800">Sign Here</p>
      {disabled ? (
        <p className="text-center text-xs text-slate-600">
          Complete the POD geo-tagged photo first, then the shop owner can sign.
        </p>
      ) : null}
      <canvas
        ref={canvasRef}
        aria-label="Shop owner signature pad"
        className="h-44 w-full touch-none rounded-md border-2 border-emerald-600 bg-white"
        onPointerDown={(event) => {
          if (disabled) return
          const point = pointFromPointer(event.clientX, event.clientY)
          if (!point) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drawing.current = true
          activeRef.current = [point]
          redraw()
        }}
        onPointerMove={(event) => {
          if (!drawing.current || disabled) return
          const point = pointFromPointer(event.clientX, event.clientY)
          if (!point) return
          activeRef.current = [...activeRef.current, point]
          redraw()
        }}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
      />
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="destructive" size="sm" disabled={disabled} onClick={clear}>
          Clear
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-sky-400 text-sky-700"
          disabled={disabled || strokeCount === 0}
          onClick={undo}
        >
          Undo
        </Button>
        <Button
          type="button"
          size="sm"
          className={
            saved
              ? "bg-emerald-800 text-white hover:bg-emerald-900"
              : "bg-emerald-700 text-white hover:bg-emerald-800"
          }
          disabled={disabled || strokeCount === 0}
          onClick={saveSignature}
          aria-label={saved ? "Signature saved" : "Save signature"}
        >
          {saved ? "Saved" : "Save"}
        </Button>
      </div>
      {saved ? (
        <p className="text-center text-sm font-medium text-emerald-700" aria-live="polite">
          Signature saved
        </p>
      ) : strokeCount > 0 ? (
        <p className="text-center text-xs text-slate-600" aria-live="polite">
          Tap Save to confirm the shop-owner signature.
        </p>
      ) : null}
      {saveError ? (
        <p role="alert" className="text-center text-sm text-destructive">
          {saveError}
        </p>
      ) : null}
    </div>
  )
}

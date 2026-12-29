/**
 * The bill is drawn at A4 width. On screen the workspace is narrower, so scale
 * the sheet to fit. Print keeps the full page size.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"

export function BillSheetFit({ children }: { children: ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState({ scale: 1, height: 0 })

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || typeof ResizeObserver === "undefined") return

    const measure = () => {
      if (window.matchMedia("print").matches) {
        setFit({ scale: 1, height: 0 })
        return
      }
      const article = frame.querySelector<HTMLElement>("article")
      if (!article?.offsetWidth || !frame.clientWidth) return
      const scale = Math.min(1, frame.clientWidth / article.offsetWidth)
      setFit({ scale, height: article.offsetHeight * scale })
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    const article = frame.querySelector("article")
    if (article) observer.observe(article)
    window.addEventListener("beforeprint", measure)
    window.addEventListener("afterprint", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("beforeprint", measure)
      window.removeEventListener("afterprint", measure)
    }
  }, [])

  return (
    <div
      ref={frameRef}
      className="bill-sheet-fit overflow-hidden print:h-auto print:overflow-visible"
      style={fit.height ? { height: fit.height } : undefined}
    >
      <div
        className="origin-top-left print:!transform-none"
        style={{ transform: `scale(${fit.scale})`, width: "210mm" }}
      >
        {children}
      </div>
    </div>
  )
}

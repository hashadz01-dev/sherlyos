/**
 * Sandboxed frame for one message body. It grows to fit the mail, so the page scrolls instead of a box inside it.
 * The sandbox has no allow-scripts, so mail code never runs. allow-same-origin only lets this screen read the
 * frame's height, which the mail cannot use to act on the page.
 *
 * Sizing never depends on a single event. The frame starts tall, so nothing is cut off before it is measured,
 * is measured by polling and by the frame's load event, and is then followed by a ResizeObserver.
 * If it is ever too short, the frame scrolls instead of hiding the rest of the mail.
 */
import { useEffect, useRef, useState } from "react"

/** Shortest frame once measured, so a one-line mail still shows as a card. */
const MIN_HEIGHT = 120
/** Height shown until the mail has been measured, tall enough that nothing is cut off meanwhile. */
const PENDING_HEIGHT = "70vh"
/** Poll often at first, since slow images or fonts can delay the frame's load event. */
const POLL_INTERVAL_MS = 250
/** After this the ResizeObserver and load event are enough. */
const POLL_LIMIT_MS = 30_000

/**
 * Height of the mail's content in px, or null if the document is not ready.
 * The frame CSS sets html and body to auto height, so their boxes follow the content.
 */
function measureContent(doc: Document) {
  const root = doc.documentElement
  const body = doc.body
  if (!body) return null

  let height = Math.max(
    root.getBoundingClientRect().height,
    body.getBoundingClientRect().height,
    body.scrollHeight,
  )
  // scrollHeight is never below the viewport, so it only counts when the content really overflows it.
  const viewport = doc.defaultView?.innerHeight ?? 0
  if (root.scrollHeight > viewport) height = Math.max(height, root.scrollHeight)
  return Math.ceil(height)
}

type MailFrameProps = {
  /** Accessible name for the frame. */
  title: string
  /** Full HTML document built by buildMailFrameDocument. */
  srcDoc: string
}

export function MailFrame({ title, srcDoc }: MailFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  // null until the mail has been measured.
  const [height, setHeight] = useState<number | null>(null)

  useEffect(() => {
    const frame = frameRef.current
    let observed: Document | null = null
    let observer: ResizeObserver | null = null
    const startedAt = Date.now()

    const measure = () => {
      const doc = frame?.contentDocument
      // The empty placeholder document is not the mail yet.
      if (!doc || doc.location.href === "about:blank") return
      const content = measureContent(doc)
      if (content === null) return

      setHeight(Math.max(content, MIN_HEIGHT))

      // Follow later changes, such as images and web fonts arriving, once per loaded document.
      if (observed !== doc) {
        observer?.disconnect()
        observed = doc
        observer = new ResizeObserver(measure)
        observer.observe(doc.documentElement)
        if (doc.body) observer.observe(doc.body)
      }
    }

    const timer = window.setInterval(() => {
      measure()
      if (Date.now() - startedAt > POLL_LIMIT_MS) window.clearInterval(timer)
    }, POLL_INTERVAL_MS)
    frame?.addEventListener("load", measure)
    measure()

    return () => {
      window.clearInterval(timer)
      frame?.removeEventListener("load", measure)
      observer?.disconnect()
    }
  }, [srcDoc])

  return (
    <iframe
      ref={frameRef}
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height: height ?? PENDING_HEIGHT }}
      className="block w-full border-0 bg-white"
    />
  )
}

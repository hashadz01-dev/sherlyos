/**
 * Scroll `item` inside `scroller` only when it sits outside that box.
 * `Element.scrollIntoView` walks every overflow ancestor, which yanked the
 * sidebar and the help contents back to the top on nested route changes.
 */
export function scrollNearestIn(scroller: HTMLElement, item: HTMLElement) {
  const box = scroller.getBoundingClientRect()
  const rect = item.getBoundingClientRect()
  // jsdom reports an empty box; skip so unit tests do not invent a scroll.
  if (rect.width === 0 && rect.height === 0) return
  if (rect.top < box.top) {
    scroller.scrollTop += rect.top - box.top
    return
  }
  if (rect.bottom > box.bottom) {
    scroller.scrollTop += rect.bottom - box.bottom
  }
}

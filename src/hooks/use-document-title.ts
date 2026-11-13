import { useLayoutEffect } from "react"

const DESCRIPTION_SELECTOR = 'meta[name="description"]'

/** Fixed browser-tab brand — page names stay in-app, not in the tab title. */
const APP_TAB_TITLE = "SherlysOS"

/**
 * Keeps the browser tab titled "SherlysOS" on every screen.
 * Optional `description` still updates the meta description when provided.
 * The `title` argument is accepted for call-site compatibility but is not
 * written to `document.title`.
 */
export function useDocumentTitle(_title: string, description?: string) {
  useLayoutEffect(() => {
    document.title = APP_TAB_TITLE
    if (!description) return

    const meta = document.querySelector(DESCRIPTION_SELECTOR)
    if (!meta) return

    const previous = meta.getAttribute("content")
    meta.setAttribute("content", description)
    return () => {
      if (previous) meta.setAttribute("content", previous)
    }
  }, [description])
}

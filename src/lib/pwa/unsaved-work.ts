/**
 * Lightweight registry so PWA reload can warn before discarding in-progress forms.
 * Auth/session storage is untouched; this only tracks UI dirty state.
 *
 * Cross-tab: skipWaiting reloads every controlled client. Before activating a
 * waiting worker we poll peer tabs via BroadcastChannel so a clean tab cannot
 * silently wipe another tab's draft.
 */

const unsavedKeys = new Set<string>()

/** BroadcastChannel name shared by all SherlysOS clients on this origin. */
export const PWA_UNSAVED_CHANNEL = "sherlys-pwa-unsaved"

/** Window event to reopen the update dialog (Settings Check, peer dirty tabs). */
export const PWA_SHOW_UPDATE_EVENT = "sherlys:pwa-show-update"

type UnsavedQueryMessage = { type: "unsaved-query"; requestId: string }
type UnsavedStatusMessage = {
  type: "unsaved-status"
  requestId: string
  dirty: boolean
}
type ShowUpdatePromptMessage = { type: "show-update-prompt" }
type PeerMessage = UnsavedQueryMessage | UnsavedStatusMessage | ShowUpdatePromptMessage

/**
 * Mark a form or editor as having unsaved work.
 * Returns a disposer that clears the mark (call from effect cleanup or after save).
 */
export function registerUnsavedWork(key: string): () => void {
  unsavedKeys.add(key)
  console.info("[pwa] unsaved work registered", key)
  return () => {
    unsavedKeys.delete(key)
    console.info("[pwa] unsaved work cleared", key)
  }
}

/** True when any registered editor still has unsaved changes in this tab. */
export function hasUnsavedWork(): boolean {
  return unsavedKeys.size > 0
}

/** Test helper: drop every registered key. */
export function clearUnsavedWorkForTests(): void {
  unsavedKeys.clear()
}

/**
 * Ask the operator before a reload that would drop draft form state in this tab.
 * Returns true when it is safe to proceed (no unsaved work, or user confirmed).
 */
export function confirmReloadDespiteUnsavedWork(): boolean {
  if (!hasUnsavedWork()) return true
  console.warn("[pwa] update would discard unsaved work; confirming with user")
  return window.confirm(
    "You have unsaved changes. Updating reloads SherlysOS and may discard them. Continue?",
  )
}

/** Ask the UI layer to show the update dialog again. */
export function requestShowUpdateDialog(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(PWA_SHOW_UPDATE_EVENT))
}

/** Tell peer tabs to surface the update prompt (e.g. they hold unsaved drafts). */
export function notifyPeersShowUpdatePrompt(): void {
  if (typeof BroadcastChannel === "undefined") return
  const channel = new BroadcastChannel(PWA_UNSAVED_CHANNEL)
  const message: ShowUpdatePromptMessage = { type: "show-update-prompt" }
  channel.postMessage(message)
  channel.close()
}

/**
 * Answer peer reload votes and forward show-prompt requests to the local dialog.
 * Mount once per app shell (PwaUpdateDialog).
 */
export function startUnsavedWorkPeerListener(): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined

  const channel = new BroadcastChannel(PWA_UNSAVED_CHANNEL)
  channel.onmessage = (event: MessageEvent<PeerMessage>) => {
    const data = event.data
    if (!data || typeof data !== "object") return

    if (data.type === "unsaved-query") {
      const reply: UnsavedStatusMessage = {
        type: "unsaved-status",
        requestId: data.requestId,
        dirty: hasUnsavedWork(),
      }
      channel.postMessage(reply)
      return
    }

    if (data.type === "show-update-prompt") {
      requestShowUpdateDialog()
    }
  }

  return () => {
    channel.close()
  }
}

/**
 * Returns false when this tab (unless ignored) or any peer tab reports unsaved work.
 * Peers that never answer within the timeout are treated as clean — they may be
 * background pages without the listener; dirty tabs that do run SherlysOS will reply.
 */
export async function allTabsAllowReload(options?: {
  ignoreLocal?: boolean
  timeoutMs?: number
}): Promise<boolean> {
  if (!options?.ignoreLocal && hasUnsavedWork()) return false
  if (typeof BroadcastChannel === "undefined") return true

  const timeoutMs = options?.timeoutMs ?? 500
  const requestId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `pwa-${Date.now()}`

  return new Promise((resolve) => {
    const channel = new BroadcastChannel(PWA_UNSAVED_CHANNEL)
    let blocked = false

    channel.onmessage = (event: MessageEvent<PeerMessage>) => {
      const data = event.data
      if (!data || data.type !== "unsaved-status" || data.requestId !== requestId) return
      if (data.dirty) {
        blocked = true
        console.warn("[pwa] peer tab reported unsaved work; blocking reload")
      }
    }

    const query: UnsavedQueryMessage = { type: "unsaved-query", requestId }
    channel.postMessage(query)

    window.setTimeout(() => {
      channel.close()
      resolve(!blocked)
    }, timeoutMs)
  })
}

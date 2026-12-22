import { useEffect, useRef, useState } from "react"
import { useRegisterSW } from "virtual:pwa-register/react"
import { RefreshCw } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"
import { isSherlysPwaInstalled } from "@/lib/pwa/install"
import {
  ensureWaitingServiceWorker,
  probeServiceWorkerUpdate,
} from "@/lib/pwa/updates"
import {
  allTabsAllowReload,
  hasUnsavedWork,
  notifyPeersShowUpdatePrompt,
  PWA_SHOW_UPDATE_EVENT,
  startUnsavedWorkPeerListener,
} from "@/lib/pwa/unsaved-work"
import { notify } from "@/lib/utilities/notify"

/** How often to ask the browser if a newer service worker was deployed. */
const SW_UPDATE_INTERVAL_MS = 5 * 60 * 1000

/**
 * Installed PWA (or any session with unsaved work / peer drafts): prompt before reload.
 * Normal browser tab with all tabs clean: apply the waiting worker quietly.
 * Auth sessions survive reload via Supabase client storage — we do not clear it.
 */
export function PwaUpdateDialog() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null)
  const swScriptUrlRef = useRef<string | null>(null)
  const runningAsInstalledApp = isSherlysPwaInstalled()
  const [applying, setApplying] = useState(false)
  // Browser quiet-apply is suppressed when a draft would be lost — show the dialog instead.
  const [forcePrompt, setForcePrompt] = useState(false)
  // Second step of the same app dialog. A native confirm would sit outside the UI.
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(swScriptUrl, registration) {
      console.info("[pwa] service worker registered", swScriptUrl)
      swScriptUrlRef.current = swScriptUrl
      registrationRef.current = registration ?? null
    },
    onOfflineReady() {
      console.info("[pwa] app shell cached; ready for offline launch")
    },
    onRegisterError(error) {
      console.error("[pwa] service worker registration failed", error)
    },
  })

  useEffect(() => startUnsavedWorkPeerListener(), [])

  useEffect(() => {
    // Settings Check and peer tabs can request the dialog when a worker is waiting.
    const onShow = () => {
      const waiting = registrationRef.current?.waiting
      if (!waiting) return
      console.info("[pwa] reopening update dialog on request")
      setForcePrompt(true)
      setNeedRefresh(true)
    }
    window.addEventListener(PWA_SHOW_UPDATE_EVENT, onShow)
    return () => window.removeEventListener(PWA_SHOW_UPDATE_EVENT, onShow)
  }, [setNeedRefresh])

  useEffect(() => {
    // Catch deploys while a tab/app stays open, returns to the foreground, or comes online.
    const checkForUpdate = () => {
      const registration = registrationRef.current
      if (!registration) return
      void probeServiceWorkerUpdate(registration, swScriptUrlRef.current)
    }

    const intervalId = window.setInterval(checkForUpdate, SW_UPDATE_INTERVAL_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") checkForUpdate()
    }
    const onPageShow = (event: PageTransitionEvent) => {
      // bfcache restores skip a normal load; re-check when the page is shown again.
      if (event.persisted) checkForUpdate()
    }
    const onFocus = () => checkForUpdate()
    const onOnline = () => checkForUpdate()

    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("pageshow", onPageShow)
    window.addEventListener("focus", onFocus)
    window.addEventListener("online", onOnline)

    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("pageshow", onPageShow)
      window.removeEventListener("focus", onFocus)
      window.removeEventListener("online", onOnline)
    }
  }, [])

  useEffect(() => {
    if (!needRefresh) {
      setForcePrompt(false)
      return
    }

    // Installed shell always gets an explicit confirm.
    if (runningAsInstalledApp) return

    // Dev HMR + SW churn would reload the page constantly; skip quiet apply there.
    if (import.meta.env.DEV) {
      setNeedRefresh(false)
      return
    }

    let cancelled = false

    void (async () => {
      // skipWaiting reloads every controlled client — poll peers before quiet apply.
      const peersAllow = await allTabsAllowReload()
      if (cancelled) return

      if (!peersAllow || hasUnsavedWork()) {
        console.info(
          "[pwa] browser session: update ready but unsaved work requires a prompt",
        )
        setForcePrompt(true)
        notifyPeersShowUpdatePrompt()
        return
      }

      console.info("[pwa] browser session: applying waiting service worker quietly")
      await updateServiceWorker(true)
      if (!cancelled) setNeedRefresh(false)
    })()

    return () => {
      cancelled = true
    }
  }, [needRefresh, runningAsInstalledApp, setNeedRefresh, updateServiceWorker])

  function handleLater() {
    setNeedRefresh(false)
    setForcePrompt(false)
    setApplying(false)
    setConfirmDiscard(false)
  }

  async function handleUpdate(discardConfirmed = false) {
    if (applying) return

    // Ask inside the app dialog before a reload that would drop this tab's draft.
    if (hasUnsavedWork() && !discardConfirmed) {
      console.info("[pwa] update would discard unsaved work; asking in the app dialog")
      setConfirmDiscard(true)
      return
    }

    setApplying(true)

    try {

      // Other tabs also reload on skipWaiting — block if any peer still has drafts.
      const peersAllow = await allTabsAllowReload({ ignoreLocal: true })
      if (!peersAllow) {
        console.warn("[pwa] update blocked; peer tab has unsaved work")
        notify.info(
          "Another open SherlysOS tab has unsaved work. Save or close it, then try Update Now again.",
        )
        notifyPeersShowUpdatePrompt()
        setConfirmDiscard(false)
        setApplying(false)
        return
      }

      let registration = registrationRef.current
      if (!registration && "serviceWorker" in navigator) {
        registration = (await navigator.serviceWorker.getRegistration()) ?? null
        registrationRef.current = registration
      }

      if (!registration) {
        console.warn("[pwa] Update Now pressed but no service worker registration exists")
        notify.info("The new version is not ready yet. Try again in a moment.")
        setApplying(false)
        return
      }

      const waiting = await ensureWaitingServiceWorker(
        registration,
        swScriptUrlRef.current,
      )

      if (!waiting && !registration.waiting) {
        console.warn("[pwa] Update Now pressed but no waiting service worker is ready")
        notify.info(
          "The new version is still downloading. Try Update Now again shortly.",
        )
        setApplying(false)
        return
      }

      // Posts SKIP_WAITING; vite-plugin-pwa reloads once the new worker controls the page.
      // Precache revisioning + cleanupOutdatedCaches then serve fresh JS/CSS/assets.
      console.info("[pwa] activating waiting service worker")
      await updateServiceWorker(true)
    } catch (error) {
      console.error("[pwa] failed to activate waiting service worker", error)
      notify.error("SherlysOS could not apply the update. Please try again.")
      setApplying(false)
    }
  }

  const shouldShowPrompt = runningAsInstalledApp || forcePrompt
  if (!shouldShowPrompt) return null

  return (
    <AppModal
      open={needRefresh}
      onOpenChange={(open) => {
        if (!open) handleLater()
      }}
      title={
        confirmDiscard ? "Discard unsaved changes?" : "SherlysOS Update Available"
      }
      description={
        confirmDiscard
          ? "You have unsaved changes. Updating reloads SherlysOS and discards them."
          : "A new version is ready with the latest features, improvements, and fixes. Update now for the best SherlysOS experience."
      }
      contentClassName="sm:max-w-md"
      footer={
        confirmDiscard ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={applying}
              onClick={() => setConfirmDiscard(false)}
            >
              Keep editing
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={applying}
              onClick={() => {
                void handleUpdate(true)
              }}
            >
              {applying ? "Updating…" : "Update anyway"}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={applying} onClick={handleLater}>
              Later
            </Button>
            <Button
              type="button"
              disabled={applying}
              onClick={() => {
                void handleUpdate()
              }}
            >
              <RefreshCw className={applying ? "animate-spin" : undefined} />
              {applying ? "Updating…" : "Update Now"}
            </Button>
          </>
        )
      }
    />
  )
}

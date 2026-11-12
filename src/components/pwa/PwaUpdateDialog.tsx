import { useEffect, useRef } from "react"
import { useRegisterSW } from "virtual:pwa-register/react"
import { RefreshCw } from "lucide-react"
import { AppModal } from "@/components/shared/AppModal"
import { Button } from "@/components/ui/button"

/** How often to ask the browser if a newer service worker was deployed. */
const SW_UPDATE_INTERVAL_MS = 5 * 60 * 1000

/**
 * Shows an "app update" dialog when a new production build is waiting.
 * Update reloads into the new shell; Later dismisses until the next check.
 */
export function PwaUpdateDialog() {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null)

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(swScriptUrl, registration) {
      console.info("[pwa] service worker registered", swScriptUrl)
      registrationRef.current = registration ?? null
    },
    onOfflineReady() {
      console.info("[pwa] app shell cached; ready for offline launch")
    },
    onRegisterError(error) {
      console.error("[pwa] service worker registration failed", error)
    },
  })

  useEffect(() => {
    // Catch deploys while a tab stays open (ops desks leave SherlysOS running).
    const checkForUpdate = () => {
      void registrationRef.current?.update()
    }

    const intervalId = window.setInterval(checkForUpdate, SW_UPDATE_INTERVAL_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") checkForUpdate()
    }
    document.addEventListener("visibilitychange", onVisible)

    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  function handleLater() {
    setNeedRefresh(false)
  }

  function handleUpdate() {
    console.info("[pwa] applying waiting service worker")
    void updateServiceWorker(true)
  }

  return (
    <AppModal
      open={needRefresh}
      onOpenChange={(open) => {
        if (!open) handleLater()
      }}
      title="SherlysOS update available"
      description="A new version was deployed. Update now to load the latest screens and fixes. If the home-screen icon looks outdated, remove SherlysOS and install it again."
      contentClassName="sm:max-w-md"
      footer={
        <>
          <Button type="button" variant="outline" onClick={handleLater}>
            Later
          </Button>
          <Button type="button" onClick={handleUpdate}>
            <RefreshCw />
            Update now
          </Button>
        </>
      }
    />
  )
}
import { useEffect, useState } from "react"
import { Download, Share, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  clearInstallPromptDismiss,
  dismissInstallPrompt,
  isInstallPromptDismissed,
  isIosSafariInstallPath,
  isSherlysPwaInstalled,
  type BeforeInstallPromptEvent,
} from "@/lib/pwa/install"

type PromptMode = "chrome" | "ios" | null

/**
 * Bottom install snackbar: captures beforeinstallprompt on Chromium, and on
 * iOS Safari shows Share → Add to Home Screen guidance.
 */
export function InstallPromptBanner() {
  const [mode, setMode] = useState<PromptMode>(null)
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [installing, setInstalling] = useState(false)

  useEffect(() => {
    if (isSherlysPwaInstalled() || isInstallPromptDismissed()) return

    // iOS has no beforeinstallprompt; surface a manual home-screen tip instead.
    if (isIosSafariInstallPath()) {
      setMode("ios")
      return
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      const promptEvent = event as BeforeInstallPromptEvent
      setDeferredPrompt(promptEvent)
      setMode("chrome")
      console.info("[pwa] install prompt available")
    }

    const onInstalled = () => {
      clearInstallPromptDismiss()
      setDeferredPrompt(null)
      setMode(null)
      console.info("[pwa] app installed")
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstall)
    window.addEventListener("appinstalled", onInstalled)
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall)
      window.removeEventListener("appinstalled", onInstalled)
    }
  }, [])

  if (!mode) return null

  async function handleInstall() {
    if (!deferredPrompt) return
    setInstalling(true)
    try {
      await deferredPrompt.prompt()
      const { outcome } = await deferredPrompt.userChoice
      console.info("[pwa] install choice", outcome)
      if (outcome === "accepted") {
        setMode(null)
      } else {
        dismissInstallPrompt()
        setMode(null)
      }
    } catch (error) {
      console.error("[pwa] install prompt failed", error)
    } finally {
      setDeferredPrompt(null)
      setInstalling(false)
    }
  }

  function handleDismiss() {
    dismissInstallPrompt()
    setMode(null)
    setDeferredPrompt(null)
  }

  return (
    <div
      role="dialog"
      aria-label="Install SherlysOS"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="pointer-events-auto flex w-full max-w-lg items-center gap-3 rounded-2xl border border-white/10 bg-[#121a28] px-3 py-3 text-[#e8eef6] shadow-[0_12px_40px_rgba(0,0,0,0.45)]">
        <div
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#1b3358] text-[#7ec8ff]"
          aria-hidden
        >
          {mode === "ios" ? <Share className="size-5" /> : <Download className="size-5" />}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold tracking-tight">Install SherlysOS</p>
          <p className="mt-0.5 text-xs leading-snug text-[#a8b7cc]">
            {mode === "ios"
              ? "Tap Share, then Add to Home Screen."
              : "Add to your home screen for quick access."}
          </p>
        </div>

        {mode === "chrome" ? (
          <Button
            type="button"
            size="sm"
            className="shrink-0 bg-[#2f6fe0] px-3 text-white hover:bg-[#2f6fe0]/90"
            disabled={installing || !deferredPrompt}
            onClick={() => {
              void handleInstall()
            }}
          >
            {installing ? "…" : "Install"}
          </Button>
        ) : null}

        <button
          type="button"
          aria-label="Dismiss install prompt"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[#a8b7cc] transition hover:bg-white/5 hover:text-white"
          onClick={handleDismiss}
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  )
}
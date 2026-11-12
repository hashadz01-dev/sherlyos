import { registerSW } from "virtual:pwa-register"

/**
 * Registers the generated service worker so the shell can install and stay current.
 * Auto-update claims clients immediately; reload happens when a new SW takes control.
 */
export function registerSherlysPwa(): void {
  registerSW({
    immediate: true,
    onRegisteredSW(swScriptUrl) {
      // Visible in DevTools Application > Service Workers while validating install.
      console.info("[pwa] service worker registered", swScriptUrl)
    },
    onOfflineReady() {
      console.info("[pwa] app shell cached; ready for offline launch")
    },
    onRegisterError(error) {
      console.error("[pwa] service worker registration failed", error)
    },
  })
}

/** localStorage key so dismissed install banners do not nag every visit. */
export const PWA_INSTALL_DISMISS_KEY = "sherlysos.pwa.install-dismissed"

/** Re-show the banner after this many days if the user dismissed it. */
export const PWA_INSTALL_DISMISS_DAYS = 14

export type BeforeInstallPromptEvent = Event & {
  readonly platforms: string[]
  prompt: () => Promise<void>
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>
}

/** True when the app is already running as an installed home-screen shell. */
export function isSherlysPwaInstalled(): boolean {
  if (typeof window === "undefined") return false
  const standaloneMedia = window.matchMedia("(display-mode: standalone)").matches
  const iosStandalone =
    "standalone" in navigator &&
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  return standaloneMedia || iosStandalone
}

/** iOS Safari never fires beforeinstallprompt; users install via Share. */
export function isIosSafariInstallPath(): boolean {
  if (typeof navigator === "undefined") return false
  const ua = navigator.userAgent
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  const isWebkit = /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
  return isIos && isWebkit
}

export function isInstallPromptDismissed(): boolean {
  try {
    const raw = localStorage.getItem(PWA_INSTALL_DISMISS_KEY)
    if (!raw) return false
    const dismissedAt = Number(raw)
    if (!Number.isFinite(dismissedAt)) return false
    const ageMs = Date.now() - dismissedAt
    return ageMs < PWA_INSTALL_DISMISS_DAYS * 24 * 60 * 60 * 1000
  } catch {
    return false
  }
}

export function dismissInstallPrompt(): void {
  try {
    localStorage.setItem(PWA_INSTALL_DISMISS_KEY, String(Date.now()))
  } catch {
    // Private mode may block storage; banner still closes for this session.
  }
}

export function clearInstallPromptDismiss(): void {
  try {
    localStorage.removeItem(PWA_INSTALL_DISMISS_KEY)
  } catch {
    // Ignore storage failures.
  }
}
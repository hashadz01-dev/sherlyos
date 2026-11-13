/**
 * Service-worker update helpers for SherlysOS.
 * Reloads preserve Supabase Auth (localStorage/session); we never wipe storage here.
 */

export type AppUpdateCheckResult =
  | "unavailable"
  | "offline"
  | "current"
  | "available"
  | "installing"
  /** Probe fetch/update failed — must not be reported as "up to date". */
  | "check_failed"

/** Wait until a worker reaches one of the listed states (or errors out). */
export function waitForWorkerState(
  worker: ServiceWorker,
  states: ServiceWorkerState[],
  timeoutMs = 15_000,
): Promise<ServiceWorker | null> {
  if (states.includes(worker.state)) return Promise.resolve(worker)

  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      worker.removeEventListener("statechange", onChange)
      console.warn("[pwa] timed out waiting for service worker state", worker.state, states)
      resolve(null)
    }, timeoutMs)

    function onChange() {
      if (!states.includes(worker.state)) return
      window.clearTimeout(timer)
      worker.removeEventListener("statechange", onChange)
      resolve(worker)
    }

    worker.addEventListener("statechange", onChange)
  })
}

export type ProbeServiceWorkerResult = "updated" | "skipped" | "offline" | "failed"

/**
 * Probe the SW script with cache-busting headers, then ask the registration to update.
 * Matches the vite-plugin-pwa periodic-update guidance so CDNs/browsers do not serve a stale SW.
 * Returns an explicit result so callers never treat a failed probe as "up to date".
 */
export async function probeServiceWorkerUpdate(
  registration: ServiceWorkerRegistration,
  swScriptUrl?: string | null,
): Promise<ProbeServiceWorkerResult> {
  if (registration.installing) {
    console.info("[pwa] skip update probe; a worker is already installing")
    return "skipped"
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    console.info("[pwa] skip update probe while offline")
    return "offline"
  }

  if (swScriptUrl) {
    try {
      const response = await fetch(swScriptUrl, {
        cache: "no-store",
        headers: {
          cache: "no-store",
          "cache-control": "no-cache",
        },
      })
      if (response.status !== 200) {
        console.warn("[pwa] service worker script probe failed", response.status)
        return "failed"
      }
    } catch (error) {
      console.warn("[pwa] service worker script probe error", error)
      return "failed"
    }
  }

  try {
    console.info("[pwa] checking for service worker update")
    await registration.update()
    return "updated"
  } catch (error) {
    console.warn("[pwa] service worker registration.update failed", error)
    return "failed"
  }
}

/** Resolve whether a waiting/installing worker already exists after a check. */
export function readUpdateAvailability(
  registration: ServiceWorkerRegistration | null | undefined,
): AppUpdateCheckResult {
  if (!registration) return "unavailable"
  if (registration.waiting) return "available"
  if (registration.installing) return "installing"
  return "current"
}

/**
 * Ensure a waiting worker exists before skipWaiting.
 * If the new worker is still installing, wait for it; otherwise re-probe once.
 */
export async function ensureWaitingServiceWorker(
  registration: ServiceWorkerRegistration,
  swScriptUrl?: string | null,
): Promise<ServiceWorker | null> {
  if (registration.waiting) return registration.waiting

  if (registration.installing) {
    console.info("[pwa] waiting for installing service worker to finish")
    const installed = await waitForWorkerState(registration.installing, [
      "installed",
      "activating",
      "activated",
    ])
    return registration.waiting ?? installed
  }

  await probeServiceWorkerUpdate(registration, swScriptUrl)

  if (registration.waiting) return registration.waiting
  if (registration.installing) {
    const installed = await waitForWorkerState(registration.installing, [
      "installed",
      "activating",
      "activated",
    ])
    return registration.waiting ?? installed
  }

  return null
}

/** Manual "Check" from Settings: probe once and classify the outcome. */
export async function checkForAppUpdates(
  swScriptUrl?: string | null,
): Promise<AppUpdateCheckResult> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return "unavailable"
  }

  if (!navigator.onLine) return "offline"

  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration) return "unavailable"

  const before = readUpdateAvailability(registration)
  if (before === "available" || before === "installing") return before

  const probe = await probeServiceWorkerUpdate(registration, swScriptUrl)
  if (probe === "offline") return "offline"
  if (probe === "failed") return "check_failed"

  return readUpdateAvailability(registration)
}

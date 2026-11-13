import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  checkForAppUpdates,
  ensureWaitingServiceWorker,
  probeServiceWorkerUpdate,
  readUpdateAvailability,
  waitForWorkerState,
} from "@/lib/pwa/updates"
import {
  allTabsAllowReload,
  clearUnsavedWorkForTests,
  confirmReloadDespiteUnsavedWork,
  hasUnsavedWork,
  registerUnsavedWork,
} from "@/lib/pwa/unsaved-work"

describe("pwa unsaved-work registry", () => {
  afterEach(() => {
    clearUnsavedWorkForTests()
  })

  it("tracks registered keys until disposed", () => {
    expect(hasUnsavedWork()).toBe(false)
    const clear = registerUnsavedWork("draft-a")
    expect(hasUnsavedWork()).toBe(true)
    clear()
    expect(hasUnsavedWork()).toBe(false)
  })

  it("asks before reload only when unsaved work exists", () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false)
    expect(confirmReloadDespiteUnsavedWork()).toBe(true)
    expect(confirmSpy).not.toHaveBeenCalled()

    registerUnsavedWork("draft-b")
    expect(confirmReloadDespiteUnsavedWork()).toBe(false)
    expect(confirmSpy).toHaveBeenCalledOnce()
    confirmSpy.mockRestore()
  })

  it("blocks reload when the local tab has unsaved work", async () => {
    registerUnsavedWork("draft-c")
    await expect(allTabsAllowReload()).resolves.toBe(false)
    await expect(allTabsAllowReload({ ignoreLocal: true })).resolves.toBe(true)
  })
})

describe("pwa update helpers", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("classifies waiting and installing registrations", () => {
    expect(readUpdateAvailability(null)).toBe("unavailable")
    expect(
      readUpdateAvailability({
        waiting: {} as ServiceWorker,
        installing: null,
      } as ServiceWorkerRegistration),
    ).toBe("available")
    expect(
      readUpdateAvailability({
        waiting: null,
        installing: {} as ServiceWorker,
      } as ServiceWorkerRegistration),
    ).toBe("installing")
    expect(
      readUpdateAvailability({
        waiting: null,
        installing: null,
      } as ServiceWorkerRegistration),
    ).toBe("current")
  })

  it("resolves immediately when the worker is already in a target state", async () => {
    const worker = { state: "installed" } as ServiceWorker
    await expect(waitForWorkerState(worker, ["installed"])).resolves.toBe(worker)
  })

  it("skips probing while a worker is installing", async () => {
    const update = vi.fn()
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    await expect(
      probeServiceWorkerUpdate(
        { installing: {} as ServiceWorker, update } as unknown as ServiceWorkerRegistration,
        "/sw.js",
      ),
    ).resolves.toBe("skipped")
    expect(update).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("probes the SW script then calls registration.update", async () => {
    const update = vi.fn().mockResolvedValue(undefined)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      status: 200,
    } as Response)

    await expect(
      probeServiceWorkerUpdate(
        { installing: null, update } as unknown as ServiceWorkerRegistration,
        "/sw.js",
      ),
    ).resolves.toBe("updated")

    expect(fetchSpy).toHaveBeenCalledWith(
      "/sw.js",
      expect.objectContaining({ cache: "no-store" }),
    )
    expect(update).toHaveBeenCalledOnce()
  })

  it("returns failed when the SW script probe is not ok", async () => {
    const update = vi.fn()
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ status: 500 } as Response)
    await expect(
      probeServiceWorkerUpdate(
        { installing: null, update } as unknown as ServiceWorkerRegistration,
        "/sw.js",
      ),
    ).resolves.toBe("failed")
    expect(update).not.toHaveBeenCalled()
  })

  it("returns the waiting worker without re-probing when already ready", async () => {
    const waiting = { state: "installed" } as ServiceWorker
    const registration = {
      waiting,
      installing: null,
      update: vi.fn(),
    } as unknown as ServiceWorkerRegistration

    await expect(ensureWaitingServiceWorker(registration, "/sw.js")).resolves.toBe(
      waiting,
    )
    expect(registration.update).not.toHaveBeenCalled()
  })

  it("reports unavailable when service workers are unsupported", async () => {
    vi.stubGlobal("navigator", { onLine: true })
    await expect(checkForAppUpdates()).resolves.toBe("unavailable")
    vi.unstubAllGlobals()
  })

  it("reports check_failed when the probe cannot reach the SW script", async () => {
    const update = vi.fn()
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"))
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: async () =>
          ({
            waiting: null,
            installing: null,
            update,
          }) as unknown as ServiceWorkerRegistration,
      },
    })
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    })

    await expect(checkForAppUpdates("/sw.js")).resolves.toBe("check_failed")
  })
})
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PwaUpdateDialog } from "@/components/pwa/PwaUpdateDialog"
import {
  clearUnsavedWorkForTests,
  registerUnsavedWork,
} from "@/lib/pwa/unsaved-work"

const setNeedRefresh = vi.fn()

vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: () => ({
    needRefresh: [true, setNeedRefresh],
    offlineReady: [false, vi.fn()],
    updateServiceWorker: vi.fn(async () => undefined),
  }),
}))

vi.mock("@/lib/pwa/install", () => ({
  isSherlysPwaInstalled: () => true,
}))

describe("PWA update dialog", () => {
  afterEach(() => {
    clearUnsavedWorkForTests()
    setNeedRefresh.mockReset()
  })

  it("asks about unsaved changes in the app dialog instead of a browser confirm", async () => {
    const user = userEvent.setup()
    const confirmSpy = vi.spyOn(window, "confirm")
    registerUnsavedWork("damage-report-editor")

    render(<PwaUpdateDialog />)

    expect(
      await screen.findByRole("heading", { name: "SherlysOS Update Available" }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Update Now" }))

    expect(
      await screen.findByRole("heading", { name: "Discard unsaved changes?" }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "You have unsaved changes. Updating reloads SherlysOS and discards them.",
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Keep editing" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Update anyway" })).toBeInTheDocument()
    expect(confirmSpy).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Keep editing" }))

    expect(
      await screen.findByRole("heading", { name: "SherlysOS Update Available" }),
    ).toBeInTheDocument()
    confirmSpy.mockRestore()
  })
})

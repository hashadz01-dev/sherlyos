import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SettingsPage } from "@/features/administration/SettingsPage"
import {
  APP_UPDATES_CHECKED_KEY,
  formatAppUpdateStamp,
  formatAssignedRoles,
} from "@/features/administration/settings"
import { checkForAppUpdates } from "@/lib/pwa/updates"
import { notify } from "@/lib/utilities/notify"

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
}))

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    session: { user: { id: "acct-1", email: "admin@example.com" } },
  }),
}))

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: ["admin"],
    permissions: [],
    can: () => false,
  }),
}))

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { full_name: "Admin", email: "admin@example.com" },
            error: null,
          }),
        }),
      }),
    }),
  }),
}))

vi.mock("@/lib/pwa/updates", () => ({
  checkForAppUpdates: vi.fn(async () => "current"),
}))

vi.mock("@/lib/utilities/notify", () => ({
  notify: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}))

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <SettingsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe("settings helpers", () => {
  it("formats an empty check as not checked yet", () => {
    expect(formatAppUpdateStamp(null)).toBe("Not checked yet")
    expect(formatAppUpdateStamp("not-a-date")).toBe("Not checked yet")
  })

  it("formats assigned role codes for the profile card", () => {
    expect(formatAssignedRoles([])).toBe("No assigned role")
    expect(formatAssignedRoles(["admin", "store_keeper"])).toBe("Admin, Store Keeper")
  })
})

describe("settings page", () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it("replaces the supabase box with app updates and profile", async () => {
    renderSettings()
    expect(screen.queryByRole("heading", { name: "Supabase" })).toBeNull()
    expect(screen.getByRole("heading", { name: "App updates" })).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Help manual" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute("href", "/guide")
    expect(screen.getByRole("heading", { name: "Profile" })).toBeTruthy()
    expect(await screen.findByText("Name: Admin")).toBeTruthy()
    expect(screen.queryByText("Operations workspace")).toBeNull()
    expect(screen.getByText("Role: Admin")).toBeTruthy()
    expect(screen.getByText("Not checked yet")).toBeTruthy()
  })

  it("records the last app-update check", async () => {
    const user = userEvent.setup()
    renderSettings()
    await user.click(screen.getByRole("button", { name: "Check" }))
    const stored = localStorage.getItem(APP_UPDATES_CHECKED_KEY)
    expect(stored).toBeTruthy()
    expect(screen.getByText(formatAppUpdateStamp(stored))).toBeTruthy()
    expect(screen.queryByText("Not checked yet")).toBeNull()
    expect(checkForAppUpdates).toHaveBeenCalledOnce()
    expect(notify.success).toHaveBeenCalledWith(
      "App updates checked. This workspace is up to date.",
    )
  })

  it("does not claim up to date when the update check failed", async () => {
    vi.mocked(checkForAppUpdates).mockResolvedValueOnce("check_failed")
    const user = userEvent.setup()
    renderSettings()
    await user.click(screen.getByRole("button", { name: "Check" }))
    expect(notify.error).toHaveBeenCalledWith(
      "Could not check for updates right now. Try again in a moment.",
    )
    expect(notify.success).not.toHaveBeenCalled()
  })
})

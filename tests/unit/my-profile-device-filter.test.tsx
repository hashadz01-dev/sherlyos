import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { MyProfilePage } from "@/features/alm/MyProfilePage"
import type { MyProfile } from "@/lib/alm/sidebar-profile"

const access = vi.hoisted(() => ({
  roles: ["store_keeper"] as string[],
}))

const profile = vi.hoisted(() => {
  const payload: MyProfile = {
    linked: false,
    work_date: "2026-12-21",
    login: {
      full_name: "Test Storekeeper",
      email: "storekeeper@example.com",
      role_code: "store_keeper",
      role_name: "Store Keeper",
    },
    employee: null,
    attendance: null,
    leave: null,
    shift: null,
    from_date: "2026-12-01",
    to_date: "2026-12-31",
    punches: [],
    leave_applications: [],
    holidays: [],
    devices: [
      { serial_number: "GODOWN-1", device_name: "GODOWN", location: "Godown" },
      { serial_number: "MANUAL", device_name: "Manual correction", location: "Office" },
      { serial_number: "OFFICE-1", device_name: "OFFICE", location: "Office" },
    ],
  }
  return { payload }
})

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
}))

vi.mock("@/lib/access/use-access", () => ({
  useAccess: () => ({
    loading: false,
    roles: access.roles,
    permissions: [],
    can: () => false,
  }),
}))

vi.mock("@/lib/attendance/mercy-api", () => ({
  attendanceRuleKeys: { all: ["attendance", "rules"] },
  getAttendanceRules: vi.fn(async () => ({
    mercy_minutes: 15,
    monthly_mercy_count: 2,
    half_lop_extra_minutes: 15,
  })),
}))

vi.mock("@/lib/alm/sidebar-profile", async () => {
  const actual = await vi.importActual<typeof import("@/lib/alm/sidebar-profile")>(
    "@/lib/alm/sidebar-profile",
  )
  return {
    ...actual,
    getMyProfile: vi.fn(async () => profile.payload),
  }
})

function renderProfile() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MyProfilePage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe("Profile punch-in device filter", () => {
  beforeEach(() => {
    access.roles = ["store_keeper"]
  })

  it("hides the device filter on a normal employee profile", async () => {
    renderProfile()
    expect(await screen.findByRole("heading", { name: "Test Storekeeper" })).toBeInTheDocument()
    expect(screen.queryByText("ALM")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Punch-in device filter")).not.toBeInTheDocument()
  })

  it("hides the device filter for Admin", async () => {
    access.roles = ["admin"]
    renderProfile()
    expect(await screen.findByRole("heading", { name: "Test Storekeeper" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Punch-in device filter")).not.toBeInTheDocument()
    expect(screen.queryByText("All punch-in devices")).not.toBeInTheDocument()
  })
})

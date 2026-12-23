import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { MyProfilePage } from "@/features/alm/MyProfilePage"
import type { MyProfile } from "@/lib/alm/sidebar-profile"

const profile = vi.hoisted(() => {
  const payload: MyProfile = {
    linked: true,
    work_date: "2026-12-23",
    login: {
      full_name: "Vijumon",
      email: "emp-0011@sherlysgroup.com",
      role_code: "driver",
      role_name: "Driver",
    },
    employee: {
      id: "emp-0011",
      employee_code: "EMP-0011",
      full_name: "Vijumon",
      designation: "Driver",
      department: "Godown",
      photo_path: null,
      status: "active",
      punch_exempt: false,
      employment_type: "permanent",
      phone: "9999999999",
      email: "emp-0011@sherlysgroup.com",
      address: "Godown road",
      date_of_birth: "1990-01-15",
      gender: "male",
      date_of_joining: "2020-01-01",
      emergency_contact_name: "Ravi",
      emergency_contact_phone: "8888888888",
    },
    attendance: null,
    leave: {
      year: 2026,
      leave_type: "casual",
      entitled: 12,
      used: 0,
      pending_count: 0,
    },
    shift: {
      label: "Day",
      start_time: "08:30",
      end_time: "17:30",
      weekly_off: 0,
    },
    from_date: "2026-12-01",
    to_date: "2026-12-31",
    punches: [],
    leave_applications: [],
    holidays: [],
    devices: [],
  }
  return { payload }
})

vi.mock("@/hooks/use-document-title", () => ({
  useDocumentTitle: () => undefined,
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
    updateMyProfile: vi.fn(async () => undefined),
  }
})

vi.mock("@/lib/leave/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/leave/api")>("@/lib/leave/api")
  return {
    ...actual,
    getLeaveApprover: vi.fn(async () => ({ name: "Rani Maijo" })),
  }
})

vi.mock("@/lib/employees/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/employees/api")>(
    "@/lib/employees/api",
  )
  return {
    ...actual,
    resolveEmployeePhotoUrl: vi.fn(async () => null),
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

describe("Profile edit dialog", () => {
  it("opens a centered modal with the editable fields", async () => {
    const user = userEvent.setup()
    renderProfile()

    expect(await screen.findByRole("heading", { name: "Vijumon" })).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Edit profile" }))

    const dialog = await screen.findByRole("dialog", { name: "Edit profile" })
    expect(within(dialog).getByLabelText("Full name")).toHaveValue("Vijumon")
    expect(within(dialog).getByLabelText("Phone")).toHaveValue("9999999999")
    expect(within(dialog).getByLabelText("Email")).toHaveValue("emp-0011@sherlysgroup.com")
    expect(within(dialog).getByLabelText("Date of birth")).toHaveValue("1990-01-15")
    expect(within(dialog).getByLabelText("Gender")).toHaveValue("male")
    expect(within(dialog).getByLabelText("Emergency contact")).toHaveValue("Ravi")
    expect(within(dialog).getByLabelText("Emergency phone")).toHaveValue("8888888888")
    expect(within(dialog).getByLabelText("Address")).toHaveValue("Godown road")
    expect(within(dialog).queryByLabelText("Designation")).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Vijumon" })).toBeInTheDocument()
  })
})

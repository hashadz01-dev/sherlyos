import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DeliveryAttendancePanel } from "@/features/alm/DeliveryAttendancePanel"
import type { DeliveryAttendanceMark } from "@/lib/attendance/delivery-attendance"

const api = vi.hoisted(() => ({
  getDeliveryAttendanceContext: vi.fn(),
  listDeliveryAttendance: vi.fn(),
  signedDeliveryAttendanceUrl: vi.fn(),
}))

vi.mock("@/lib/attendance/delivery-attendance", async () => {
  const actual = await vi.importActual<typeof import("@/lib/attendance/delivery-attendance")>(
    "@/lib/attendance/delivery-attendance",
  )
  return {
    ...actual,
    getDeliveryAttendanceContext: api.getDeliveryAttendanceContext,
    listDeliveryAttendance: api.listDeliveryAttendance,
    signedDeliveryAttendanceUrl: api.signedDeliveryAttendanceUrl,
    recordDeliveryAttendance: vi.fn(),
  }
})

function mark(
  id: string,
  kind: DeliveryAttendanceMark["kind"],
  status: DeliveryAttendanceMark["status"],
): DeliveryAttendanceMark {
  return {
    id,
    kind,
    status,
    captured_at: "2026-12-30T02:01:00.000Z",
    latitude: 10.17549,
    longitude: 76.44661,
    accuracy_m: null,
    place_label: "Kalady, Kerala, India",
    photo_path: `${id}.jpg`,
    review_note: null,
  }
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <DeliveryAttendancePanel employeeId="emp-19" workDate="2026-12-30" />
    </QueryClientProvider>,
  )
}

describe("Delivery attendance panel", () => {
  beforeEach(() => {
    api.signedDeliveryAttendanceUrl.mockResolvedValue("https://example.test/selfie.jpg")
    api.getDeliveryAttendanceContext.mockResolvedValue({
      can_record: true,
      employee_id: "emp-19",
      work_date: "2026-12-30",
      marks: [],
    })
  })

  it("hides verified selfies after Accounts verifies them", async () => {
    api.listDeliveryAttendance.mockResolvedValue([
      mark("in-1", "in", "verified"),
      mark("out-1", "out", "verified"),
    ])
    renderPanel()
    // Buttons stay disabled only after the verified marks load.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "In sent" })).toBeDisabled()
      expect(screen.getByRole("button", { name: "Out sent" })).toBeDisabled()
    })
    expect(screen.queryByAltText("Delivery attendance in selfie")).not.toBeInTheDocument()
    expect(screen.queryByAltText("Delivery attendance out selfie")).not.toBeInTheDocument()
    expect(screen.queryByText("Verified")).not.toBeInTheDocument()
  })

  it("keeps pending selfies on ALM Dash until they are verified", async () => {
    api.listDeliveryAttendance.mockResolvedValue([
      mark("in-1", "in", "verified"),
      mark("out-1", "out", "pending"),
    ])
    renderPanel()
    expect(await screen.findByAltText("Delivery attendance out selfie")).toBeInTheDocument()
    expect(screen.queryByAltText("Delivery attendance in selfie")).not.toBeInTheDocument()
    expect(screen.getByText("Pending verification")).toBeInTheDocument()
  })
})

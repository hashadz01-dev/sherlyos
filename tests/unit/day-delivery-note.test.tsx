import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ConsolidatedDeliveryNote } from "@/features/delivery-notes/ConsolidatedDeliveryNote"
import {
  getDeliveryNotes,
  type DeliveryNoteDetail,
} from "@/lib/delivery-notes/api"
import {
  crewForDriver,
  loadDayDeliveryNote,
  pinCodeFrom,
} from "@/lib/delivery-notes/day-delivery-note"
import {
  getDeliveryRun,
  listDeliveryRuns,
  listDeliverySchedule,
} from "@/lib/delivery-schedule/api"

vi.mock("@/lib/delivery-notes/api", () => ({ getDeliveryNotes: vi.fn() }))
vi.mock("@/lib/delivery-schedule/api", () => ({
  getDeliveryRun: vi.fn(),
  listDeliveryRuns: vi.fn(),
  listDeliverySchedule: vi.fn(),
}))

const detail = (id: string, overrides = {}) =>
  ({
    delivery_note: {
      id,
      delivery_note_number: `DN-${id}`,
      status: "sent",
      delivery_date: "2026-12-28",
      delivery_person_id: "driver",
      ...overrides,
    },
    order: { order_number: `SO-${id}` },
    shop: { name: `Shop ${id}`, phone: null, address: "Thevara, Kochi 682013" },
    lines: [
      { id: `${id}-1`, product_name: "Milk", sku: "MILK", requested_cases: 2 },
      {
        id: `${id}-2`,
        product_name: "Jaggery",
        sku: "JAG",
        requested_cases: 1,
      },
    ],
  }) as unknown as DeliveryNoteDetail

const runNote = (id: string, stop: number) => ({
  delivery_note_id: id,
  delivery_note_number: `DN-${id}`,
  order_number: `SO-${id}`,
  stop_sequence: stop,
  shop_name: `Shop ${id}`,
  shop_address: null,
  shop_phone: null,
  route_name: "Thevara",
  total_cases: 3,
  lines: [],
})
const all = { runs: true, schedule: true }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(listDeliveryRuns).mockResolvedValue([])
  vi.mocked(listDeliverySchedule).mockResolvedValue([])
})

describe("shops on the consolidated delivery note", () => {
  it("lists the whole run in visit order", async () => {
    vi.mocked(listDeliveryRuns).mockResolvedValue([
      { id: "old", delivery_person_id: "driver", status: "cancelled" },
      { id: "other", delivery_person_id: "someone", status: "sent" },
      { id: "run", delivery_person_id: "driver", status: "sent" },
    ] as never)
    vi.mocked(getDeliveryRun).mockResolvedValue({
      run: { run_number: "DR-1" },
      notes: [runNote("b", 2), runNote("a", 1)],
    } as never)

    const day = await loadDayDeliveryNote(detail("b"), all)

    expect(getDeliveryRun).toHaveBeenCalledExactlyOnceWith("run")
    expect(day.runNumber).toBe("DR-1")
    expect(day.routes).toEqual(["Thevara"])
    expect(day.stops.map((stop) => stop.customerName)).toEqual([
      "Shop a",
      "Shop b",
    ])
  })

  it("uses the plan for the same day and driver before a run sheet exists", async () => {
    const row = (id: string, more = {}) => ({
      delivery_note_id: id,
      delivery_date: "2026-12-28",
      delivery_person_id: "driver",
      run_id: null,
      ...more,
    })
    vi.mocked(listDeliverySchedule).mockResolvedValue([
      row("a"),
      row("b"),
      row("c", { delivery_date: "2026-12-29" }),
      row("d", { delivery_person_id: "someone" }),
    ] as never)
    vi.mocked(getDeliveryNotes).mockResolvedValue([detail("a"), detail("b")])

    const day = await loadDayDeliveryNote(detail("a"), all)

    expect(getDeliveryNotes).toHaveBeenCalledWith(["a", "b"])
    expect(day.stops).toHaveLength(2)
    expect(day.stops[0]).toMatchObject({ pinCode: "682013", cases: 3 })
  })

  it("fails instead of printing a partial sheet", async () => {
    vi.mocked(listDeliveryRuns).mockRejectedValue(new Error("offline"))
    await expect(loadDayDeliveryNote(detail("a"), all)).rejects.toThrow(
      "offline",
    )
  })

  it("lists the note alone until it has a day and driver", async () => {
    const day = await loadDayDeliveryNote(
      detail("a", { delivery_date: null }),
      all,
    )
    expect(day.stops).toHaveLength(1)
    expect(day.single).toBe(true)
    expect(listDeliveryRuns).not.toHaveBeenCalled()
  })
})

it("reads a PIN code but not a phone number", () => {
  expect(pinCodeFrom("Kalady, EKM 683 574")).toBe("683574")
  expect(pinCodeFrom("Kalady 683574, Ph 9496003332")).toBe("683574")
  expect(pinCodeFrom("Kalady, 9496003332")).toBeNull()
  expect(pinCodeFrom("Ph 94960 03332")).toBeNull()
  expect(pinCodeFrom(null)).toBeNull()
})

it("takes the vehicle and helpers saved for this driver", () => {
  const helpers = [{ id: "h", full_name: "Helper" }]
  expect(
    crewForDriver(
      [
        { driver_id: "driver", vehicle_label: "Benz · KL-1", helpers },
        { driver_id: "driver", vehicle_label: "Benz · KL-1", helpers },
        { driver_id: "x", vehicle_label: "Veero · KL-2", helpers: [] },
      ] as never,
      "driver",
    ),
  ).toEqual({ vehicles: ["Benz · KL-1"], helpers: ["Helper"] })
})

it("prints shop names, one total, and no prices", async () => {
  const { stops, routes, runNumber } = await loadDayDeliveryNote(detail("a"), {
    runs: false,
    schedule: false,
  })
  render(
    <ConsolidatedDeliveryNote
      seller={{ name: "Sherly's Distributors & Agents", lines: [] }}
      vehicles={["Benz (B) · KL-43-F-948"]}
      helpers={[]}
      driverName="Driver"
      deliveryDate="2026-12-28"
      routes={routes}
      runNumber={runNumber}
      stops={[...stops, { ...stops[0], noteId: "b" }]}
    />,
  )
  expect(screen.getByText("KL-43-F-948")).toBeInTheDocument()
  expect(screen.getAllByText("Shop a")).toHaveLength(2)
  expect(
    screen.getByRole("row", { name: "Total (2 deliveries) 6" }),
  ).toBeInTheDocument()
  expect(
    screen.queryByRole("columnheader", { name: /Rate|Amount|HSN/ }),
  ).not.toBeInTheDocument()
})

/**
 * Plan send must schedule notes onto the assigned driver before a run sheet exists.
 * Empty route-list mappings otherwise leave the note sent and the sheet missing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const notes = vi.hoisted(() => ({
  listDeliveryNotes: vi.fn(),
  sendDeliveryNote: vi.fn(),
}))

const runs = vi.hoisted(() => ({
  listDeliverySchedule: vi.fn(),
  scheduleDeliveryNote: vi.fn(),
  buildDeliveryRuns: vi.fn(),
  listDeliveryRuns: vi.fn(),
  sendDeliveryRun: vi.fn(),
}))

vi.mock("@/lib/delivery-notes/api", () => ({
  listDeliveryNotes: (...args: unknown[]) => notes.listDeliveryNotes(...args),
  sendDeliveryNote: (...args: unknown[]) => notes.sendDeliveryNote(...args),
  getDeliveryNote: vi.fn(),
}))

vi.mock("@/lib/delivery-schedule/api", () => ({
  listDeliverySchedule: () => runs.listDeliverySchedule(),
  scheduleDeliveryNote: (...args: unknown[]) => runs.scheduleDeliveryNote(...args),
  buildDeliveryRuns: (...args: unknown[]) => runs.buildDeliveryRuns(...args),
  listDeliveryRuns: (...args: unknown[]) => runs.listDeliveryRuns(...args),
  sendDeliveryRun: (...args: unknown[]) => runs.sendDeliveryRun(...args),
  scheduleIdempotencyKey: (prefix: string) => `${prefix}-test-key-0001`,
  getDeliveryScheduleSuggestion: vi.fn(),
  listRouteDayCrew: vi.fn(),
}))

import { sendRouteDayToGodownManager } from "@/lib/delivery-schedule/send-route-day"
import type { RouteDayPlanRow } from "@/lib/delivery-schedule/plan-status"

const row = {
  key: "route-1",
  routeId: "route-1",
  routeName: "Thevara",
  routeList: "Tom",
  deliveryDate: "2026-12-21",
  deliveryPersonId: "p-ambady",
  deliveryPersonName: "Ambady P Ajith",
  shopCount: 1,
  shops: [{ id: "shop-stm", name: "S T M", visitSequence: 1 }],
  orderCount: 1,
  pendingCount: 0,
  noteCount: 0,
  totalCases: 0,
  rows: [],
  pendingOrders: [],
  runId: null,
  runNumber: null,
  runStatus: null,
  noteStatus: "planned",
  godownStatus: "waiting",
  vehicleId: "veh-1",
  vehicleLabel: "Veero",
  vehicleCapacityKg: 1500,
  helpers: [{ id: "helper-1", full_name: "Helper One" }],
} as RouteDayPlanRow

describe("sendRouteDayToGodownManager", () => {
  beforeEach(() => {
    notes.listDeliveryNotes.mockReset()
    notes.sendDeliveryNote.mockReset()
    runs.listDeliverySchedule.mockReset()
    runs.scheduleDeliveryNote.mockReset()
    runs.buildDeliveryRuns.mockReset()
    runs.listDeliveryRuns.mockReset()
    runs.sendDeliveryRun.mockReset()
    runs.buildDeliveryRuns.mockResolvedValue({ run_ids: ["run-1"], added: 1 })
    runs.scheduleDeliveryNote.mockResolvedValue({})
    runs.sendDeliveryRun.mockResolvedValue({})
    runs.listDeliveryRuns.mockResolvedValue([
      {
        id: "run-1",
        delivery_person_id: "p-ambady",
        branch_id: "g-1",
        status: "draft",
        version: 1,
      },
    ])
  })

  it("schedules a generated note onto the route-day driver when auto-bucket left it undated", async () => {
    notes.listDeliveryNotes.mockResolvedValue([
      {
        id: "dn-1",
        shop_id: "shop-stm",
        order_id: "ord-1",
        status: "generated",
        version: 2,
      },
    ])
    notes.sendDeliveryNote.mockResolvedValue({
      delivery_note: {
        id: "dn-1",
        version: 3,
        delivery_date: null,
        delivery_person_id: null,
        delivery_route_id: null,
      },
    })
    runs.listDeliverySchedule.mockResolvedValue([])

    await sendRouteDayToGodownManager(row, () => "dn-plan-key-0001")

    expect(runs.scheduleDeliveryNote).toHaveBeenCalledWith({
      noteId: "dn-1",
      expectedVersion: 3,
      deliveryOn: "2026-12-21",
      deliveryPerson: "p-ambady",
      deliveryRoute: "route-1",
      idempotencyKey: "dn-sched-test-key-0001",
    })
    expect(runs.sendDeliveryRun).toHaveBeenCalledWith({
      runId: "run-1",
      expectedVersion: 1,
      idempotencyKey: "dr-send-test-key-0001",
    })
  })

  it("retries a note that was issued earlier without a run sheet", async () => {
    notes.listDeliveryNotes.mockResolvedValue([])
    runs.listDeliverySchedule.mockResolvedValue([
      {
        delivery_note_id: "dn-1",
        shop_id: "shop-stm",
        version: 3,
        delivery_date: null,
        delivery_person_id: null,
        delivery_route_id: null,
        run_status: null,
      },
    ])

    await sendRouteDayToGodownManager(row, () => "dn-plan-key-0001")

    expect(notes.sendDeliveryNote).not.toHaveBeenCalled()
    expect(runs.scheduleDeliveryNote).toHaveBeenCalledWith(
      expect.objectContaining({
        noteId: "dn-1",
        expectedVersion: 3,
        deliveryPerson: "p-ambady",
      }),
    )
    expect(runs.sendDeliveryRun).toHaveBeenCalled()
  })

  it("refuses to send when the route day has no vehicle, driver, or helper", async () => {
    await expect(
      sendRouteDayToGodownManager(
        { ...row, vehicleId: null, deliveryPersonId: null, helpers: [] },
        () => "dn-plan-key-0001",
      ),
    ).rejects.toThrow("Select a vehicle, driver, and helper before sending to the Store Keeper.")
    expect(notes.listDeliveryNotes).not.toHaveBeenCalled()
    expect(runs.sendDeliveryRun).not.toHaveBeenCalled()
  })
})

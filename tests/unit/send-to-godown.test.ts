/**
 * Note-page send must finish the Store Keeper handoff, not only bucket the note.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const notes = vi.hoisted(() => ({
  sendDeliveryNote: vi.fn(),
  getDeliveryNote: vi.fn(),
}))

const runs = vi.hoisted(() => ({
  buildDeliveryRuns: vi.fn(),
  listDeliveryRuns: vi.fn(),
  listRouteDayCrew: vi.fn(),
  sendDeliveryRun: vi.fn(),
}))

vi.mock("@/lib/delivery-notes/api", () => ({
  sendDeliveryNote: (...args: unknown[]) => notes.sendDeliveryNote(...args),
  getDeliveryNote: (...args: unknown[]) => notes.getDeliveryNote(...args),
}))

vi.mock("@/lib/delivery-schedule/api", () => ({
  buildDeliveryRuns: (...args: unknown[]) => runs.buildDeliveryRuns(...args),
  listDeliveryRuns: (...args: unknown[]) => runs.listDeliveryRuns(...args),
  listRouteDayCrew: (...args: unknown[]) => runs.listRouteDayCrew(...args),
  sendDeliveryRun: (...args: unknown[]) => runs.sendDeliveryRun(...args),
}))

const crewSchedule = vi.hoisted(() => ({
  scheduleNoteFromRouteDayCrew: vi.fn(),
}))

vi.mock("@/lib/delivery-schedule/send-route-day", () => ({
  scheduleNoteFromRouteDayCrew: (...args: unknown[]) =>
    crewSchedule.scheduleNoteFromRouteDayCrew(...args),
}))

import { sendDeliveryNoteToGodownManager } from "@/lib/delivery-notes/send-to-godown"

const sentNote = {
  delivery_note: {
    id: "dn-1",
    status: "sent",
    version: 3,
    delivery_date: "2026-12-19",
    delivery_person_id: "p-1",
    delivery_route_id: "route-1",
    branch_id: "g-1",
  },
}

describe("sendDeliveryNoteToGodownManager", () => {
  beforeEach(() => {
    notes.sendDeliveryNote.mockReset()
    notes.getDeliveryNote.mockReset()
    runs.buildDeliveryRuns.mockReset()
    runs.listDeliveryRuns.mockReset()
    runs.listRouteDayCrew.mockReset()
    runs.sendDeliveryRun.mockReset()
    runs.buildDeliveryRuns.mockResolvedValue({ run_ids: ["run-1"], added: 1 })
    runs.listRouteDayCrew.mockResolvedValue([
      {
        route_id: "route-1",
        vehicle_id: "veh-1",
        driver_id: "p-1",
        helpers: [{ id: "helper-1", full_name: "Helper One" }],
      },
    ])
    runs.sendDeliveryRun.mockResolvedValue({})
    crewSchedule.scheduleNoteFromRouteDayCrew.mockReset()
  })

  it("issues a generated note and then sends its draft run sheet", async () => {
    notes.sendDeliveryNote.mockResolvedValue(sentNote)
    runs.listDeliveryRuns.mockResolvedValue([
      {
        id: "run-1",
        delivery_person_id: "p-1",
        branch_id: "g-1",
        status: "draft",
        version: 4,
      },
    ])

    await sendDeliveryNoteToGodownManager({
      noteId: "dn-1",
      status: "generated",
      version: 2,
      sendKey: "dn-send-key-0001",
      runKey: "dr-send-key-0001",
    })

    expect(notes.sendDeliveryNote).toHaveBeenCalledWith("dn-1", 2, "dn-send-key-0001")
    expect(runs.buildDeliveryRuns).toHaveBeenCalledWith("2026-12-19")
    expect(runs.sendDeliveryRun).toHaveBeenCalledWith({
      runId: "run-1",
      expectedVersion: 4,
      idempotencyKey: "dr-send-key-0001",
    })
  })

  it("does not re-issue a note that already went to the plan", async () => {
    notes.getDeliveryNote.mockResolvedValue(sentNote)
    runs.listDeliveryRuns.mockImplementation(async (input?: { status?: string | null }) => {
      if (input?.status === "draft") return []
      return [
        {
          id: "run-1",
          delivery_person_id: "p-1",
          branch_id: "g-1",
          status: "sent",
          version: 5,
        },
      ]
    })

    await sendDeliveryNoteToGodownManager({
      noteId: "dn-1",
      status: "sent",
      version: 3,
      sendKey: "dn-send-key-0001",
      runKey: "dr-send-key-0001",
    })

    expect(notes.sendDeliveryNote).not.toHaveBeenCalled()
    expect(runs.sendDeliveryRun).not.toHaveBeenCalled()
  })

  it("schedules from the route-day driver when auto-bucket left the note undated", async () => {
    notes.sendDeliveryNote.mockResolvedValue({
      delivery_note: {
        ...sentNote.delivery_note,
        delivery_date: null,
        delivery_person_id: null,
      },
    })
    crewSchedule.scheduleNoteFromRouteDayCrew.mockResolvedValue({
      ...sentNote.delivery_note,
      delivery_date: "2026-12-21",
      delivery_person_id: "p-1",
      delivery_route_id: "route-1",
    })
    runs.listDeliveryRuns.mockResolvedValue([
      {
        id: "run-1",
        delivery_person_id: "p-1",
        branch_id: "g-1",
        status: "draft",
        version: 4,
      },
    ])

    await sendDeliveryNoteToGodownManager({
      noteId: "dn-1",
      status: "generated",
      version: 2,
      sendKey: "dn-send-key-0001",
      runKey: "dr-send-key-0001",
    })

    expect(crewSchedule.scheduleNoteFromRouteDayCrew).toHaveBeenCalled()
    expect(runs.buildDeliveryRuns).toHaveBeenCalledWith("2026-12-21")
    expect(runs.sendDeliveryRun).toHaveBeenCalled()
  })

  it("refuses the note-page send when the route day has no helper", async () => {
    notes.sendDeliveryNote.mockResolvedValue(sentNote)
    runs.listRouteDayCrew.mockResolvedValue([
      {
        route_id: "route-1",
        vehicle_id: "veh-1",
        driver_id: "p-1",
        helpers: [],
      },
    ])

    await expect(
      sendDeliveryNoteToGodownManager({
        noteId: "dn-1",
        status: "generated",
        version: 2,
        sendKey: "dn-send-key-0001",
        runKey: "dr-send-key-0001",
      }),
    ).rejects.toThrow("Select a vehicle, driver, and helper before sending to the Store Keeper.")
    expect(runs.sendDeliveryRun).not.toHaveBeenCalled()
  })
})

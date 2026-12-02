import { beforeEach, describe, expect, it, vi } from "vitest"

const rpc = vi.hoisted(() => vi.fn())

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (...args: unknown[]) => rpc(...args),
  }),
}))

import {
  createDeliveryNote,
  deliveryNoteIdempotencyKey,
} from "@/lib/delivery-notes/api"

/** Same alphabet as app_private.clean_idempotency_key. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,80}$/

describe("delivery note idempotency keys", () => {
  beforeEach(() => {
    rpc.mockReset()
  })

  it("builds keys that pass the server alphabet and length rules", () => {
    const key = deliveryNoteIdempotencyKey("dn-create")
    expect(key).toMatch(KEY_PATTERN)
    expect(`${key}-generate`.slice(0, 80)).toMatch(KEY_PATTERN)
  })

  it("strips characters the server rejects (colons, spaces)", () => {
    // Force a dirty prefix path through the sanitizer.
    const key = deliveryNoteIdempotencyKey("dn:create bad")
    expect(key).toMatch(KEY_PATTERN)
    expect(key).not.toContain(":")
    expect(key).not.toContain(" ")
  })

  it("auto-generate step never sends a colon in the idempotency key", async () => {
    rpc
      .mockResolvedValueOnce({
        data: {
          delivery_note: {
            id: "dn-1",
            status: "draft",
            version: 1,
          },
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          delivery_note: {
            id: "dn-1",
            status: "generated",
            version: 2,
          },
        },
        error: null,
      })

    const createKey = deliveryNoteIdempotencyKey("dn-create")
    await createDeliveryNote("ord-1", createKey)

    expect(rpc).toHaveBeenCalledTimes(2)
    const generateArgs = rpc.mock.calls[1]?.[1] as { idempotency_key: string }
    expect(generateArgs.idempotency_key).toMatch(KEY_PATTERN)
    expect(generateArgs.idempotency_key).not.toContain(":")
    expect(generateArgs.idempotency_key).toBe(`${createKey}-generate`.slice(0, 80))
  })
})

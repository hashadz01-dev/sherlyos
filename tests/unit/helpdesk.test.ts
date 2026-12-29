import { describe, expect, it } from "vitest"
import { hasAdminAccess } from "@/lib/access/admin-role"
import {
  HELPDESK_GMAIL,
  HELPDESK_PHONE,
  formatHelpdeskRoles,
  helpdeskNoteError,
  helpdeskSubmitError,
} from "@/lib/helpdesk/rules"

describe("help desk", () => {
  it("treats Developer as Admin for role-gated screens", () => {
    expect(hasAdminAccess(["developer"])).toBe(true)
    expect(hasAdminAccess(["admin"])).toBe(true)
    expect(hasAdminAccess(["store_keeper"])).toBe(false)
  })

  it("accepts a change or recommendation with a subject and details", () => {
    expect(helpdeskSubmitError("change", "Recount button", "The recount save fails on coffee.")).toBeNull()
    expect(helpdeskSubmitError("recommendation", "No", "Too short")).toMatch(/subject/)
    expect(helpdeskSubmitError("question", "Subject here", "Details are long enough.")).toMatch(/Choose/)
  })

  it("limits the developer note and formats stored role codes", () => {
    expect(helpdeskNoteError("Seen.")).toBeNull()
    expect(helpdeskNoteError("x".repeat(2001))).toMatch(/2000/)
    expect(formatHelpdeskRoles(["store_keeper", "developer"])).toBe("Store Keeper, Developer")
  })

  it("keeps the developing-team Gmail and phone on Help", () => {
    expect(HELPDESK_GMAIL).toBe("jeffin@hashadz.com")
    expect(HELPDESK_PHONE).toBe("+91 9746910759")
  })
})

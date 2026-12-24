import { describe, expect, it } from "vitest"
import {
  buildTicketFilterPayload,
  buildTicketPayload,
  emptyTicketFilters,
} from "@/lib/purchasing/api"
import { newTicketDraft } from "@/lib/purchasing/draft"
import { parseAmount, parseQuantity } from "@/lib/purchasing/money"
import {
  formatTicketStatus,
  kanbanColumns,
  ticketStatuses,
  validateAttachmentFile,
  validateTicketDraft,
  type TicketDraft,
} from "@/lib/purchasing/rules"

const parse = { amount: parseAmount, quantity: parseQuantity }

function draft(overrides: Partial<TicketDraft> = {}): TicketDraft {
  return {
    title: "Replace trolley wheels",
    description: "Four wheels worn out",
    categoryId: "cat-1",
    subcategory: "",
    scopeKind: "godown",
    branchId: "godown-1",
    priority: "medium",
    isFinancial: true,
    estimatedAmount: "2000.00",
    justification: "Trolley is unsafe to use",
    requiredBy: "",
    suggestedPayee: "",
    items: [],
    ...overrides,
  }
}

describe("ticket draft validation", () => {
  it("accepts a complete draft for save and submit", () => {
    expect(validateTicketDraft(draft(), false, parse)).toEqual({})
    expect(validateTicketDraft(draft(), true, parse)).toEqual({})
  })

  it("lets a draft be saved with little detail but not submitted", () => {
    const sparse = draft({ description: "", justification: "", estimatedAmount: "" })
    expect(validateTicketDraft(sparse, false, parse)).toEqual({})
    const errors = validateTicketDraft(sparse, true, parse)
    expect(errors.description).toBe("Add notes before submitting (at least 5 characters).")
    expect(errors.estimatedAmount).toBeDefined()
  })

  it("requires a title, category, scope and, for a godown ticket, a godown", () => {
    const errors = validateTicketDraft(
      draft({ title: "ab", categoryId: "", scopeKind: "", branchId: "" }),
      false,
      parse,
    )
    expect(Object.keys(errors).sort()).toEqual(["categoryId", "scopeKind", "title"])
    const noGodown = validateTicketDraft(draft({ branchId: "" }), false, parse)
    expect(noGodown.branchId).toBeDefined()
    const office = validateTicketDraft(draft({ scopeKind: "office", branchId: "" }), false, parse)
    expect(office.branchId).toBeUndefined()
  })

  it("rejects bad amounts and a non-financial ticket that carries money", () => {
    expect(validateTicketDraft(draft({ estimatedAmount: "12.345" }), false, parse).estimatedAmount).toBeDefined()
    expect(validateTicketDraft(draft({ estimatedAmount: "-1" }), false, parse).estimatedAmount).toBeDefined()
    const nonFinancial = draft({ isFinancial: false, estimatedAmount: "10.00" })
    expect(validateTicketDraft(nonFinancial, false, parse).estimatedAmount).toBeDefined()
    expect(
      validateTicketDraft(draft({ isFinancial: false, estimatedAmount: "" }), true, parse),
    ).toEqual({})
  })

  it("lets costed items stand in for the estimate on submit", () => {
    const costed = draft({
      estimatedAmount: "",
      items: [{ description: "Wheel", quantity: "4", unit: "pcs", estimatedUnitCost: "500.00" }],
    })
    expect(validateTicketDraft(costed, true, parse)).toEqual({})
  })

  it("checks each item and reports the line it came from", () => {
    const errors = validateTicketDraft(
      draft({
        items: [
          { description: "", quantity: "0", unit: "", estimatedUnitCost: "x" },
          { description: "Wheel", quantity: "1", unit: "pcs", estimatedUnitCost: "" },
        ],
      }),
      false,
      parse,
    )
    expect(errors["items.0.description"]).toBeDefined()
    expect(errors["items.0.quantity"]).toBeDefined()
    expect(errors["items.0.unit"]).toBeDefined()
    expect(errors["items.0.estimatedUnitCost"]).toBeDefined()
    expect(Object.keys(errors).some((key) => key.startsWith("items.1"))).toBe(false)
  })
})

describe("ticket payloads and filters", () => {
  it("sends blank optional fields as null and drops money from a non-financial ticket", () => {
    const payload = buildTicketPayload(
      draft({
        isFinancial: false,
        estimatedAmount: "",
        subcategory: "  ",
        items: [{ description: " Wheel ", quantity: "2", unit: "pcs", estimatedUnitCost: "5.00" }],
      }),
    )
    expect(payload.subcategory).toBeNull()
    expect(payload.estimated_amount).toBeNull()
    expect(payload.items[0]).toEqual({
      description: "Wheel",
      quantity: "2",
      unit: "pcs",
      estimated_unit_cost: null,
    })
  })

  it("keeps amounts as text so no precision is lost", () => {
    const payload = buildTicketPayload(draft({ estimatedAmount: "1500.10" }))
    expect(payload.estimated_amount).toBe("1500.10")
  })

  it("stores the same notes in both request columns so submit still has a justification", () => {
    const payload = buildTicketPayload(draft({ description: "Need replacement wheels soon", justification: "" }))
    expect(payload.description).toBe("Need replacement wheels soon")
    expect(payload.justification).toBe("Need replacement wheels soon")
  })

  it("clears the godown for an office ticket", () => {
    const payload = buildTicketPayload(draft({ scopeKind: "office", branchId: "stale-id" }))
    expect(payload.branch_id).toBeNull()
  })

  it("leaves empty filters out of the list request", () => {
    expect(buildTicketFilterPayload(emptyTicketFilters)).toEqual({
      view: "all",
      page: 1,
      page_size: 25,
    })
    expect(
      buildTicketFilterPayload({ ...emptyTicketFilters, status: "draft", search: "  wheel " }),
    ).toMatchObject({ status: "draft", search: "wheel" })
  })

  it("starts a new draft on the only scope the person may use", () => {
    const base = { categories: [], can_create: true, can_office: false, can_manage_categories: false, role_code: null }
    const one = newTicketDraft({ ...base, godowns: [{ id: "g1", code: "A", name: "Godown A" }] })
    expect(one.scopeKind).toBe("godown")
    expect(one.branchId).toBe("g1")
    const office = newTicketDraft({ ...base, can_office: true, godowns: [] })
    expect(office.scopeKind).toBe("office")
    expect(office.branchId).toBe("")
    expect(newTicketDraft({ ...base, godowns: [] }).scopeKind).toBe("")
  })
})

describe("attachments, statuses and the board", () => {
  it("accepts only PDF and images up to 10 MB", () => {
    expect(validateAttachmentFile({ type: "application/pdf", size: 1024 })).toBeNull()
    expect(validateAttachmentFile({ type: "image/webp", size: 10 * 1024 * 1024 })).toBeNull()
    expect(validateAttachmentFile({ type: "image/gif", size: 10 })).not.toBeNull()
    expect(validateAttachmentFile({ type: "image/png", size: 10 * 1024 * 1024 + 1 })).not.toBeNull()
    expect(validateAttachmentFile({ type: "image/png", size: 0 })).not.toBeNull()
  })

  it("labels every lifecycle status and tolerates an unknown one", () => {
    for (const status of ticketStatuses) {
      expect(formatTicketStatus(status)).not.toBe(status)
    }
    expect(formatTicketStatus("future_status")).toBe("future_status")
  })

  it("places every status except cancelled on exactly one board column", () => {
    for (const status of ticketStatuses) {
      const hits = kanbanColumns.filter((column) => column.statuses.includes(status)).length
      expect(hits).toBe(status === "cancelled" ? 0 : 1)
    }
  })
})

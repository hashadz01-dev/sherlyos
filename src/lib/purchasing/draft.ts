import type { TicketFormContext } from "@/lib/purchasing/api"
import type { TicketDraft, TicketDraftItem, TicketScope } from "@/lib/purchasing/rules"

/** A blank item row. Quantity starts at 1 so the common case needs no typing. */
export function emptyTicketItem(): TicketDraftItem {
  return { description: "", quantity: "1", unit: "pcs", estimatedUnitCost: "" }
}

/**
 * Starting values for a new ticket. Picks the only scope or godown the person is allowed,
 * when there is just one, so the common case needs no extra clicks.
 */
export function newTicketDraft(context: TicketFormContext): TicketDraft {
  const onlyGodown = context.godowns.length === 1 ? context.godowns[0].id : ""
  const scopeKind: TicketScope | "" =
    context.godowns.length > 0 ? "godown" : context.can_office ? "office" : ""
  return {
    title: "",
    description: "",
    categoryId: "",
    subcategory: "",
    scopeKind,
    branchId: scopeKind === "godown" ? onlyGodown : "",
    priority: "medium",
    isFinancial: true,
    estimatedAmount: "",
    justification: "",
    requiredBy: "",
    suggestedPayee: "",
    items: [],
  }
}

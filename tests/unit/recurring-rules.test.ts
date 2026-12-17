import { describe, expect, it } from "vitest"
import {
  dueStateTone,
  formatDueState,
  formatRecurringCategory,
  formatRecurringFrequency,
  formatRecurringStatus,
  recurringDateError,
} from "@/lib/purchasing/recurring-rules"
import migration from "../../supabase/migrations/20261217120000_recurring_costs.sql?raw"

describe("Recurring cost labels", () => {
  it("names custom intervals and Other categories", () => {
    expect(formatRecurringFrequency("monthly", 1)).toBe("Monthly")
    expect(formatRecurringFrequency("custom", 2)).toBe("Every 2 months")
    expect(formatRecurringCategory("Other", "Security retainer", "other")).toBe(
      "Other · Security retainer",
    )
    expect(formatRecurringStatus("paused")).toBe("Paused")
    expect(formatDueState("overdue")).toBe("Overdue")
    expect(dueStateTone("due")).toBe("warning")
  })
})

describe("Recurring cost dates", () => {
  it("keeps next due between the start date and the end date", () => {
    expect(
      recurringDateError({
        startDate: "2026-12-01",
        nextDue: "2026-12-01",
        endDate: "2026-12-31",
      }),
    ).toBeNull()
    expect(
      recurringDateError({
        startDate: "2026-12-17",
        nextDue: "2026-12-01",
        endDate: "",
      }),
    ).toBe("Next due date cannot be before the start date.")
    expect(
      recurringDateError({
        startDate: "2026-12-01",
        nextDue: "2027-01-01",
        endDate: "2026-12-31",
      }),
    ).toBe("Next due date cannot be after the end date.")
  })
})

describe("Recurring costs migration", () => {
  it("keeps plans empty until someone adds them and grants Admin write", () => {
    expect(migration).toContain("create table public.recurring_costs")
    expect(migration).toContain("('admin', 'purchasing.recurring.manage')")
    expect(migration).not.toMatch(/insert into public\.recurring_costs[\s\S]*values[\s\S]*Office rent/i)
    expect(migration).toContain("recurring_costs_due_after")
  })
})

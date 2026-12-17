/**
 * Recurring cost labels and due-state helpers.
 * Due dates and next occurrences are computed in the database; these helpers only
 * shape what the Recurring Costs screen shows.
 */

export const recurringFrequencies = [
  { value: "monthly", label: "Monthly", months: 1 },
  { value: "quarterly", label: "Quarterly", months: 3 },
  { value: "half_yearly", label: "Half-yearly", months: 6 },
  { value: "yearly", label: "Yearly", months: 12 },
  { value: "custom", label: "Custom (months)", months: null },
] as const

export type RecurringFrequency = (typeof recurringFrequencies)[number]["value"]

export const recurringStatuses = ["active", "paused", "cancelled"] as const

export type RecurringStatus = (typeof recurringStatuses)[number]

export const recurringDueStates = ["overdue", "due", "upcoming", "none"] as const

export type RecurringDueState = (typeof recurringDueStates)[number]

export const recurringPaymentModes = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "cheque", label: "Cheque" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
] as const

/** People-facing frequency, including a custom month count. */
export function formatRecurringFrequency(
  frequency: string,
  intervalMonths: number,
): string {
  if (frequency === "custom") {
    return intervalMonths === 1 ? "Every month" : `Every ${intervalMonths} months`
  }
  return (
    recurringFrequencies.find((item) => item.value === frequency)?.label ?? frequency
  )
}

export function formatRecurringStatus(status: string): string {
  if (status === "active") return "Active"
  if (status === "paused") return "Paused"
  if (status === "cancelled") return "Cancelled"
  return status
}

export function recurringStatusTone(
  status: string,
): "success" | "warning" | "neutral" {
  if (status === "active") return "success"
  if (status === "paused") return "warning"
  return "neutral"
}

export function formatDueState(dueState: string): string {
  if (dueState === "overdue") return "Overdue"
  if (dueState === "due") return "Due today"
  if (dueState === "upcoming") return "Upcoming"
  return "—"
}

export function dueStateTone(
  dueState: string,
): "danger" | "warning" | "info" | "neutral" {
  if (dueState === "overdue") return "danger"
  if (dueState === "due") return "warning"
  if (dueState === "upcoming") return "info"
  return "neutral"
}

/** Category cell: named category, or Other · free text. */
export function formatRecurringCategory(
  categoryName: string | null,
  categoryOther: string | null,
  categoryCode: string | null,
): string {
  if (categoryCode === "other" && categoryOther) {
    return `Other · ${categoryOther}`
  }
  return categoryName || "—"
}

/**
 * Next due is the unpaid bill. It must sit on or after the start date and,
 * when an end date is set, on or before that end date.
 */
export function recurringDateError(input: {
  startDate: string
  nextDue: string
  endDate: string
}): string | null {
  if (!input.startDate) return "Start date is required."
  if (!input.nextDue) return "Next due date is required."
  if (input.nextDue < input.startDate) {
    return "Next due date cannot be before the start date."
  }
  if (input.endDate && input.endDate < input.startDate) {
    return "End date cannot be before the start date."
  }
  if (input.endDate && input.nextDue > input.endDate) {
    return "Next due date cannot be after the end date."
  }
  return null
}

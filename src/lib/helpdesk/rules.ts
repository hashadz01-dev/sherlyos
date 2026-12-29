/** Help-desk kinds, statuses, and the checks the submit form uses before the RPC. */

export const HELPDESK_MANAGE = "helpdesk.manage"

/** Direct contact for the developing team, shown on Help for every sending role. */
export const HELPDESK_GMAIL = "jeffin@hashadz.com"
export const HELPDESK_PHONE = "+91 9746910759"

export const helpdeskKinds = ["change", "recommendation"] as const
export type HelpdeskKind = (typeof helpdeskKinds)[number]

export const helpdeskStatuses = ["open", "in_progress", "done"] as const
export type HelpdeskStatus = (typeof helpdeskStatuses)[number]

export function helpdeskKindLabel(kind: string) {
  return kind === "recommendation" ? "Recommendation" : "Change"
}

export function helpdeskStatusLabel(status: string) {
  if (status === "in_progress") return "In progress"
  if (status === "done") return "Done"
  return "Open"
}

export function helpdeskStatusTone(status: string) {
  if (status === "done") return "success" as const
  if (status === "in_progress") return "info" as const
  return "warning" as const
}

/** Returns the first problem, or null when the draft can be sent. */
export function helpdeskSubmitError(kind: string, subject: string, body: string) {
  if (kind !== "change" && kind !== "recommendation") {
    return "Choose change or recommendation."
  }
  const trimmedSubject = subject.trim()
  if (trimmedSubject.length < 3 || trimmedSubject.length > 160) {
    return "Enter a subject between 3 and 160 characters."
  }
  const trimmedBody = body.trim()
  if (trimmedBody.length < 8 || trimmedBody.length > 4000) {
    return "Enter the details between 8 and 4000 characters."
  }
  return null
}

export function helpdeskNoteError(note: string) {
  if (note.trim().length > 2000) {
    return "Keep the developer note within 2000 characters."
  }
  return null
}

/** Role codes stored on the request, shown as a short list. */
export function formatHelpdeskRoles(roles: readonly string[]) {
  if (roles.length === 0) return "No role"
  return roles
    .map((role) =>
      role
        .split("_")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" "),
    )
    .join(", ")
}

export function formatHelpdeskWhen(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "—"
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

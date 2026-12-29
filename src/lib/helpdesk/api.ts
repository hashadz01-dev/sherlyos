import { callRpc } from "@/lib/masters/api"
import type { HelpdeskKind, HelpdeskStatus } from "@/lib/helpdesk/rules"

export type HelpdeskRequest = {
  id: string
  created_by: string
  sender_name: string
  sender_email: string | null
  sender_roles: string[]
  kind: HelpdeskKind
  subject: string
  body: string
  status: HelpdeskStatus
  developer_note: string | null
  created_at: string
  updated_at: string
}

export const helpdeskKeys = {
  mine: ["helpdesk", "mine"] as const,
  inbox: ["helpdesk", "inbox"] as const,
  openCount: ["helpdesk", "open-count"] as const,
}

function asRequests(value: unknown): HelpdeskRequest[] {
  return Array.isArray(value) ? (value as HelpdeskRequest[]) : []
}

export async function submitHelpdeskRequest(input: {
  kind: HelpdeskKind
  subject: string
  body: string
}) {
  return callRpc<HelpdeskRequest>("submit_helpdesk_request", {
    request_kind: input.kind,
    request_subject: input.subject,
    request_body: input.body,
  })
}

export async function listMyHelpdeskRequests() {
  return asRequests(await callRpc<unknown>("list_my_helpdesk_requests", {}))
}

export async function listHelpdeskInbox() {
  return asRequests(await callRpc<unknown>("list_helpdesk_inbox", {}))
}

export async function countOpenHelpdeskRequests() {
  const count = await callRpc<number>("count_open_helpdesk_requests", {})
  return typeof count === "number" ? count : 0
}

export async function updateHelpdeskRequest(input: {
  id: string
  status: HelpdeskStatus
  note: string
}) {
  return callRpc<HelpdeskRequest>("update_helpdesk_request", {
    request_id: input.id,
    request_status: input.status,
    request_note: input.note,
  })
}

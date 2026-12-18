/**
 * ALM sidebar profile — linked employee’s today punch, leave balance, and shift.
 * Backed by security-definer RPC so leave-only roles can read their own punches.
 */

import { callRpc } from "@/lib/masters/api"

export const sidebarProfileKeys = {
  all: ["alm", "sidebar-profile"] as const,
  me: ["alm", "sidebar-profile", "me"] as const,
}

export type SidebarProfileEmployee = {
  id: string
  employee_code: string
  full_name: string
  designation: string
  department: string | null
  photo_path: string | null
  status: string
  punch_exempt: boolean
}

export type SidebarProfileAttendance = {
  first_punch_at: string | null
  last_punch_at: string | null
  punch_count: number
}

export type SidebarProfileLeave = {
  year: number
  leave_type: string
  entitled: number
  used: number
  pending_count: number
}

export type SidebarProfileShift = {
  label: string | null
  start_time: string
  end_time: string
}

export type SidebarProfileLogin = {
  full_name: string
  email: string | null
  role_code: string | null
  role_name: string | null
}

export type SidebarProfile = {
  linked: boolean
  work_date: string
  login?: SidebarProfileLogin | null
  employee: SidebarProfileEmployee | null
  attendance: SidebarProfileAttendance | null
  leave: SidebarProfileLeave | null
  shift: SidebarProfileShift | null
}

/** Own sidebar card payload for the signed-in login. */
export async function getMySidebarProfile(): Promise<SidebarProfile> {
  const data = await callRpc<SidebarProfile>("alm_get_my_sidebar_profile", {})
  return data
}

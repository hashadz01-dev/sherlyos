/**
 * ALM own-profile reads — today punch, leave balance, shift, and month records.
 * Backed by security-definer RPCs so leave-only roles can read their own punches.
 */

import { callRpc } from "@/lib/masters/api"
import type { Holiday, LeaveApplication } from "@/lib/leave/api"

export const sidebarProfileKeys = {
  all: ["alm", "sidebar-profile"] as const,
  me: ["alm", "sidebar-profile", "me"] as const,
}

export const myProfileKeys = {
  all: ["alm", "my-profile"] as const,
  month: (from: string, to: string, deviceSerial: string) =>
    ["alm", "my-profile", from, to, deviceSerial] as const,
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
  employment_type?: string | null
  phone?: string | null
  email?: string | null
  address?: string | null
  date_of_birth?: string | null
  gender?: string | null
  work_location?: string | null
  date_of_joining?: string | null
  date_of_exit?: string | null
  emergency_contact_name?: string | null
  emergency_contact_phone?: string | null
  employment_notes?: string | null
  is_non_phone_user?: boolean | null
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
  break_minutes?: number | null
  working_days?: number[] | null
  weekly_off?: number | null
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

/** One IST day of the signed-in employee’s punches (all devices, or one selected serial). */
export type MyProfilePunchDay = {
  work_date: string
  first_punch_at: string
  last_punch_at: string
  punch_count: number
}

export type MyProfileDevice = {
  serial_number: string
  device_name: string
  location: string | null
}

export type MyProfile = SidebarProfile & {
  from_date: string
  to_date: string
  punches: MyProfilePunchDay[]
  leave_applications: LeaveApplication[]
  holidays: Holiday[]
  devices: MyProfileDevice[]
}

/** Own sidebar card payload for the signed-in login. */
export async function getMySidebarProfile(): Promise<SidebarProfile> {
  const data = await callRpc<SidebarProfile>("alm_get_my_sidebar_profile", {})
  return data
}

export type UpdateMyProfileInput = {
  full_name: string
  phone: string | null
  email: string | null
  date_of_birth: string | null
  gender: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  address: string | null
}

/**
 * Own profile page payload for an inclusive IST date window.
 * @param fromDate - Start yyyy-mm-dd
 * @param toDate - End yyyy-mm-dd
 * @param deviceSerial - Punch-in device serial, or `all` to merge every device
 */
export async function getMyProfile(
  fromDate: string,
  toDate: string,
  deviceSerial: string | "all" = "all",
): Promise<MyProfile> {
  const data = await callRpc<MyProfile>("alm_get_my_profile", {
    p_from: fromDate,
    p_to: toDate,
    p_device_serial: deviceSerial === "all" ? null : deviceSerial,
  })
  return {
    ...data,
    punches: data.punches ?? [],
    leave_applications: data.leave_applications ?? [],
    holidays: data.holidays ?? [],
    devices: data.devices ?? [],
  }
}

/**
 * Save the signed-in employee’s own contact and personal fields.
 * HR-controlled columns stay on the admin employee form.
 */
export async function updateMyProfile(input: UpdateMyProfileInput): Promise<void> {
  await callRpc<void>("alm_update_my_profile", {
    p_full_name: input.full_name,
    p_phone: input.phone,
    p_email: input.email,
    p_date_of_birth: input.date_of_birth,
    p_gender: input.gender,
    p_emergency_contact_name: input.emergency_contact_name,
    p_emergency_contact_phone: input.emergency_contact_phone,
    p_address: input.address,
  })
}

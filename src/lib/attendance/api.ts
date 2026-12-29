/**
 * ALM punch attendance API: device and punch reads through RLS, the mapping RPC, and the
 * manual sync through the attendance-sync Edge Function. The browser never holds the
 * eTimeTrack login or the cron secret; the function does.
 */

import { FunctionsHttpError } from "@supabase/supabase-js"
import { callRpc } from "@/lib/masters/api"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { isPunchInDevice } from "@/lib/attendance/rules"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

export const attendanceKeys = {
  all: ["attendance"] as const,
  devices: ["attendance", "devices"] as const,
  deviceUsers: (serial: string, workDate: string) =>
    ["attendance", "device-users", serial, workDate] as const,
  /** Distinct device users on one device over a lookback window (mapping screen). */
  deviceUserRoster: (serial: string, lookbackDays: number) =>
    ["attendance", "device-user-roster", serial, lookbackDays] as const,
  /** Saved device-user → employee links. */
  mappings: ["attendance", "mappings"] as const,
  /** All devices for one IST day — ALM overview KPIs and lists. */
  deviceUsersDay: (workDate: string) =>
    ["attendance", "device-users-day", workDate] as const,
  /** Multi-day device-user rows for overview trend charts. */
  deviceUsersRange: (from: string, to: string) =>
    ["attendance", "device-users-range", from, to] as const,
  /** Staff calendar month for one employee (punches filtered client-side). */
  staffMonth: (employeeId: string, from: string, to: string) =>
    ["attendance", "staff-month", employeeId, from, to] as const,
  daily: (workDate: string) => ["attendance", "daily", workDate] as const,
  /** Manual correction ledger (optional IST day filter). */
  corrections: (workDate: string | "all") =>
    ["attendance", "corrections", workDate] as const,
}

/** Row from attendance_devices (fields the ALM screens show). */
export type AttendanceDevice = {
  serial_number: string
  device_name: string
  location: string | null
  is_active: boolean
  sync_cursor: string | null
  last_synced_at: string | null
  last_sync_error: string | null
}

/**
 * Row from attendance_device_user_daily: one device user ID on one device for one IST day.
 * first_punch_at is the in punch; last_punch_at is the out punch when punch_count > 1.
 */
export type DeviceUserDaily = {
  device_serial: string
  device_user_id: string
  work_date: string
  punch_count: number
  first_punch_at: string
  last_punch_at: string
  employee_id: string | null
}

/**
 * One device user ID seen on a device in the mapping lookback window.
 * employee_id comes from attendance_device_users when a mapping exists.
 */
export type DeviceUserRosterRow = {
  device_serial: string
  device_user_id: string
  punch_count: number
  first_punch_at: string
  last_punch_at: string
  employee_id: string | null
}

/** Saved link from an eTimeTrack device user ID to a CRM employee. */
export type DeviceUserMapping = {
  device_user_id: string
  employee_id: string
}

/** Row from attendance_daily_summary: one mapped employee on one IST day. */
export type DailyPunchRow = {
  employee_id: string
  work_date: string
  first_punch_at: string
  last_punch_at: string
  punch_count: number
}

/** One ledger row from attendance_list_corrections. */
export type AttendanceCorrectionRow = {
  id: string
  employee_id: string
  employee_code: string
  employee_name: string
  work_date: string
  previous_first_punch_at: string | null
  previous_last_punch_at: string | null
  previous_punch_count: number
  new_first_punch_at: string
  new_last_punch_at: string
  reason: string
  corrected_by: string
  corrected_by_name: string
  created_at: string
}

/** Result of a sync run, as returned by the attendance-sync function. */
export type SyncResult = {
  mode: "cron" | "manual"
  results: { serial: string; fetched?: number; inserted?: number; error?: string }[]
}

/**
 * Returns the browser client, or throws when the public Supabase settings are missing.
 * @returns Supabase client
 */
function requireClient() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured in this build.")
  }
  return supabase
}

/**
 * Lists the eTimeTrack punch-in devices, GODOWN and OFFICE, ordered by name.
 * The MANUAL correction serial and DELIVERY-ATTENDANCE are omitted so they never appear as device tabs.
 * @returns Device rows
 */
export async function listAttendanceDevices(): Promise<AttendanceDevice[]> {
  const { data, error } = await requireClient()
    .from("attendance_devices")
    .select(
      "serial_number, device_name, location, is_active, sync_cursor, last_synced_at, last_sync_error",
    )
    .order("device_name")
  if (error) throw new Error(error.message)
  return ((data ?? []) as AttendanceDevice[]).filter((row) =>
    isPunchInDevice(row.serial_number),
  )
}

/**
 * Lists the device user IDs that punched on one device on one IST day, with that day's
 * first (in) and last (out) punch and the mapped employee. Unmapped IDs have a null employee_id.
 * @param serial - Device serial number
 * @param workDate - Date key yyyy-mm-dd in IST
 * @returns Daily rows
 */
export async function listDeviceUserDaily(
  serial: string,
  workDate: string,
): Promise<DeviceUserDaily[]> {
  const { data, error } = await requireClient()
    .from("attendance_device_user_daily")
    .select(
      "device_serial, device_user_id, work_date, punch_count, first_punch_at, last_punch_at, employee_id",
    )
    .eq("device_serial", serial)
    .eq("work_date", workDate)
    .order("device_user_id")
  if (error) throw new Error(error.message)
  return (data ?? []) as DeviceUserDaily[]
}

/**
 * Lists distinct device user IDs that punched on one device in the last N days.
 * Used by Attendance mapping so the screen is not tied to a single work date.
 * Mapping is read from attendance_device_users (authoritative), not punch backfill alone.
 * @param serial - Device serial number
 * @param lookbackDays - Inclusive window length in days (matches deep sync)
 * @returns Roster rows sorted by device user ID
 */
export async function listDeviceUserRoster(
  serial: string,
  lookbackDays: number,
): Promise<DeviceUserRosterRow[]> {
  const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString()
  const client = requireClient()

  // Page past PostgREST's 1000-row cap so deep-sync windows stay complete
  const [punches, mappings] = await Promise.all([
    fetchAllRows<{ device_serial: string; device_user_id: string; punched_at: string }>(
      (from, to) =>
        client
          .from("attendance_punches")
          .select("device_serial, device_user_id, punched_at")
          .eq("device_serial", serial)
          .gte("punched_at", since)
          .order("device_user_id")
          .order("punched_at")
          .range(from, to),
    ),
    client.from("attendance_device_users").select("device_user_id, employee_id"),
  ])

  if (mappings.error) throw new Error(mappings.error.message)

  const mappingByUser = new Map(
    ((mappings.data ?? []) as DeviceUserMapping[]).map((row) => [
      row.device_user_id,
      row.employee_id,
    ]),
  )

  // Collapse raw punches into one roster row per device user ID
  const byUser = new Map<string, DeviceUserRosterRow>()
  for (const punch of punches) {
    const deviceUserId = String(punch.device_user_id)
    const punchedAt = String(punch.punched_at)
    const existing = byUser.get(deviceUserId)
    if (!existing) {
      byUser.set(deviceUserId, {
        device_serial: serial,
        device_user_id: deviceUserId,
        punch_count: 1,
        first_punch_at: punchedAt,
        last_punch_at: punchedAt,
        employee_id: mappingByUser.get(deviceUserId) ?? null,
      })
      continue
    }
    existing.punch_count += 1
    if (punchedAt < existing.first_punch_at) existing.first_punch_at = punchedAt
    if (punchedAt > existing.last_punch_at) existing.last_punch_at = punchedAt
  }

  return Array.from(byUser.values()).sort((a, b) =>
    a.device_user_id.localeCompare(b.device_user_id, undefined, { numeric: true }),
  )
}

/**
 * Lists every saved device-user → employee mapping.
 * @returns Mapping rows
 */
export async function listDeviceUserMappings(): Promise<DeviceUserMapping[]> {
  const { data, error } = await requireClient()
    .from("attendance_device_users")
    .select("device_user_id, employee_id")
    .order("device_user_id")
  if (error) throw new Error(error.message)
  return (data ?? []) as DeviceUserMapping[]
}

/**
 * Lists every device-user day across all devices for one IST date.
 * Used by the ALM overview when godown/campus filters are applied client-side.
 * @param workDate - Date key yyyy-mm-dd in IST
 */
export async function listDeviceUserDailyForDate(
  workDate: string,
): Promise<DeviceUserDaily[]> {
  const client = requireClient()
  // Page past PostgREST's 1000-row cap if a day ever has more device-user rows.
  return fetchAllRows<DeviceUserDaily>((from, to) =>
    client
      .from("attendance_device_user_daily")
      .select(
        "device_serial, device_user_id, work_date, punch_count, first_punch_at, last_punch_at, employee_id",
      )
      .eq("work_date", workDate)
      .order("last_punch_at", { ascending: false })
      .order("device_serial")
      .order("device_user_id")
      .range(from, to),
  )
}

/**
 * Lists device-user day rows for an inclusive IST date window (trend charts).
 * @param fromDate - Start yyyy-mm-dd IST
 * @param toDate - End yyyy-mm-dd IST
 */
export async function listDeviceUserDailyRange(
  fromDate: string,
  toDate: string,
): Promise<DeviceUserDaily[]> {
  const client = requireClient()
  // Month-to-date can exceed 1000 device-user-day rows. Without paging, later
  // dates (including today) never arrive and the trend treats them as No punch.
  return fetchAllRows<DeviceUserDaily>((from, to) =>
    client
      .from("attendance_device_user_daily")
      .select(
        "device_serial, device_user_id, work_date, punch_count, first_punch_at, last_punch_at, employee_id",
      )
      .gte("work_date", fromDate)
      .lte("work_date", toDate)
      .order("work_date")
      .order("device_serial")
      .order("device_user_id")
      .range(from, to),
  )
}

/**
 * Lists mapped punches for one IST day, one row per employee.
 * @param workDate - Date key yyyy-mm-dd in IST
 * @returns Daily rows
 */
export async function listDailyPunches(workDate: string): Promise<DailyPunchRow[]> {
  const { data, error } = await requireClient()
    .from("attendance_daily_summary")
    .select("employee_id, work_date, first_punch_at, last_punch_at, punch_count")
    .eq("work_date", workDate)
  if (error) throw new Error(error.message)
  return (data ?? []) as DailyPunchRow[]
}

/**
 * Manual In/Out correction for one employee on one IST day.
 * Rewrites punch timestamps and appends the corrections ledger.
 */
export async function correctEmployeeAttendanceDay(input: {
  employeeId: string
  workDate: string
  inTime: string
  outTime?: string | null
  reason: string
}): Promise<string> {
  const id = await callRpc<string>("attendance_correct_employee_day", {
    p_employee_id: input.employeeId,
    p_work_date: input.workDate,
    p_in_time: input.inTime,
    p_out_time: input.outTime?.trim() ? input.outTime : null,
    p_reason: input.reason,
  })
  return id
}

/** Corrections ledger for one IST day, or the latest rows when workDate is omitted. */
export async function listAttendanceCorrections(
  workDate?: string | null,
): Promise<AttendanceCorrectionRow[]> {
  const rows = await callRpc<AttendanceCorrectionRow[] | null>("attendance_list_corrections", {
    p_work_date: workDate?.trim() ? workDate : null,
  })
  return rows ?? []
}

/**
 * Links a device user ID to an employee. The RPC also backfills that ID's earlier punches.
 * @param deviceUserId - eTimeTrack employee code (the device user ID)
 * @param employeeId - CRM employee UUID
 */
export async function mapDeviceUser(deviceUserId: string, employeeId: string): Promise<void> {
  await callRpc<void>("attendance_map_device_user", {
    p_device_user_id: deviceUserId,
    p_employee_id: employeeId,
  })
}

/**
 * Asks the sync function to pull punches now. Scope a run with a device serial, or set
 * lookbackDays for a deep sync.
 * @param options - Optional device serial and deep-sync window in days
 * @returns Per-device outcome
 */
export async function runAttendanceSync(options: {
  serialNumber?: string
  lookbackDays?: number
}): Promise<SyncResult> {
  const body: Record<string, unknown> = {}
  if (options.serialNumber) body.serial_number = options.serialNumber
  if (options.lookbackDays) body.lookback_days = options.lookbackDays

  const { data, error } = await requireClient().functions.invoke("attendance-sync", { body })
  if (error) throw new Error(await readFunctionError(error))
  return data as SyncResult
}

/**
 * Reads the message the sync function returned on a non-2xx response. Falls back to the
 * client's generic message when the body can't be read.
 * @param error - Error from functions.invoke
 * @returns Human-readable message
 */
async function readFunctionError(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = (await error.context.json()) as { error?: string }
      if (body.error) return body.error
    } catch {
      // Body was not JSON; use the generic message below
    }
  }
  return error instanceof Error ? error.message : "Sync failed."
}

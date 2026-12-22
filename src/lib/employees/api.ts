/**
 * M8.3 HR employees API — directory + profile via table reads / RPCs.
 * Statutory fields only through gated get/upsert RPCs.
 */

import { callRpc, isMissingDatabaseObject } from "@/lib/masters/api"
import {
  stripStatutoryFromDirectoryRow,
  type EmployeeStatus,
  type EmploymentType,
} from "@/lib/employees/rules"
import { fetchAllRows } from "@/lib/supabase/fetch-all"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { toUserRpcMessage } from "@/lib/rpc/user-error"

export const employeeKeys = {
  all: ["hr-employees"] as const,
  directory: (filters: string) => ["hr-employees", "directory", filters] as const,
  detail: (id: string) => ["hr-employees", "detail", id] as const,
  statutory: (id: string) => ["hr-employees", "statutory", id] as const,
  events: (id: string) => ["hr-employees", "events", id] as const,
  documents: (id: string) => ["hr-employees", "documents", id] as const,
  linkableProfiles: ["hr-employees", "linkable-profiles"] as const,
  /** Current shift start/end per employee — ALM register / out-window checks. */
  currentShifts: ["hr-employees", "current-shifts"] as const,
}

export type EmployeeDirectoryRow = {
  id: string
  employee_code: string
  full_name: string
  designation: string
  designation_source: string | null
  employment_type: EmploymentType | string
  status: EmployeeStatus | string
  phone: string | null
  email: string | null
  branch_id: string | null
  branch_code: string | null
  branch_name: string | null
  auth_user_id: string | null
  login_linked: boolean
  date_of_joining: string | null
  /** Storage path or legacy URL; resolve with resolveEmployeePhotoUrl for display. */
  photo_path: string | null
  /** HR-only; UI hides this from the employee's own login. */
  is_immigrant_worker: boolean
  department: string | null
}

export type EmployeeShift = {
  id: string
  employee_id: string
  shift_label: string
  start_time: string
  end_time: string
  break_minutes: number
  working_days: number[]
  weekly_off: number | null
  effective_from: string
  is_current: boolean
}

export type EmployeeRecord = {
  id: string
  employee_code: string
  full_name: string
  designation: string
  designation_source: string | null
  employment_type: string
  status: string
  department: string | null
  date_of_birth: string | null
  gender: string | null
  phone: string | null
  email: string | null
  address: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  branch_id: string | null
  work_location: string | null
  reporting_manager_employee_id: string | null
  date_of_joining: string | null
  date_of_exit: string | null
  employment_notes: string | null
  photo_path: string | null
  auth_user_id: string | null
  /** True when this employee does not use a phone / staff app. */
  is_non_phone_user: boolean
  /** HR-only immigrant worker flag; hidden from the employee's own login. */
  is_immigrant_worker: boolean
  created_at: string
  updated_at: string
}

export type EmployeeStatutory = {
  employee_id: string
  pan: string | null
  uan: string | null
  epf_member_id: string | null
  esic_number: string | null
  bank_account_number: string | null
  bank_ifsc: string | null
  bank_name: string | null
  pf_applicable: boolean
  esi_applicable: boolean
  pt_applicable: boolean
  pf_enrolled_on: string | null
  esi_enrolled_on: string | null
  salary_structure_ref: string | null
  basic_salary_ref: number | null
  /** Fixed DA for the HR package (not month-variable). */
  da_ref: number | null
  /** Fixed HRA for the HR package (not month-variable). */
  hra_ref: number | null
  /** Static employee PF contribution shown on the profile. */
  pf_contribution_ref: number | null
  /** Static employee ESI contribution shown on the profile. */
  esi_contribution_ref: number | null
  allowances_notes: string | null
  deductions_notes: string | null
  updated_at: string | null
}

export type EmployeeDocumentMeta = {
  id: string
  employee_id: string
  document_type: string
  storage_path: string
  file_name: string | null
  status: string
  uploaded_at: string
}

export type EmployeeEvent = {
  id: string
  employee_id: string
  actor_id: string | null
  action: string
  metadata: Record<string, unknown>
  occurred_at: string
}

export type ProvisionLoginResult = {
  createdCount: number
  skippedCount: number
  failedCount: number
  created: Array<{ employeeId: string; email: string; roles: string[] }>
  skipped: Array<{ employeeId: string; reason: string }>
  failed: Array<{ employeeId: string; error: string }>
}

export type EmployeeProfileBundle = {
  employee: EmployeeRecord
  shift: EmployeeShift | null
  branch: { id: string; code: string; name: string } | null
}

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  return supabase
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

/** Soft-fail when M8.3 migration is not applied yet. */
export function isHrEmployeesUnavailable(error: unknown) {
  return isMissingDatabaseObject(error)
}

/**
 * Current shift clocks for every employee (ALM Complete / waiting out window).
 * Missing rows fall back to DEFAULT_SHIFT_* in attendance rules.
 */
export async function listCurrentEmployeeShifts(): Promise<
  Pick<EmployeeShift, "employee_id" | "start_time" | "end_time">[]
> {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("employee_shifts")
        .select("employee_id, start_time, end_time")
        .eq("is_current", true)
        .order("employee_id")
        .range(from, to),
    )
    return rows as Pick<EmployeeShift, "employee_id" | "start_time" | "end_time">[]
  } catch (error) {
    if (isHrEmployeesUnavailable(error)) return []
    throw error
  }
}

export async function listEmployeeDirectory(): Promise<EmployeeDirectoryRow[]> {
  const supabase = client()
  try {
    const rows = await fetchAllRows((from, to) =>
      supabase
        .from("employees")
        .select(
          "id, employee_code, full_name, designation, designation_source, employment_type, status, department, phone, email, branch_id, auth_user_id, date_of_joining, photo_path, is_immigrant_worker, branches(id, code, name)",
        )
        // Directory shows EMP-0001… in code order (not A–Z by name)
        .order("employee_code")
        .order("id")
        .range(from, to),
    )

    return rows.map((raw) => {
      const safe = stripStatutoryFromDirectoryRow(
        raw as Record<string, unknown>,
      ) as typeof raw & {
        branches?: { id: string; code: string; name: string } | { id: string; code: string; name: string }[] | null
      }
      const branch = one(safe.branches)
      return {
        id: String(safe.id),
        employee_code: String(safe.employee_code),
        full_name: String(safe.full_name),
        designation: String(safe.designation),
        designation_source: (safe.designation_source as string | null) ?? null,
        employment_type: String(safe.employment_type ?? "permanent"),
        status: String(safe.status ?? "active"),
        phone: (safe.phone as string | null) ?? null,
        email: (safe.email as string | null) ?? null,
        branch_id: (safe.branch_id as string | null) ?? null,
        branch_code: branch?.code ?? null,
        branch_name: branch?.name ?? null,
        auth_user_id: (safe.auth_user_id as string | null) ?? null,
        login_linked: Boolean(safe.auth_user_id),
        date_of_joining: (safe.date_of_joining as string | null) ?? null,
        photo_path: (safe.photo_path as string | null) ?? null,
        is_immigrant_worker: Boolean(safe.is_immigrant_worker),
        department: (safe.department as string | null) ?? null,
      }
    })
  } catch (error) {
    if (isHrEmployeesUnavailable(error)) return []
    throw error
  }
}

export async function getEmployeeProfile(
  employeeId: string,
): Promise<EmployeeProfileBundle | null> {
  const supabase = client()
  const { data, error } = await supabase
    .from("employees")
    .select(
      "id, employee_code, full_name, designation, designation_source, employment_type, status, department, date_of_birth, gender, phone, email, address, emergency_contact_name, emergency_contact_phone, branch_id, work_location, reporting_manager_employee_id, date_of_joining, date_of_exit, employment_notes, photo_path, auth_user_id, is_non_phone_user, is_immigrant_worker, created_at, updated_at, branches(id, code, name)",
    )
    .eq("id", employeeId)
    .maybeSingle()

  if (error) {
    if (isHrEmployeesUnavailable(error)) return null
    throw new Error(toUserRpcMessage(error))
  }
  if (!data) return null

  const employee = data as EmployeeRecord & {
    branches?: { id: string; code: string; name: string } | { id: string; code: string; name: string }[] | null
  }
  const branch = one(employee.branches)

  const shiftResult = await supabase
    .from("employee_shifts")
    .select(
      "id, employee_id, shift_label, start_time, end_time, break_minutes, working_days, weekly_off, effective_from, is_current",
    )
    .eq("employee_id", employeeId)
    .eq("is_current", true)
    .maybeSingle()

  if (shiftResult.error && !isHrEmployeesUnavailable(shiftResult.error)) {
    throw new Error(toUserRpcMessage(shiftResult.error))
  }

  return {
    employee: {
      id: employee.id,
      employee_code: employee.employee_code,
      full_name: employee.full_name,
      designation: employee.designation,
      designation_source: employee.designation_source,
      employment_type: employee.employment_type,
      status: employee.status,
      department: employee.department,
      date_of_birth: employee.date_of_birth,
      gender: employee.gender,
      phone: employee.phone,
      email: employee.email,
      address: employee.address,
      emergency_contact_name: employee.emergency_contact_name,
      emergency_contact_phone: employee.emergency_contact_phone,
      branch_id: employee.branch_id,
      work_location: employee.work_location,
      reporting_manager_employee_id: employee.reporting_manager_employee_id,
      date_of_joining: employee.date_of_joining,
      date_of_exit: employee.date_of_exit,
      employment_notes: employee.employment_notes,
      photo_path: employee.photo_path,
      auth_user_id: employee.auth_user_id,
      is_non_phone_user: Boolean(employee.is_non_phone_user),
      is_immigrant_worker: Boolean(employee.is_immigrant_worker),
      created_at: employee.created_at,
      updated_at: employee.updated_at,
    },
    shift: (shiftResult.data as EmployeeShift | null) ?? null,
    branch: branch ? { id: branch.id, code: branch.code, name: branch.name } : null,
  }
}

export type CreateEmployeeInput = {
  employee_code: string
  full_name: string
  designation: string
  designation_source?: string | null
  department?: string | null
  employment_type?: string
  phone?: string | null
  email?: string | null
  address?: string | null
  emergency_contact_name?: string | null
  emergency_contact_phone?: string | null
  branch_id?: string | null
  work_location?: string | null
  date_of_joining?: string | null
  date_of_birth?: string | null
  gender?: string | null
  employment_notes?: string | null
  shift_label?: string
  shift_start?: string
  shift_end?: string
  break_minutes?: number
  working_days?: number[]
  weekly_off?: number | null
}

export async function createEmployeeRecord(input: CreateEmployeeInput) {
  return callRpc<string>("create_employee_record", {
    p_employee_code: input.employee_code,
    p_full_name: input.full_name,
    p_designation: input.designation,
    p_designation_source: input.designation_source ?? null,
    p_department: input.department ?? null,
    p_employment_type: input.employment_type ?? "permanent",
    p_phone: input.phone ?? null,
    p_email: input.email ?? null,
    p_address: input.address ?? null,
    p_emergency_contact_name: input.emergency_contact_name ?? null,
    p_emergency_contact_phone: input.emergency_contact_phone ?? null,
    p_branch_id: input.branch_id ?? null,
    p_work_location: input.work_location ?? null,
    p_date_of_joining: input.date_of_joining ?? null,
    p_date_of_birth: input.date_of_birth ?? null,
    p_gender: input.gender ?? null,
    p_employment_notes: input.employment_notes ?? null,
    p_shift_label: input.shift_label ?? "Standard",
    p_shift_start: input.shift_start ?? "08:30",
    p_shift_end: input.shift_end ?? "17:30",
    p_break_minutes: input.break_minutes ?? 60,
    p_working_days: input.working_days ?? [1, 2, 3, 4, 5, 6],
    p_weekly_off: input.weekly_off ?? 0,
  })
}

export type UpdateEmployeeInput = {
  employee_id: string
  full_name: string
  designation: string
  department?: string | null
  employment_type?: string
  phone?: string | null
  email?: string | null
  address?: string | null
  emergency_contact_name?: string | null
  emergency_contact_phone?: string | null
  branch_id?: string | null
  work_location?: string | null
  date_of_joining?: string | null
  date_of_exit?: string | null
  date_of_birth?: string | null
  gender?: string | null
  employment_notes?: string | null
  employee_code?: string | null
}

export async function updateEmployeeRecord(input: UpdateEmployeeInput) {
  return callRpc<void>("update_employee_record", {
    p_employee_id: input.employee_id,
    p_full_name: input.full_name,
    p_designation: input.designation,
    p_department: input.department ?? null,
    p_employment_type: input.employment_type ?? "permanent",
    p_phone: input.phone ?? null,
    p_email: input.email ?? null,
    p_address: input.address ?? null,
    p_emergency_contact_name: input.emergency_contact_name ?? null,
    p_emergency_contact_phone: input.emergency_contact_phone ?? null,
    p_branch_id: input.branch_id ?? null,
    p_work_location: input.work_location ?? null,
    p_date_of_joining: input.date_of_joining ?? null,
    p_date_of_exit: input.date_of_exit ?? null,
    p_date_of_birth: input.date_of_birth ?? null,
    p_gender: input.gender ?? null,
    p_employment_notes: input.employment_notes ?? null,
    p_employee_code: input.employee_code ?? null,
  })
}

export async function setHrEmployeeActive(employeeId: string, active: boolean) {
  return callRpc<void>("set_hr_employee_active", {
    p_employee_id: employeeId,
    p_active: active,
  })
}

/** Permanently remove an inactive employee profile. */
export async function deleteHrEmployee(employeeId: string) {
  return callRpc<void>("delete_hr_employee", {
    p_employee_id: employeeId,
  })
}

/** Tick / untick non-phone user on the employee profile. */
export async function setEmployeeNonPhoneUser(
  employeeId: string,
  isNonPhoneUser: boolean,
) {
  return callRpc<void>("set_employee_non_phone_user", {
    p_employee_id: employeeId,
    p_is_non_phone_user: isNonPhoneUser,
  })
}

/** Tick / untick immigrant worker from Edit profile. */
export async function setEmployeeImmigrantWorker(
  employeeId: string,
  isImmigrantWorker: boolean,
) {
  return callRpc<void>("set_employee_immigrant_worker", {
    p_employee_id: employeeId,
    p_is_immigrant_worker: isImmigrantWorker,
  })
}

export async function upsertEmployeeShift(input: {
  employee_id: string
  shift_label: string
  start_time: string
  end_time: string
  break_minutes?: number
  working_days?: number[]
  weekly_off?: number | null
  effective_from?: string | null
}) {
  return callRpc<string>("upsert_employee_shift", {
    p_employee_id: input.employee_id,
    p_shift_label: input.shift_label,
    p_start_time: input.start_time,
    p_end_time: input.end_time,
    p_break_minutes: input.break_minutes ?? 60,
    p_working_days: input.working_days ?? [1, 2, 3, 4, 5, 6],
    p_weekly_off: input.weekly_off ?? 0,
    p_effective_from: input.effective_from ?? null,
  })
}

export async function getEmployeeStatutory(employeeId: string) {
  try {
    return await callRpc<EmployeeStatutory | null>("get_employee_statutory", {
      p_employee_id: employeeId,
    })
  } catch (error) {
    if (isHrEmployeesUnavailable(error)) return null
    throw error
  }
}

export async function upsertEmployeeStatutory(
  input: Partial<EmployeeStatutory> & { employee_id: string },
) {
  return callRpc<void>("upsert_employee_statutory", {
    p_employee_id: input.employee_id,
    p_pan: input.pan ?? null,
    p_uan: input.uan ?? null,
    p_epf_member_id: input.epf_member_id ?? null,
    p_esic_number: input.esic_number ?? null,
    p_bank_account_number: input.bank_account_number ?? null,
    p_bank_ifsc: input.bank_ifsc ?? null,
    p_bank_name: input.bank_name ?? null,
    p_pf_applicable: input.pf_applicable ?? false,
    p_esi_applicable: input.esi_applicable ?? false,
    p_pt_applicable: input.pt_applicable ?? false,
    p_pf_enrolled_on: input.pf_enrolled_on ?? null,
    p_esi_enrolled_on: input.esi_enrolled_on ?? null,
    p_salary_structure_ref: input.salary_structure_ref ?? null,
    p_basic_salary_ref: input.basic_salary_ref ?? null,
    p_da_ref: input.da_ref ?? null,
    p_hra_ref: input.hra_ref ?? null,
    p_pf_contribution_ref: input.pf_contribution_ref ?? null,
    p_esi_contribution_ref: input.esi_contribution_ref ?? null,
    p_allowances_notes: input.allowances_notes ?? null,
    p_deductions_notes: input.deductions_notes ?? null,
  })
}

export async function linkEmployeeAuthUser(employeeId: string, authUserId: string) {
  return callRpc<void>("link_employee_auth_user", {
    p_employee_id: employeeId,
    p_auth_user_id: authUserId,
  })
}

export async function unlinkEmployeeAuthUser(employeeId: string) {
  return callRpc<void>("unlink_employee_auth_user", {
    p_employee_id: employeeId,
  })
}

export async function importEmployeesBatch(rows: Record<string, unknown>[]) {
  return callRpc<{
    created_count: number
    created_ids: string[]
    errors: Array<{ row: number; full_name?: string; error: string }>
  }>("import_employees_batch", { p_rows: rows })
}

export async function listEmployeeEvents(employeeId: string): Promise<EmployeeEvent[]> {
  const supabase = client()
  try {
    const { data, error } = await supabase
      .from("employee_events")
      .select("id, employee_id, actor_id, action, metadata, occurred_at")
      .eq("employee_id", employeeId)
      .order("occurred_at", { ascending: false })
      .limit(100)
    if (error) throw error
    return (data ?? []) as EmployeeEvent[]
  } catch (error) {
    if (isHrEmployeesUnavailable(error)) return []
    throw new Error(toUserRpcMessage(error instanceof Error ? error : { message: String(error) }))
  }
}

export async function listEmployeeDocuments(
  employeeId: string,
): Promise<EmployeeDocumentMeta[]> {
  const supabase = client()
  try {
    const { data, error } = await supabase
      .from("employee_documents")
      .select("id, employee_id, document_type, storage_path, file_name, status, uploaded_at")
      .eq("employee_id", employeeId)
      .order("uploaded_at", { ascending: false })
    if (error) throw error
    return (data ?? []) as EmployeeDocumentMeta[]
  } catch (error) {
    if (isHrEmployeesUnavailable(error)) return []
    throw new Error(toUserRpcMessage(error instanceof Error ? error : { message: String(error) }))
  }
}

/** Active Auth profiles that can be linked (not already claimed by another HR row). */
export async function listLinkableProfiles(exceptEmployeeId?: string | null) {
  const supabase = client()
  const [profilesRes, linkedRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, employee_code, is_active")
      .eq("is_active", true)
      .order("full_name"),
    supabase.from("employees").select("id, auth_user_id").not("auth_user_id", "is", null),
  ])

  if (profilesRes.error) {
    throw new Error(toUserRpcMessage(profilesRes.error))
  }
  // Linked query may fail before migration — treat as empty.
  const linked = linkedRes.error
    ? []
    : ((linkedRes.data ?? []) as { id: string; auth_user_id: string | null }[])

  const taken = new Set(
    linked
      .filter((row) => row.auth_user_id && row.id !== exceptEmployeeId)
      .map((row) => row.auth_user_id as string),
  )

  return (profilesRes.data ?? []).filter((p) => !taken.has(p.id))
}

export async function listActiveBranches() {
  const supabase = client()
  const { data, error } = await supabase
    .from("branches")
    .select("id, code, name, is_active")
    .eq("is_active", true)
    .order("name")
  if (error) throw new Error(toUserRpcMessage(error))
  return data ?? []
}

/** Private bucket for HR profile photos (object path stored on employees.photo_path). */
export const EMPLOYEE_PHOTO_BUCKET = "employee-photos"

function photoExtension(file: File): string {
  if (file.type === "image/png") return "png"
  if (file.type === "image/webp") return "webp"
  return "jpg"
}

/**
 * Resolve a displayable photo URL from employees.photo_path.
 * Supports legacy absolute http(s) values and private storage object paths.
 */
export async function resolveEmployeePhotoUrl(
  photoPath: string | null | undefined,
): Promise<string | null> {
  if (!photoPath) return null
  if (/^https?:\/\//i.test(photoPath) || photoPath.startsWith("blob:")) {
    return photoPath
  }
  const supabase = getSupabaseBrowserClient()
  if (!supabase) return null
  const { data, error } = await supabase.storage
    .from(EMPLOYEE_PHOTO_BUCKET)
    .createSignedUrl(photoPath, 60 * 60)
  if (error || !data?.signedUrl) return null
  return data.signedUrl
}

/**
 * Sign many private photo paths in one Storage call.
 * Legacy http(s)/blob values pass through unchanged.
 */
export async function resolveEmployeePhotoUrls(
  photoPaths: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>()
  const storagePaths: string[] = []
  for (const photoPath of photoPaths) {
    if (!photoPath) continue
    if (/^https?:\/\//i.test(photoPath) || photoPath.startsWith("blob:")) {
      urls.set(photoPath, photoPath)
      continue
    }
    storagePaths.push(photoPath)
  }
  if (storagePaths.length === 0) return urls
  const supabase = getSupabaseBrowserClient()
  if (!supabase) return urls
  const unique = [...new Set(storagePaths)]
  const { data, error } = await supabase.storage
    .from(EMPLOYEE_PHOTO_BUCKET)
    .createSignedUrls(unique, 60 * 60)
  if (error || !data) return urls
  for (const row of data) {
    if (row.path && row.signedUrl) urls.set(row.path, row.signedUrl)
  }
  return urls
}

/**
 * Upload a profile photo for an employee and persist the storage path.
 * Replaces any previous object when a prior storage path is known.
 */
export async function uploadEmployeePhoto(
  employeeId: string,
  file: File,
  previousPath?: string | null,
): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Use a JPEG, PNG, or WebP image")
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Photo must be 5 MB or smaller")
  }

  const supabase = client()
  const objectPath = `${employeeId}/${crypto.randomUUID()}.${photoExtension(file)}`
  const uploaded = await supabase.storage
    .from(EMPLOYEE_PHOTO_BUCKET)
    .upload(objectPath, file, { contentType: file.type, upsert: false })
  if (uploaded.error) {
    throw new Error(toUserRpcMessage(uploaded.error))
  }

  const { error: updateError } = await supabase
    .from("employees")
    .update({ photo_path: objectPath })
    .eq("id", employeeId)
  if (updateError) {
    await supabase.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([objectPath])
    throw new Error(toUserRpcMessage(updateError))
  }

  // Best-effort cleanup of the previous private object.
  if (
    previousPath &&
    previousPath !== objectPath &&
    !/^https?:\/\//i.test(previousPath)
  ) {
    void supabase.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([previousPath])
  }

  return objectPath
}

async function readFunctionError(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "context" in error) {
    const context = (error as { context?: { json?: () => Promise<unknown> } })
      .context
    if (context && typeof context.json === "function") {
      try {
        const body = (await context.json()) as { error?: unknown }
        if (typeof body.error === "string" && body.error.length > 0) {
          return body.error
        }
      } catch {
        return fallback
      }
    }
  }
  return fallback
}

/** Create Auth logins for active employees and link them to the HR row. */
export async function provisionEmployeeLogins(input?: {
  employeeId?: string
  employeeIds?: string[]
  email?: string
}): Promise<ProvisionLoginResult> {
  const supabase = client()
  const result = await supabase.functions.invoke("provision-employee-login", {
    body: input ?? {},
  })
  if (result.error) {
    throw new Error(
      await readFunctionError(result.error, "The login could not be created."),
    )
  }
  const payload = result.data as (ProvisionLoginResult & { error?: string }) | null
  if (payload?.error) throw new Error(payload.error)
  if (!payload) throw new Error("The login could not be created.")
  return payload
}

function assertProfilePhoto(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Use a JPEG, PNG, or WebP image")
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Photo must be 5 MB or smaller")
  }
}

/**
 * Upload the signed-in employee's own profile photo.
 * Storage write is limited to their folder; the path is saved through alm_set_my_profile_photo.
 */
export async function uploadOwnProfilePhoto(
  employeeId: string,
  file: File,
  previousPath?: string | null,
): Promise<string> {
  assertProfilePhoto(file)

  const supabase = client()
  const objectPath = `${employeeId}/${crypto.randomUUID()}.${photoExtension(file)}`
  const uploaded = await supabase.storage
    .from(EMPLOYEE_PHOTO_BUCKET)
    .upload(objectPath, file, { contentType: file.type, upsert: false })
  if (uploaded.error) {
    throw new Error(toUserRpcMessage(uploaded.error))
  }

  try {
    await callRpc<string | null>("alm_set_my_profile_photo", {
      p_photo_path: objectPath,
    })
  } catch (error) {
    await supabase.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([objectPath])
    throw error
  }

  if (
    previousPath &&
    previousPath !== objectPath &&
    !/^https?:\/\//i.test(previousPath)
  ) {
    void supabase.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([previousPath])
  }

  return objectPath
}

/** Clear the signed-in employee's own profile photo. */
export async function clearOwnProfilePhoto(previousPath?: string | null): Promise<void> {
  await callRpc<string | null>("alm_set_my_profile_photo", { p_photo_path: null })
  if (previousPath && !/^https?:\/\//i.test(previousPath)) {
    const supabase = client()
    void supabase.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([previousPath])
  }
}

/** Clear photo_path and remove the private storage object when present. */
export async function removeEmployeePhoto(
  employeeId: string,
  previousPath?: string | null,
): Promise<void> {
  const supabase = client()
  const { error } = await supabase
    .from("employees")
    .update({ photo_path: null })
    .eq("id", employeeId)
  if (error) throw new Error(toUserRpcMessage(error))

  if (previousPath && !/^https?:\/\//i.test(previousPath)) {
    void supabase.storage.from(EMPLOYEE_PHOTO_BUCKET).remove([previousPath])
  }
}

import { createClient } from "jsr:@supabase/supabase-js@2"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const LOGIN_DOMAIN = "sherlysgroup.com"

const DESIGNATION_ROLE: Record<string, string> = {
  "sales executive": "salesperson",
  salesperson: "salesperson",
  "store keeper": "store_keeper",
  storekeeper: "store_keeper",
  driver: "driver",
  // Former godown-manager title now signs in as Store Keeper.
  "godown manager": "store_keeper",
  "senior accountant": "accounts",
  accountant: "accounts",
  "accounts assistant": "accounts",
  accounts: "accounts",
  "assist. manager": "office_manager",
  "assistant manager": "office_manager",
  "office manager": "office_manager",
  helper: "helper",
  "office staff": "office_staff",
}

type ProvisionBody = {
  employeeId?: unknown
  employeeIds?: unknown
  email?: unknown
}

type EmployeeRow = {
  id: string
  employee_code: string
  full_name: string
  designation: string
  status: string
  email: string | null
  phone: string | null
  auth_user_id: string | null
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function starterPasswordFromName(fullName: string) {
  const letters = fullName.replace(/[^A-Za-z]/g, "").toLowerCase()
  return `${(letters + "staff").slice(0, 4)}123#`
}

function roleCodesForDesignation(designation: string) {
  const key = designation.trim().toLowerCase().replace(/\s+/g, " ")
  const code = DESIGNATION_ROLE[key]
  // Employee is not a login role. Unmapped titles, including Owner, get no role here.
  return code ? [code] : []
}

function loginEmailForEmployee(employee: EmployeeRow, override?: string) {
  const chosen = (override || employee.email || "").trim().toLowerCase()
  if (EMAIL_SHAPE.test(chosen)) return chosen
  const code = employee.employee_code.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")
  return `${code}@${LOGIN_DOMAIN}`
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }
  if (request.method !== "POST") {
    return json(405, { error: "Use POST to create a login." })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  const authorization = request.headers.get("Authorization")
  if (!supabaseUrl || !anonKey || !serviceKey || !authorization) {
    return json(401, { error: "Not signed in." })
  }

  let body: ProvisionBody
  try {
    body = (await request.json()) as ProvisionBody
  } catch {
    return json(400, { error: "The request could not be read." })
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userData, error: userError } = await caller.auth.getUser()
  if (userError || !userData.user) {
    return json(401, { error: "Not signed in." })
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: profile } = await admin
    .from("profiles")
    .select("is_active")
    .eq("id", userData.user.id)
    .maybeSingle()
  if (!profile?.is_active) {
    return json(403, { error: "Not authorized." })
  }

  const { data: memberships } = await admin
    .from("user_roles")
    .select("role_id")
    .eq("user_id", userData.user.id)
  const roleIds = (memberships ?? []).map((row) => row.role_id as string)
  if (roleIds.length === 0) {
    return json(403, { error: "Not authorized." })
  }

  const { data: grants } = await admin
    .from("role_permissions")
    .select("permissions(code)")
    .in("role_id", roleIds)
  const codes = new Set<string>()
  for (const grant of grants ?? []) {
    const permission = grant.permissions as
      | { code: string }
      | { code: string }[]
      | null
    const list = Array.isArray(permission)
      ? permission
      : permission
        ? [permission]
        : []
    for (const item of list) {
      if (item?.code) codes.add(item.code)
    }
  }
  if (!codes.has("employees.manage") || !codes.has("roles.assign")) {
    return json(403, { error: "Not authorized." })
  }

  const singleId = text(body.employeeId)
  const manyIds = Array.isArray(body.employeeIds)
    ? body.employeeIds.filter((id): id is string => typeof id === "string")
    : []
  const emailOverride = text(body.email).toLowerCase()

  let query = admin
    .from("employees")
    .select(
      "id, employee_code, full_name, designation, status, email, phone, auth_user_id",
    )
    .eq("status", "active")
    .is("auth_user_id", null)

  if (singleId) {
    query = admin
      .from("employees")
      .select(
        "id, employee_code, full_name, designation, status, email, phone, auth_user_id",
      )
      .eq("id", singleId)
  } else if (manyIds.length > 0) {
    query = query.in("id", manyIds)
  }

  const listed = await query
  if (listed.error) {
    return json(500, { error: "Employees could not be loaded." })
  }

  const created: Array<{ employeeId: string; email: string; roles: string[] }> = []
  const skipped: Array<{ employeeId: string; reason: string }> = []
  const failed: Array<{ employeeId: string; error: string }> = []

  for (const employee of (listed.data ?? []) as EmployeeRow[]) {
    if (employee.status !== "active") {
      skipped.push({ employeeId: employee.id, reason: "inactive" })
      continue
    }
    if (employee.auth_user_id) {
      skipped.push({ employeeId: employee.id, reason: "already_linked" })
      continue
    }

    const email = loginEmailForEmployee(
      employee,
      singleId ? emailOverride : "",
    )
    if (!EMAIL_SHAPE.test(email)) {
      failed.push({ employeeId: employee.id, error: "Enter a valid email address." })
      continue
    }

    const password = starterPasswordFromName(employee.full_name)
    const roles = roleCodesForDesignation(employee.designation)
    if (roles.length === 0) {
      failed.push({
        employeeId: employee.id,
        error: "This designation has no login role.",
      })
      continue
    }

    const existing = await admin
      .from("profiles")
      .select("id")
      .eq("email", email)
      .maybeSingle()

    let userId = existing.data?.id ?? null
    let createdAuth = false

    if (!userId) {
      const createdUser = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: employee.full_name,
          phone_number: employee.phone ?? "",
        },
      })
      if (createdUser.error || !createdUser.data.user) {
        const message = createdUser.error?.message ?? "The login could not be created."
        failed.push({ employeeId: employee.id, error: message })
        continue
      }
      userId = createdUser.data.user.id
      createdAuth = true
    }

    const alreadyLinked = await admin
      .from("employees")
      .select("id")
      .eq("auth_user_id", userId)
      .maybeSingle()
    if (alreadyLinked.data && alreadyLinked.data.id !== employee.id) {
      if (createdAuth) await admin.auth.admin.deleteUser(userId)
      failed.push({
        employeeId: employee.id,
        error: "That login is already linked to another employee.",
      })
      continue
    }

    let roleFailed = false
    for (const roleCode of roles) {
      const assigned = await caller.rpc("assign_user_role", {
        target_user: userId,
        role_code: roleCode,
      })
      if (assigned.error) {
        roleFailed = true
        failed.push({ employeeId: employee.id, error: assigned.error.message })
        break
      }
    }
    if (roleFailed) {
      if (createdAuth) await admin.auth.admin.deleteUser(userId)
      continue
    }

    const linked = await caller.rpc("link_employee_auth_user", {
      p_employee_id: employee.id,
      p_auth_user_id: userId,
    })
    if (linked.error) {
      if (createdAuth) await admin.auth.admin.deleteUser(userId)
      failed.push({ employeeId: employee.id, error: linked.error.message })
      continue
    }

    if (!employee.email) {
      await admin.from("employees").update({ email }).eq("id", employee.id)
    }

    created.push({ employeeId: employee.id, email, roles })
  }

  return json(200, {
    createdCount: created.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    created,
    skipped,
    failed,
  })
})

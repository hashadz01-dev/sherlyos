import { createClient } from "jsr:@supabase/supabase-js@2"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
}

type UpdateEmployeeBody = {
  userId?: unknown
  fullName?: unknown
  email?: unknown
  phone?: unknown
  roleCode?: unknown
  password?: unknown
  passwordConfirm?: unknown
}

function json(status: number, body: { error?: string; id?: string }) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }

  if (request.method !== "POST") {
    return json(405, { error: "Use POST to update a user." })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  const authorization = request.headers.get("Authorization")

  if (!supabaseUrl || !anonKey || !serviceKey || !authorization) {
    return json(401, { error: "Not signed in." })
  }

  let body: UpdateEmployeeBody
  try {
    body = (await request.json()) as UpdateEmployeeBody
  } catch {
    return json(400, { error: "The request could not be read." })
  }

  const userId = text(body.userId)
  const fullName = text(body.fullName)
  const email = text(body.email).toLowerCase()
  const phone = text(body.phone)
  const roleCode = text(body.roleCode)
  const password = typeof body.password === "string" ? body.password : ""
  const passwordConfirm =
    typeof body.passwordConfirm === "string" ? body.passwordConfirm : ""

  if (!/^[0-9a-f-]{36}$/i.test(userId)) {
    return json(400, { error: "Select a user to edit." })
  }
  if (fullName.length < 1 || fullName.length > 160) {
    return json(400, { error: "Enter the employee's name." })
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(400, { error: "Enter a valid email address." })
  }
  if (phone.length < 7 || phone.length > 24 || phone !== phone.trim()) {
    return json(400, { error: "Enter a phone number." })
  }
  if (!/^[a-z0-9_]+$/.test(roleCode)) {
    return json(400, { error: "Select a user role." })
  }
  if (roleCode === "damage_verifier" || roleCode === "statutory_verifier") {
    return json(400, { error: "Select a user role." })
  }
  if (password.length > 0) {
    if (password.length < 8 || password.length > 72) {
      return json(400, { error: "Password must be 8 to 72 characters." })
    }
    if (password !== passwordConfirm) {
      return json(400, { error: "Password and re-typed password do not match." })
    }
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userData, error: userError } = await caller.auth.getUser()
  if (userError || !userData.user) {
    return json(401, { error: "Not signed in." })
  }
  if (userData.user.id === userId) {
    return json(403, { error: "You cannot edit your own account here." })
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("is_active")
    .eq("id", userData.user.id)
    .maybeSingle()

  if (profileError || !profile?.is_active) {
    return json(403, { error: "Not authorized." })
  }

  const { data: memberships, error: membershipError } = await admin
    .from("user_roles")
    .select("role_id")
    .eq("user_id", userData.user.id)

  if (membershipError) {
    return json(500, { error: "The user could not be updated." })
  }

  const roleIds = (memberships ?? []).map((row) => row.role_id as string)
  if (roleIds.length === 0) {
    return json(403, { error: "Not authorized." })
  }

  const { data: grants, error: grantError } = await admin
    .from("role_permissions")
    .select("permissions(code)")
    .in("role_id", roleIds)

  if (grantError) {
    return json(500, { error: "The user could not be updated." })
  }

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

  const authPatch: {
    email: string
    user_metadata: { full_name: string; phone_number: string }
    password?: string
    email_confirm?: boolean
  } = {
    email,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone_number: phone },
  }
  if (password.length > 0) {
    authPatch.password = password
  }

  const updated = await admin.auth.admin.updateUserById(userId, authPatch)
  if (updated.error) {
    const message = updated.error.message ?? ""
    if (/already|registered|exists/i.test(message)) {
      return json(409, { error: "A user with this email already exists." })
    }
    return json(400, {
      error: message || "The user could not be updated.",
    })
  }

  // Profiles are not writable by service_role; use the caller JWT RPC.
  const directory = await caller.rpc("update_employee_directory_profile", {
    target_user: userId,
    next_full_name: fullName,
    next_phone: phone,
    next_email: email,
  })
  if (directory.error) {
    return json(400, { error: directory.error.message })
  }

  const replaced = await caller.rpc("replace_user_role", {
    target_user: userId,
    role_code: roleCode,
  })
  if (replaced.error) {
    return json(400, { error: replaced.error.message })
  }

  return json(200, { id: userId })
})

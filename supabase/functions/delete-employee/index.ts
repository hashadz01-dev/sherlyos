import { createClient } from "jsr:@supabase/supabase-js@2"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
}

type DeleteEmployeeBody = {
  userId?: unknown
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
    return json(405, { error: "Use POST to delete a user." })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  const authorization = request.headers.get("Authorization")

  if (!supabaseUrl || !anonKey || !serviceKey || !authorization) {
    return json(401, { error: "Not signed in." })
  }

  let body: DeleteEmployeeBody
  try {
    body = (await request.json()) as DeleteEmployeeBody
  } catch {
    return json(400, { error: "The request could not be read." })
  }

  const userId = text(body.userId)
  if (!/^[0-9a-f-]{36}$/i.test(userId)) {
    return json(400, { error: "Select a user to delete." })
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
    return json(403, { error: "You cannot delete your own account." })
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
    return json(500, { error: "The user could not be deleted." })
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
    return json(500, { error: "The user could not be deleted." })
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

  if (!codes.has("employees.manage")) {
    return json(403, { error: "Not authorized." })
  }

  const prepared = await caller.rpc("prepare_employee_deletion", {
    target_user: userId,
  })
  if (prepared.error) {
    return json(400, { error: prepared.error.message })
  }

  const removed = await admin.auth.admin.deleteUser(userId)
  if (removed.error) {
    const message = removed.error.message ?? ""
    if (/foreign key|restrict|violates|referenced/i.test(message)) {
      return json(409, {
        error:
          "This user cannot be permanently deleted because they appear in operational history. Deactivate them from Employees instead.",
      })
    }
    return json(400, {
      error: message || "The user could not be deleted.",
    })
  }

  return json(200, { id: userId })
})

import { expect, test } from "@playwright/test"
import { httpToken, m91Sql, M91_ANON_KEY, M91_API, TINY_PNG, type M91User } from "./m9-1-purchasing-helpers.ts"

/**
 * M9.1A authenticated HTTP validation against the isolated m91 stack. No browser: real JWTs,
 * real PostgREST and Storage, the same surface an attacker with a valid login would use.
 */
test.describe.configure({ mode: "serial", timeout: 90_000 })

const RUN = Date.now().toString(36)
const tokens = {} as Record<M91User, string>

type Reply = { status: number; body: any }

/** Calls a PostgREST function. token = null sends the anonymous key only. */
async function rpc(token: string | null, name: string, args: Record<string, unknown> = {}): Promise<Reply> {
  const response = await fetch(`${M91_API}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: M91_ANON_KEY,
      authorization: `Bearer ${token ?? M91_ANON_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  })
  const text = await response.text()
  let body: any = text
  try { body = JSON.parse(text) } catch { /* keep text */ }
  return { status: response.status, body }
}

/** Calls a PostgREST table endpoint. */
async function rest(token: string | null, method: string, path: string, body?: unknown): Promise<Reply> {
  const response = await fetch(`${M91_API}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: M91_ANON_KEY,
      authorization: `Bearer ${token ?? M91_ANON_KEY}`,
      "content-type": "application/json",
      prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let parsed: any = text
  try { parsed = JSON.parse(text) } catch { /* keep text */ }
  return { status: response.status, body: parsed }
}

/** A refusal is any 4xx whose SQLSTATE matches (or any 4xx when no code is expected). */
function expectRefused(reply: Reply, code?: string) {
  expect(reply.status, JSON.stringify(reply.body)).toBeGreaterThanOrEqual(400)
  // Platform convention: "not found" is SQLSTATE P0002, which PostgREST reports as HTTP 500.
  // It is still a refusal with the same message for forbidden and non-existent rows (no leak).
  if (reply.body?.code === "P0002") expect(["ticket not found", "upload not found"]).toContain(reply.body.message)
  else expect(reply.status).toBeLessThan(500)
  if (code) expect(reply.body?.code, JSON.stringify(reply.body)).toBe(code)
}

const id = (sql: string) => m91Sql(sql, "lookup")
let godown1 = "", godown3 = "", categoryId = ""
let ticketId = "", ticketVersion = 0
let attachmentId = "", attachmentPath = ""

function payload(scope: "godown" | "office", branch: string | null, extra: Record<string, unknown> = {}) {
  return {
    title: `M91 HTTP probe ${RUN}`,
    description: "Authenticated HTTP probe.",
    category_id: categoryId,
    scope_kind: scope,
    branch_id: branch,
    priority: "medium",
    is_financial: true,
    estimated_amount: "250.00",
    justification: "Authenticated HTTP validation.",
    ...extra,
  }
}

/** Counts every stock table and the three operational flags, to prove the run touched neither. */
function stockFingerprint() {
  return m91Sql(
    `select coalesce(string_agg(t.tablename || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', t.tablename), false, true, '')))[1]::text, ',' order by t.tablename), '')
       || ' | ' || (select string_agg(key || '=' || value::text, ',' order by key) from public.app_configuration where key in ('stock.lots.dual_write_enabled','damage.stock_hold_ready','stock.lots.aggregate_only_blocked'))
     from pg_tables t where t.schemaname = 'public' and t.tablename like 'stock\\_%' escape '\\'`,
    "stock fingerprint",
  )
}
let stockBefore = ""

test.beforeAll(async () => {
  for (const user of ["admin", "accounts", "gma", "gma2", "gmb", "gmn", "office", "office0", "sales", "keeper"] as M91User[]) {
    tokens[user] = await httpToken(user)
  }
  godown1 = id("select id from public.branches where code = 'gd_1'")
  godown3 = id("select id from public.branches where code = 'gd_3'")
  categoryId = id("select id from public.pc_categories where name = 'Godown equipment'")
  stockBefore = stockFingerprint()
})

test("anonymous callers are refused on every purchasing function", async () => {
  for (const name of ["pc_get_form_context", "pc_list_tickets", "pc_get_ticket", "pc_save_ticket", "pc_submit_ticket", "pc_cancel_ticket", "pc_add_ticket_comment", "pc_create_ticket_attachment_upload", "pc_finalize_ticket_attachment", "pc_save_category"]) {
    const reply = await rpc(null, name, {})
    expect([401, 403, 404, 400], `${name}: ${JSON.stringify(reply.body)}`).toContain(reply.status)
    expect(reply.status).not.toBe(200)
  }
})

test("Salesperson and Store Keeper (assigned to a godown) are refused everywhere", async () => {
  for (const user of ["sales", "keeper"] as M91User[]) {
    for (const [name, args] of [
      ["pc_get_form_context", {}],
      ["pc_list_tickets", { p_filters: {} }],
      ["pc_save_ticket", { p_ticket_id: null, p_expected_version: null, p_idempotency_key: `m91-${user}-${RUN}-1`, p_payload: payload("office", null) }],
      ["pc_save_category", { p_category_id: null, p_name: "Nope", p_is_active: true }],
    ] as const) {
      expectRefused(await rpc(tokens[user], name, args as Record<string, unknown>), "42501")
    }
  }
})

test("Admin has consolidated oversight but cannot raise tickets", async () => {
  expectRefused(await rpc(tokens.admin, "pc_save_ticket", { p_ticket_id: null, p_expected_version: null, p_idempotency_key: `m91-admin-${RUN}-g`, p_payload: payload("godown", godown1) }), "42501")
  expectRefused(await rpc(tokens.admin, "pc_save_ticket", { p_ticket_id: null, p_expected_version: null, p_idempotency_key: `m91-admin-${RUN}-o`, p_payload: payload("office", null) }), "42501")
  const list = await rpc(tokens.admin, "pc_list_tickets", { p_filters: {} })
  expect(list.status).toBe(200)
  const ctx = await rpc(tokens.admin, "pc_get_form_context")
  expect(ctx.body.can_create).toBe(false)
})

test("Godown Manager raises a ticket over HTTP; a repeated key returns the same ticket", async () => {
  const key = `m91-gma-${RUN}-0001`
  const made = await rpc(tokens.gma, "pc_save_ticket", { p_ticket_id: null, p_expected_version: null, p_idempotency_key: key, p_payload: payload("godown", godown1) })
  expect(made.status, JSON.stringify(made.body)).toBe(200)
  ticketId = made.body.id
  ticketVersion = made.body.version
  expect(made.body.status).toBe("draft")
  const replay = await rpc(tokens.gma, "pc_save_ticket", { p_ticket_id: null, p_expected_version: null, p_idempotency_key: key, p_payload: payload("godown", godown1) })
  expect(replay.body.id).toBe(ticketId)
})

test("raising scope: other godown, office, null branch and unknown scope are refused", async () => {
  const save = (user: M91User, scope: string, branch: string | null, n: string) =>
    rpc(tokens[user], "pc_save_ticket", { p_ticket_id: null, p_expected_version: null, p_idempotency_key: `m91-${user}-${RUN}-${n}`, p_payload: payload(scope as "godown", branch) })
  expectRefused(await save("gmb", "godown", godown1, "x1"), "42501") // another godown
  expectRefused(await save("gma", "office", null, "x2"), "42501") // Godown Manager has no office scope
  expectRefused(await save("gma", "godown", null, "x3"), "23514") // null branch cannot slip through
  expectRefused(await save("accounts", "warehouse", null, "x4"), "23514") // unknown scope
  expectRefused(await save("gmn", "godown", godown1, "x5"), "42501") // no assignment at all
  expectRefused(await save("office0", "godown", godown1, "x6"), "42501") // office-only manager, no godown
  expectRefused(await save("office", "godown", godown1, "x7"), "42501") // explicit godown 3 only
  const ok = await save("office", "godown", godown3, "x8")
  expect(ok.status, JSON.stringify(ok.body)).toBe(200)
  const office = await save("office0", "office", null, "x9")
  expect(office.status, JSON.stringify(office.body)).toBe(200)
})

test("a Godown Manager of another godown cannot read or change the ticket", async () => {
  const other = tokens.gmb
  expectRefused(await rpc(other, "pc_get_ticket", { p_ticket_id: ticketId }), "P0002")
  expectRefused(await rpc(other, "pc_add_ticket_comment", { p_ticket_id: ticketId, p_body: "hello" }), "P0002")
  expectRefused(await rpc(other, "pc_submit_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion }), "P0002")
  expectRefused(await rpc(other, "pc_cancel_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion, p_reason: "not yours" }), "P0002")
  expectRefused(await rpc(other, "pc_create_ticket_attachment_upload", { p_ticket_id: ticketId, p_file_name: "a.png", p_mime_type: "image/png", p_size_bytes: 10, p_label: null }), "P0002")
  expectRefused(await rpc(other, "pc_save_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion, p_idempotency_key: null, p_payload: payload("godown", godown1, { title: "hijack" }) }))
  const list = await rpc(other, "pc_list_tickets", { p_filters: { search: RUN } })
  expect(list.body.items.map((t: { id: string }) => t.id)).not.toContain(ticketId)
})

test("a colleague on the same godown can read but not edit, submit or cancel", async () => {
  const colleague = tokens.gma2
  const read = await rpc(colleague, "pc_get_ticket", { p_ticket_id: ticketId })
  expect(read.status).toBe(200)
  expect(read.body.capabilities.can_edit).toBe(false)
  expect(read.body.capabilities.can_cancel).toBe(false)
  expectRefused(await rpc(colleague, "pc_submit_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion }))
  expectRefused(await rpc(colleague, "pc_cancel_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion, p_reason: "not mine" }))
  expectRefused(await rpc(colleague, "pc_save_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion, p_idempotency_key: null, p_payload: payload("godown", godown1, { title: "colleague edit" }) }))
})

test("direct table access: no writes anywhere, reads follow the same scope", async () => {
  for (const table of ["pc_tickets", "pc_ticket_items", "pc_ticket_events", "pc_ticket_comments", "pc_ticket_attachments", "pc_categories"]) {
    for (const user of ["gma", "accounts", "admin"] as M91User[]) {
      const insert = await rest(tokens[user], "POST", table, { id: "00000000-0000-0000-0000-00000000dead" })
      expect([401, 403, 400, 404], `${table} insert as ${user}: ${JSON.stringify(insert.body)}`).toContain(insert.status)
      const update = await rest(tokens[user], "PATCH", `${table}?id=not.is.null`, { updated_at: "2000-01-01T00:00:00Z" })
      // PostgREST answers 200 with an empty body only when no row was visible/updatable.
      if (update.status === 200) expect(update.body, `${table} update as ${user}`).toEqual([])
      const del = await rest(tokens[user], "DELETE", `${table}?id=not.is.null`)
      if (del.status === 200) expect(del.body, `${table} delete as ${user}`).toEqual([])
    }
  }
  // The row survived every attempt.
  const still = id(`select count(*) from public.pc_tickets where id = '${ticketId}' and title = 'M91 HTTP probe ${RUN}'`)
  expect(still).toBe("1")
  // Reads: owner sees it, other godown and outsiders see nothing, Accounts sees it.
  const own = await rest(tokens.gma, "GET", `pc_tickets?id=eq.${ticketId}&select=id`)
  const other = await rest(tokens.gmb, "GET", `pc_tickets?id=eq.${ticketId}&select=id`)
  const sales = await rest(tokens.sales, "GET", `pc_tickets?id=eq.${ticketId}&select=id`)
  const acc = await rest(tokens.accounts, "GET", `pc_tickets?id=eq.${ticketId}&select=id`)
  expect(own.body).toHaveLength(1)
  expect(acc.body).toHaveLength(1)
  expect(other.status === 200 ? other.body : []).toEqual([])
  expect(sales.status === 200 ? sales.body : []).toEqual([])
})

test("attachments: reserve, upload and finalize by the requester; everyone else is refused", async () => {
  const reserved = await rpc(tokens.gma, "pc_create_ticket_attachment_upload", { p_ticket_id: ticketId, p_file_name: "quote.png", p_mime_type: "image/png", p_size_bytes: TINY_PNG.length, p_label: "HTTP quote" })
  expect(reserved.status, JSON.stringify(reserved.body)).toBe(200)
  attachmentId = reserved.body.id
  attachmentPath = reserved.body.path
  const bucket = reserved.body.bucket
  const upload = (token: string | null, path: string) =>
    fetch(`${M91_API}/storage/v1/object/${bucket}/${path}`, {
      method: "POST",
      headers: { apikey: M91_ANON_KEY, authorization: `Bearer ${token ?? M91_ANON_KEY}`, "content-type": "image/png", "x-upsert": "false" },
      body: TINY_PNG,
    })
  // Another godown manager and an anonymous caller cannot write into the reserved path.
  expect((await upload(tokens.gmb, attachmentPath)).status).toBeGreaterThanOrEqual(400)
  expect((await upload(null, attachmentPath)).status).toBeGreaterThanOrEqual(400)
  // The requester cannot write to a path that was never reserved.
  expect((await upload(tokens.gma, `${ticketId}/${RUN}-unreserved.png`)).status).toBeGreaterThanOrEqual(400)
  // The requester can write the reserved path.
  const ok = await upload(tokens.gma, attachmentPath)
  expect(ok.status, await ok.text()).toBeLessThan(300)
  // A different user cannot finalize it.
  expectRefused(await rpc(tokens.gmb, "pc_finalize_ticket_attachment", { p_attachment_id: attachmentId }))
  const done = await rpc(tokens.gma, "pc_finalize_ticket_attachment", { p_attachment_id: attachmentId })
  expect(done.status, JSON.stringify(done.body)).toBe(200)
  // Retrieval: visible to the godown, to Accounts and to Admin; hidden from other godowns and anonymous.
  const fetchObject = (token: string | null) =>
    fetch(`${M91_API}/storage/v1/object/authenticated/${bucket}/${attachmentPath}`, {
      headers: { apikey: M91_ANON_KEY, authorization: `Bearer ${token ?? M91_ANON_KEY}` },
    })
  for (const user of ["gma", "gma2", "accounts", "admin"] as M91User[]) {
    const response = await fetchObject(tokens[user])
    expect(response.status, `${user} should read the file`).toBe(200)
    expect((await response.arrayBuffer()).byteLength).toBe(TINY_PNG.length)
  }
  for (const who of [tokens.gmb, tokens.sales, tokens.keeper, tokens.office0, null]) {
    expect((await fetchObject(who)).status).toBeGreaterThanOrEqual(400)
  }
})

test("requester visibility ends with the godown assignment (no bypass)", async () => {
  const gmaId = id("select id from auth.users where email = 'gma.m91@example.test'")
  try {
    m91Sql(`delete from public.user_branch_assignments where user_id = '${gmaId}' and branch_id = '${godown1}'`, "unassign")
    expectRefused(await rpc(tokens.gma, "pc_get_ticket", { p_ticket_id: ticketId }), "P0002")
    expectRefused(await rpc(tokens.gma, "pc_add_ticket_comment", { p_ticket_id: ticketId, p_body: "still mine?" }), "P0002")
    const list = await rpc(tokens.gma, "pc_list_tickets", { p_filters: { search: RUN } })
    expect(list.body.items.map((t: { id: string }) => t.id)).not.toContain(ticketId)
    // The stored file is no longer readable either.
    const response = await fetch(`${M91_API}/storage/v1/object/authenticated/purchasing-cost-documents/${attachmentPath}`, {
      headers: { apikey: M91_ANON_KEY, authorization: `Bearer ${tokens.gma}` },
    })
    expect(response.status).toBeGreaterThanOrEqual(400)
  } finally {
    m91Sql(`insert into public.user_branch_assignments (user_id, branch_id) values ('${gmaId}', '${godown1}') on conflict do nothing`, "reassign")
  }
  expect((await rpc(tokens.gma, "pc_get_ticket", { p_ticket_id: ticketId })).status).toBe(200)
})

test("assignee visibility does not bypass the godown restriction", async () => {
  const gmbId = id("select id from auth.users where email = 'gmb.m91@example.test'")
  try {
    m91Sql(`update public.pc_tickets set assignee_id = '${gmbId}' where id = '${ticketId}'`, "assign")
    expectRefused(await rpc(tokens.gmb, "pc_get_ticket", { p_ticket_id: ticketId }), "P0002")
    const list = await rpc(tokens.gmb, "pc_list_tickets", { p_filters: { view: "assigned" } })
    expect(list.body.items.map((t: { id: string }) => t.id)).not.toContain(ticketId)
  } finally {
    m91Sql(`update public.pc_tickets set assignee_id = null where id = '${ticketId}'`, "unassign")
  }
})

test("optimistic concurrency: a stale version is rejected and nothing changes", async () => {
  const stale = await rpc(tokens.gma, "pc_submit_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion + 5 })
  expectRefused(stale, "PT409")
  const submit = await rpc(tokens.gma, "pc_submit_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion })
  expect(submit.status, JSON.stringify(submit.body)).toBe(200)
  // A second submit with the old version is refused, not applied twice.
  expectRefused(await rpc(tokens.gma, "pc_submit_ticket", { p_ticket_id: ticketId, p_expected_version: ticketVersion }))
  const events = id(`select count(*) from public.pc_ticket_events where ticket_id = '${ticketId}' and action = 'submitted'`)
  expect(events).toBe("1")
})

test("no stock table and no operational flag changed during the whole run", async () => {
  expect(stockFingerprint()).toBe(stockBefore)
})
/**
 * M9.1 independent-session races for Purchasing & Cost tickets:
 * double create with one key, submit vs submit, edit vs submit, cancel vs submit.
 * Local Docker only. Zero stock effects. Leaves no tickets behind.
 *
 * Override the target with M91_CONTAINER and M91_DB. The defaults match the other
 * concurrency scripts. The database must already hold migration 20261203120000.
 */
import { spawn } from "node:child_process"

const CONTAINER = process.env.M91_CONTAINER ?? "supabase_db_sherlyos"
const DB = process.env.M91_DB ?? "postgres"
const RUN = Date.now().toString(36)
const PREFIX = `m91c_${RUN}`

/** Runs SQL in one psql session. Resolves with the exit code and combined output. */
function session(sql) {
  return new Promise((resolve) => {
    const child = spawn(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1", "-tA"],
      { stdio: ["pipe", "pipe", "pipe"] },
    )
    let output = ""
    child.stdout.on("data", (chunk) => {
      output += chunk
    })
    child.stderr.on("data", (chunk) => {
      output += chunk
    })
    child.on("close", (code) => resolve({ code, text: output.trim() }))
    child.stdin.end(sql)
  })
}

/** Like session, but a failure is an error. For setup and read-back queries. */
async function psql(sql) {
  const result = await session(sql)
  if (result.code !== 0) throw new Error(result.text || `psql exit ${result.code}`)
  return result.text
}

function lastLine(text) {
  return String(text).split(/\r?\n/).filter(Boolean).at(-1)
}

/** Acts as the given user for the rest of the transaction, the way PostgREST does. */
function jwtSql(userId) {
  return `
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', true);
    select set_config(
      'request.jwt.claims',
      json_build_object('sub', '${userId}'::uuid, 'role', 'authenticated')::text,
      true
    );
  `
}

const ids = {}
const passed = []
function ok(name) {
  passed.push(name)
  console.log(`PASS ${name}`)
}

function ticketIdFrom(text) {
  return String(text).match(/"id"\s*:\s*"([0-9a-f-]+)"/i)?.[1] ?? ""
}

function isConflict(text) {
  return /changed by someone else|PT409|only a draft|only the requester|42501|23514/i.test(text)
}

/** A complete payload, so the ticket can be submitted without further edits. */
function payloadSql(title) {
  return `jsonb_build_object(
    'title', '${title}',
    'description', 'Concurrency check',
    'category_id', (select id from public.pc_categories where code = 'godown_equipment'),
    'scope_kind', 'godown',
    'branch_id', '${ids.branch}'::uuid,
    'priority', 'medium',
    'is_financial', true,
    'estimated_amount', '1500.10',
    'justification', 'Needed for the concurrency check'
  )`
}

function createSql(userId, key, title = "Concurrent ticket") {
  return `
    begin;
    ${jwtSql(userId)}
    select pg_sleep(0.12);
    select public.pc_save_ticket(null, null, '${key}', ${payloadSql(title)});
    commit;
  `
}

async function createDraft(userId, key) {
  const result = await session(createSql(userId, key))
  if (result.code !== 0) throw new Error(`draft create failed: ${result.text}`)
  return ticketIdFrom(result.text)
}

async function versionOf(ticketId) {
  return lastLine(await psql(`select version::text from public.pc_tickets where id = '${ticketId}'`))
}

async function countOf(sql) {
  return lastLine(await psql(sql))
}

async function setup() {
  await psql(`
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new,
      email_change_token_current, reauthentication_token, email_change
    )
    select
      '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
      email, extensions.crypt('local-only', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', email), now(), now(),
      replace(gen_random_uuid()::text, '-', '') || 'c',
      replace(gen_random_uuid()::text, '-', '') || 'r',
      replace(gen_random_uuid()::text, '-', '') || 'n',
      replace(gen_random_uuid()::text, '-', '') || 'e',
      replace(gen_random_uuid()::text, '-', '') || 'a',
      ''
    from (values
      ('gm1.${PREFIX}@example.com'),
      ('gm2.${PREFIX}@example.com')
    ) u(email);

    insert into public.user_roles (user_id, role_id)
    select auth.users.id, roles.id
    from auth.users
    join public.roles on roles.code = 'godown_manager'
    where auth.users.email like '%.${PREFIX}@example.com';

    insert into public.branches (code, name) values ('${PREFIX}', 'M91C ${RUN}');

    insert into public.user_branch_assignments (user_id, branch_id)
    select auth.users.id, branches.id
    from auth.users, public.branches
    where auth.users.email like '%.${PREFIX}@example.com' and branches.code = '${PREFIX}';
  `)
  ids.gm1 = lastLine(await psql(`select id from auth.users where email = 'gm1.${PREFIX}@example.com'`))
  ids.gm2 = lastLine(await psql(`select id from auth.users where email = 'gm2.${PREFIX}@example.com'`))
  ids.branch = lastLine(await psql(`select id from public.branches where code = '${PREFIX}'`))
  ids.ledger = await countOf(`select count(*) from public.stock_ledger`)
  ids.balances = await countOf(`select coalesce(sum(quantity),0) from public.stock_balances`)
}

try {
  await setup()
  if (!ids.gm1 || !ids.gm2 || !ids.branch) {
    throw new Error(`setup missing ids ${JSON.stringify(ids)}`)
  }

  // 1. Double create with one key: both calls succeed with the same ticket, and only one row exists.
  {
    const key = `${PREFIX}-same`
    const [a, b] = await Promise.all([session(createSql(ids.gm1, key)), session(createSql(ids.gm1, key))])
    if (a.code !== 0 || b.code !== 0) {
      throw new Error(`same-key create must replay, not fail: ${JSON.stringify([a, b])}`)
    }
    const first = ticketIdFrom(a.text)
    const second = ticketIdFrom(b.text)
    if (!first || first !== second) {
      throw new Error(`same-key create must return one ticket: ${first} vs ${second}`)
    }
    const rows = await countOf(`select count(*) from public.pc_tickets where idempotency_key = '${key}'`)
    const events = await countOf(`
      select count(*) from public.pc_ticket_events where ticket_id = '${first}'::uuid and action = 'created'
    `)
    if (rows !== "1" || events !== "1") {
      throw new Error(`same-key create must persist one row and one created event (${rows}/${events})`)
    }
    ok("double create with one key returns one ticket")
  }

  // 2. The same key text from two different people never collides: keys are per requester.
  {
    const key = `${PREFIX}-shared`
    const [a, b] = await Promise.all([session(createSql(ids.gm1, key)), session(createSql(ids.gm2, key))])
    if (a.code !== 0 || b.code !== 0) throw new Error(`cross-user create failed: ${JSON.stringify([a, b])}`)
    const first = ticketIdFrom(a.text)
    const second = ticketIdFrom(b.text)
    if (!first || !second || first === second) {
      throw new Error(`each person must get their own ticket: ${first} vs ${second}`)
    }
    ok("same key from two people creates two tickets")
  }

  // 3. Submit vs submit on one version: exactly one wins and one submitted event is written.
  {
    const ticket = await createDraft(ids.gm1, `${PREFIX}-sub-draft`)
    const version = await versionOf(ticket)
    const submitSql = `
      begin;
      ${jwtSql(ids.gm1)}
      select pg_sleep(0.15);
      select public.pc_submit_ticket('${ticket}'::uuid, ${version}::integer);
      commit;
    `
    const [a, b] = await Promise.all([session(submitSql), session(submitSql)])
    const wins = [a, b].filter((row) => row.code === 0)
    const losses = [a, b].filter((row) => row.code !== 0)
    if (wins.length !== 1 || losses.length !== 1 || !isConflict(losses[0].text)) {
      throw new Error(`expected one submit win: ${JSON.stringify([a, b])}`)
    }
    const status = lastLine(await psql(`select status from public.pc_tickets where id = '${ticket}'`))
    const events = await countOf(`
      select count(*) from public.pc_ticket_events where ticket_id = '${ticket}'::uuid and action = 'submitted'
    `)
    if (status !== "submitted" || events !== "1") {
      throw new Error(`expected submitted with one event, got ${status}/${events}`)
    }
    ok("double submit is serialized to one submission")
  }

  // 4. Edit vs submit from the same version: one wins. The loser cannot overwrite the winner.
  {
    const ticket = await createDraft(ids.gm1, `${PREFIX}-edit-draft`)
    const version = await versionOf(ticket)
    const editSql = `
      begin;
      ${jwtSql(ids.gm1)}
      select pg_sleep(0.15);
      select public.pc_save_ticket('${ticket}'::uuid, ${version}::integer, null, ${payloadSql("Edited by race")});
      commit;
    `
    const submitSql = `
      begin;
      ${jwtSql(ids.gm1)}
      select pg_sleep(0.15);
      select public.pc_submit_ticket('${ticket}'::uuid, ${version}::integer);
      commit;
    `
    const [a, b] = await Promise.all([session(editSql), session(submitSql)])
    const wins = [a, b].filter((row) => row.code === 0)
    const losses = [a, b].filter((row) => row.code !== 0)
    if (wins.length !== 1 || losses.length !== 1 || !isConflict(losses[0].text)) {
      throw new Error(`edit vs submit expected one win: ${JSON.stringify([a, b])}`)
    }
    const finalVersion = await versionOf(ticket)
    if (finalVersion !== String(Number(version) + 1)) {
      throw new Error(`version must advance exactly once, got ${version} -> ${finalVersion}`)
    }
    ok("edit vs submit lets one through and advances the version once")
  }

  // 5. Cancel vs submit: one wins and the ticket ends in exactly one of the two states.
  {
    const ticket = await createDraft(ids.gm1, `${PREFIX}-cancel-draft`)
    const version = await versionOf(ticket)
    const cancelSql = `
      begin;
      ${jwtSql(ids.gm1)}
      select pg_sleep(0.15);
      select public.pc_cancel_ticket('${ticket}'::uuid, ${version}::integer, 'race cancel');
      commit;
    `
    const submitSql = `
      begin;
      ${jwtSql(ids.gm1)}
      select pg_sleep(0.15);
      select public.pc_submit_ticket('${ticket}'::uuid, ${version}::integer);
      commit;
    `
    const [a, b] = await Promise.all([session(cancelSql), session(submitSql)])
    const wins = [a, b].filter((row) => row.code === 0)
    const losses = [a, b].filter((row) => row.code !== 0)
    if (wins.length !== 1 || losses.length !== 1 || !isConflict(losses[0].text)) {
      throw new Error(`cancel vs submit expected one win: ${JSON.stringify([a, b])}`)
    }
    const status = lastLine(await psql(`select status from public.pc_tickets where id = '${ticket}'`))
    if (status !== "submitted" && status !== "cancelled") {
      throw new Error(`expected submitted or cancelled, got ${status}`)
    }
    ok("cancel vs submit lets exactly one through")
  }

  // 6. Two comments at once are both kept: comments are append-only and do not need a version.
  {
    const ticket = await createDraft(ids.gm1, `${PREFIX}-comment-draft`)
    const commentSql = (text) => `
      begin;
      ${jwtSql(ids.gm1)}
      select pg_sleep(0.1);
      select public.pc_add_ticket_comment('${ticket}'::uuid, '${text}');
      commit;
    `
    const [a, b] = await Promise.all([session(commentSql("first")), session(commentSql("second"))])
    if (a.code !== 0 || b.code !== 0) throw new Error(`comments must both succeed: ${JSON.stringify([a, b])}`)
    const count = await countOf(`select count(*) from public.pc_ticket_comments where ticket_id = '${ticket}'::uuid`)
    if (count !== "2") throw new Error(`expected two comments, got ${count}`)
    ok("simultaneous comments are both recorded")
  }

  // 7. Nothing here may touch stock.
  const ledgerAfter = await countOf(`select count(*) from public.stock_ledger`)
  const balancesAfter = await countOf(`select coalesce(sum(quantity),0) from public.stock_balances`)
  if (ledgerAfter !== ids.ledger || balancesAfter !== ids.balances) {
    throw new Error(`ticket races must not write stock ${ids.ledger}/${ids.balances} -> ${ledgerAfter}/${balancesAfter}`)
  }
  ok("zero stock effects")
} finally {
  // Replica mode skips the append-only triggers so the test data can be removed.
  await psql(`
    set session_replication_role = replica;
    delete from public.pc_ticket_events where ticket_id in (
      select id from public.pc_tickets where requester_id in (
        select id from auth.users where email like '%.${PREFIX}@example.com'));
    delete from public.pc_ticket_comments where ticket_id in (
      select id from public.pc_tickets where requester_id in (
        select id from auth.users where email like '%.${PREFIX}@example.com'));
    delete from public.pc_ticket_items where ticket_id in (
      select id from public.pc_tickets where requester_id in (
        select id from auth.users where email like '%.${PREFIX}@example.com'));
    delete from public.pc_tickets where requester_id in (
      select id from auth.users where email like '%.${PREFIX}@example.com');
    set session_replication_role = origin;
  `).catch((error) => console.error(`cleanup failed: ${error.message}`))
}

console.log(`M9.1 concurrency passed ${passed.length}`)

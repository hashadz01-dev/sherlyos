-- M9.1A organizational isolation checks. The transaction rolls back.
-- Run against a LOCAL database that has every migration through 20261203120000:
--   Get-Content supabase/tests/m9_1a_scope_isolation.sql | docker exec -i <db container> psql -U postgres -d <db> -v ON_ERROR_STOP=1
-- Proves: godown scoping, Office Manager scoping, null-scope and requester/assignee non-bypass.

begin;

create temp table fixture (name text primary key, id uuid not null);
create temp table refs (name text primary key, id uuid not null, version integer);
-- Tickets each actor could already see before this suite created anything (the database may hold other data).
create temp table baseline (actor text primary key, n integer not null);
grant select, insert on baseline to authenticated;
grant select on fixture to authenticated;
grant select, insert, update, delete on refs to authenticated;

insert into fixture (name, id)
select n, gen_random_uuid()
from unnest(array['admin','gm_a','gm_a2','gm_b','om','om_g','acc','sales','keeper']) as n;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', fixture.id, 'authenticated', 'authenticated',
  fixture.name || '.m91a@example.com', extensions.crypt('local-only', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', 'M91A ' || fixture.name), now(), now()
from fixture;

insert into public.user_roles (user_id, role_id)
select fixture.id, roles.id from fixture
join public.roles on roles.code = case fixture.name
  when 'admin' then 'admin' when 'gm_a' then 'godown_manager' when 'gm_a2' then 'godown_manager'
  when 'gm_b' then 'godown_manager' when 'om' then 'office_manager' when 'om_g' then 'office_manager'
  when 'acc' then 'accounts' when 'sales' then 'salesperson' when 'keeper' then 'store_keeper' end;

insert into public.branches (code, name) values ('m91a_a', 'M91A Godown A'), ('m91a_b', 'M91A Godown B');

-- om has NO godown (office only). om_g is explicitly assigned to godown B.
insert into public.user_branch_assignments (user_id, branch_id)
select fixture.id, branches.id from fixture
join public.branches on branches.code = case fixture.name
  when 'gm_a' then 'm91a_a' when 'gm_a2' then 'm91a_a' when 'gm_b' then 'm91a_b'
  when 'om_g' then 'm91a_b' when 'keeper' then 'm91a_a' end
where fixture.name in ('gm_a','gm_a2','gm_b','om_g','keeper');

create or replace function public.m91a_as(actor text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    (select json_build_object('sub', id, 'role', 'authenticated')::text from fixture where name = actor), true);
end $$;

create or replace function public.m91a_branch(code_value text) returns uuid language sql security definer
set search_path = '' as $$ select id from public.branches where code = code_value; $$;

create or replace function public.m91a_category() returns uuid language sql security definer
set search_path = '' as $$ select id from public.pc_categories where code = 'godown_equipment'; $$;

create or replace function public.m91a_payload(scope text, branch uuid) returns jsonb language sql as $$
  select jsonb_build_object('title', 'Isolation probe ticket', 'description', 'Probe for scope isolation.',
    'category_id', public.m91a_category(), 'scope_kind', scope, 'branch_id', branch, 'priority', 'medium',
    'is_financial', true, 'estimated_amount', '100.00', 'justification', 'Scope isolation check.');
$$;

-- Runs sql_text and requires the given SQLSTATE.
create or replace function public.m91a_expect(sql_text text, expected_state text, label text)
returns void language plpgsql as $$
begin
  begin execute sql_text;
  exception when others then
    if sqlstate = expected_state then return; end if;
    raise exception 'FAIL % raised % (%), expected %', label, sqlstate, sqlerrm, expected_state;
  end;
  raise exception 'FAIL % did not fail', label;
end $$;

-- Number of tickets the actor sees through the list RPC.
create or replace function public.m91a_total(actor text) returns integer language plpgsql as $$
begin
  perform public.m91a_as(actor);
  return (public.pc_list_tickets('{}'::jsonb) ->> 'total')::int;
end $$;

-- Tickets visible to the actor beyond what they could already see before this suite ran.
create or replace function public.m91a_delta(actor text) returns integer language plpgsql as $$
begin
  return public.m91a_total(actor) - (select n from baseline where baseline.actor = m91a_delta.actor);
end $$;
grant execute on function public.m91a_as(text), public.m91a_branch(text), public.m91a_category(),
  public.m91a_payload(text, uuid), public.m91a_expect(text, text, text), public.m91a_total(text), public.m91a_delta(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Who may raise a ticket for which scope
-- ---------------------------------------------------------------------------
set local role authenticated;

do $$
declare made jsonb; who text;
begin
  -- Baseline first: nothing of this suite exists yet.
  foreach who in array array['gm_a','gm_a2','gm_b','om','om_g','acc','admin'] loop
    insert into baseline values (who, public.m91a_total(who));
  end loop;
  perform public.m91a_as('admin');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-admin-g-0001',%L::jsonb)$q$, public.m91a_payload('godown', public.m91a_branch('m91a_a'))), '42501', 'admin godown create');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-admin-o-0001',%L::jsonb)$q$, public.m91a_payload('office', null)), '42501', 'admin office create');

  perform public.m91a_as('sales');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-sales-0001',%L::jsonb)$q$, public.m91a_payload('office', null)), '42501', 'salesperson create');
  perform public.m91a_as('keeper');
  perform public.m91a_expect('select public.pc_get_form_context()', '42501', 'store keeper assigned to a godown still has no access');

  perform public.m91a_as('gm_a');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-gma-o-0001',%L::jsonb)$q$, public.m91a_payload('office', null)), '42501', 'godown manager office ticket');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-gma-b-0001',%L::jsonb)$q$, public.m91a_payload('godown', public.m91a_branch('m91a_b'))), '42501', 'godown manager other godown');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-gma-n-0001',%L::jsonb)$q$, public.m91a_payload('godown', null)), '23514', 'godown ticket with null branch');
  perform public.m91a_as('acc');
  -- An office ticket never keeps a godown, even if the caller sends one.
  made := public.pc_save_ticket(null, null, 'm91a-acc-x-0001', public.m91a_payload('office', public.m91a_branch('m91a_a')));
  if (public.pc_get_ticket((made ->> 'id')::uuid) -> 'ticket' ->> 'branch_id') is not null then raise exception 'FAIL office ticket kept a godown'; end if;
  if (public.pc_get_ticket((made ->> 'id')::uuid) -> 'ticket' ->> 'scope_kind') <> 'office' then raise exception 'FAIL office ticket changed scope'; end if;
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-acc-z-0001',%L::jsonb)$q$, public.m91a_payload('warehouse', null)), '23514', 'unknown scope');
  perform public.m91a_as('gm_a');

  -- Office Manager with no godown: office only. With an explicit godown: that godown only.
  perform public.m91a_as('om');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-om-g-0001',%L::jsonb)$q$, public.m91a_payload('godown', public.m91a_branch('m91a_a'))), '42501', 'office manager unassigned godown');
  made := public.pc_save_ticket(null, null, 'm91a-om-o-0001', public.m91a_payload('office', null));
  insert into refs values ('om_office', (made ->> 'id')::uuid, (made ->> 'version')::int);
  perform public.m91a_as('om_g');
  perform public.m91a_expect(format($q$select public.pc_save_ticket(null,null,'m91a-omg-a-0001',%L::jsonb)$q$, public.m91a_payload('godown', public.m91a_branch('m91a_a'))), '42501', 'office manager other godown');
  made := public.pc_save_ticket(null, null, 'm91a-omg-b-0001', public.m91a_payload('godown', public.m91a_branch('m91a_b')));
  insert into refs values ('omg_b', (made ->> 'id')::uuid, (made ->> 'version')::int);

  -- Accounts raises for any godown and for the office.
  perform public.m91a_as('acc');
  made := public.pc_save_ticket(null, null, 'm91a-acc-a-0001', public.m91a_payload('godown', public.m91a_branch('m91a_a')));
  insert into refs values ('acc_a', (made ->> 'id')::uuid, (made ->> 'version')::int);
  made := public.pc_save_ticket(null, null, 'm91a-acc-o-0001', public.m91a_payload('office', null));
  insert into refs values ('acc_office', (made ->> 'id')::uuid, (made ->> 'version')::int);

  -- Godown manager A raises one ticket for godown A.
  perform public.m91a_as('gm_a');
  made := public.pc_save_ticket(null, null, 'm91a-gma-a-0001', public.m91a_payload('godown', public.m91a_branch('m91a_a')));
  insert into refs values ('gma_a', (made ->> 'id')::uuid, (made ->> 'version')::int);
  raise notice 'ok: scope rules for raising tickets';
end $$;

-- ---------------------------------------------------------------------------
-- 2. Cross-godown and office visibility
-- ---------------------------------------------------------------------------
do $$
declare ticket_a uuid := (select id from refs where name = 'gma_a');
begin
  -- A colleague assigned to the same godown sees it. Another godown does not.
  perform public.m91a_as('gm_a2');
  perform public.pc_get_ticket(ticket_a);
  perform public.m91a_as('gm_b');
  perform public.m91a_expect(format($q$select public.pc_get_ticket(%L)$q$, ticket_a), 'P0002', 'godown B reads godown A ticket');
  perform public.m91a_as('om');
  perform public.m91a_expect(format($q$select public.pc_get_ticket(%L)$q$, ticket_a), 'P0002', 'office-only manager reads godown ticket');
  perform public.m91a_as('om_g');
  perform public.m91a_expect(format($q$select public.pc_get_ticket(%L)$q$, ticket_a), 'P0002', 'office manager of godown B reads godown A ticket');

  -- Counts: gm_a sees godown A tickets (gma_a, acc_a); gm_b sees godown B (omg_b); om sees office
  -- tickets only (om_office, acc_office, one more); om_g sees office + godown B.
  if public.m91a_delta('gm_a') <> 2 then raise exception 'FAIL gm_a total %', public.m91a_delta('gm_a'); end if;
  if public.m91a_delta('gm_a2') <> 2 then raise exception 'FAIL gm_a2 total'; end if;
  if public.m91a_delta('gm_b') <> 1 then raise exception 'FAIL gm_b total %', public.m91a_delta('gm_b'); end if;
  if public.m91a_delta('om') <> 3 then raise exception 'FAIL om total %', public.m91a_delta('om'); end if;
  if public.m91a_delta('om_g') <> 4 then raise exception 'FAIL om_g total %', public.m91a_delta('om_g'); end if;
  -- Accounts and Admin: consolidated oversight of all 6 tickets.
  if public.m91a_delta('acc') <> 6 then raise exception 'FAIL acc total %', public.m91a_delta('acc'); end if;
  if public.m91a_delta('admin') <> 6 then raise exception 'FAIL admin total %', public.m91a_delta('admin'); end if;
  -- Roles outside the module: no access at all.
  perform public.m91a_as('sales');
  perform public.m91a_expect($q$select public.pc_list_tickets('{}'::jsonb)$q$, '42501', 'salesperson list');
  perform public.m91a_as('keeper');
  perform public.m91a_expect($q$select public.pc_list_tickets('{}'::jsonb)$q$, '42501', 'store keeper list');
  raise notice 'ok: cross-godown and office visibility';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Null scope never opens a ticket (requester or assignee match is not enough)
-- ---------------------------------------------------------------------------
do $$
declare me uuid;
begin
  perform public.m91a_as('gm_a');
  me := auth.uid();
  if app_private.pc_can_view_ticket(me, 'godown', null, me) then raise exception 'FAIL null branch godown ticket visible to its requester/assignee'; end if;
  if app_private.pc_can_view_ticket(me, null, null, me) then raise exception 'FAIL null scope visible to its requester/assignee'; end if;
  if app_private.pc_can_view_ticket(me, 'warehouse', null, me) then raise exception 'FAIL unknown scope visible to its requester/assignee'; end if;
  if app_private.pc_can_view_ticket(me, 'office', null, me) then raise exception 'FAIL office ticket visible without the office permission'; end if;
  if app_private.pc_can_view_ticket(me, 'godown', public.m91a_branch('m91a_b'), me) then raise exception 'FAIL other godown visible to its requester/assignee'; end if;
  if not app_private.pc_can_view_ticket(null, 'godown', public.m91a_branch('m91a_a'), null) then raise exception 'FAIL assigned godown colleague cannot see a ticket'; end if;
  perform public.m91a_as('sales');
  if app_private.pc_can_view_ticket(auth.uid(), 'office', null, auth.uid()) then raise exception 'FAIL role outside the module sees its own ticket'; end if;
  raise notice 'ok: null scope and non-bypass (pure function)';
end $$;

-- ---------------------------------------------------------------------------
-- 4. A requester who loses the godown assignment loses the ticket
-- ---------------------------------------------------------------------------
reset role;
delete from public.user_branch_assignments
where user_id = (select id from fixture where name = 'gm_a')
  and branch_id = (select id from public.branches where code = 'm91a_a');
set local role authenticated;

do $$
declare ticket_a uuid := (select id from refs where name = 'gma_a');
begin
  perform public.m91a_as('gm_a');
  perform public.m91a_expect(format($q$select public.pc_get_ticket(%L)$q$, ticket_a), 'P0002', 'requester without godown assignment reads ticket');
  perform public.m91a_expect(format($q$select public.pc_add_ticket_comment(%L, 'still here?')$q$, ticket_a), 'P0002', 'requester without godown assignment comments');
  perform public.m91a_expect(format($q$select public.pc_cancel_ticket(%L, 1, 'no longer mine')$q$, ticket_a), 'P0002', 'requester without godown assignment cancels');
  perform public.m91a_expect(format($q$select public.pc_submit_ticket(%L, 1)$q$, ticket_a), 'P0002', 'requester without godown assignment submits');
  perform public.m91a_expect(format($q$select public.pc_create_ticket_attachment_upload(%L, 'a.pdf', 'application/pdf', 100, null)$q$, ticket_a), 'P0002', 'requester without godown assignment attaches');
  if public.m91a_delta('gm_a') <> 0 then raise exception 'FAIL requester without assignment still lists % tickets', public.m91a_delta('gm_a'); end if;
  raise notice 'ok: requester visibility does not outlive the godown assignment';
end $$;

-- ---------------------------------------------------------------------------
-- 5. An assignee outside the godown does not gain visibility
-- ---------------------------------------------------------------------------
reset role;
update public.pc_tickets set assignee_id = (select id from fixture where name = 'gm_b')
where id = (select id from refs where name = 'acc_a');
set local role authenticated;

do $$
declare ticket uuid := (select id from refs where name = 'acc_a');
begin
  perform public.m91a_as('gm_b');
  perform public.m91a_expect(format($q$select public.pc_get_ticket(%L)$q$, ticket), 'P0002', 'assignee of another godown reads ticket');
  if public.m91a_delta('gm_b') <> 1 then raise exception 'FAIL assignee of another godown lists % tickets', public.m91a_delta('gm_b'); end if;
  raise notice 'ok: assignee visibility does not bypass the godown';
end $$;

rollback;
select 'M9.1A scope isolation checks passed' as result;
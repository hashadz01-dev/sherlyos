-- Local M9.1 Purchasing & Cost foundation checks. The transaction rolls back.
-- Run against a LOCAL database that has every migration through 20261203120000:
--   Get-Content supabase/tests/m9_1_purchasing_foundation.sql | docker exec -i <db container> psql -U postgres -d <db> -v ON_ERROR_STOP=1
-- Any failed check raises an exception and stops the script with a non-zero exit code.

begin;

create temp table fixture (
  name text primary key,
  id uuid not null
);

create temp table refs (
  name text primary key,
  id uuid not null,
  version integer
);

-- Stock row counts before the run, compared at the end to prove no stock table changed.
create temp table stock_counts_before (table_name text primary key, row_count bigint not null);

grant select on fixture to authenticated;
grant select, insert, update, delete on refs to authenticated;

insert into stock_counts_before (table_name, row_count)
select
  tablename,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::bigint
from pg_tables
where schemaname = 'public' and tablename like 'stock\_%' escape '\';

insert into fixture (name, id)
values
  ('admin', gen_random_uuid()),
  ('gm_a', gen_random_uuid()),
  ('gm_b', gen_random_uuid()),
  ('om', gen_random_uuid()),
  ('acc', gen_random_uuid()),
  ('sales', gen_random_uuid()),
  ('keeper', gen_random_uuid()),
  ('driver', gen_random_uuid());

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select
  '00000000-0000-0000-0000-000000000000',
  fixture.id,
  'authenticated',
  'authenticated',
  fixture.name || '.m91@example.com',
  extensions.crypt('local-only', extensions.gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', 'M91 ' || fixture.name),
  now(),
  now()
from fixture;

insert into public.user_roles (user_id, role_id)
select fixture.id, roles.id
from fixture
join public.roles on roles.code = case fixture.name
  when 'admin' then 'admin'
  when 'gm_a' then 'godown_manager'
  when 'gm_b' then 'godown_manager'
  when 'om' then 'office_manager'
  when 'acc' then 'accounts'
  when 'sales' then 'salesperson'
  when 'keeper' then 'store_keeper'
  when 'driver' then 'delivery_person'
end;

insert into public.branches (code, name)
values ('m91_a', 'M91 Godown A'), ('m91_b', 'M91 Godown B');

insert into public.user_branch_assignments (user_id, branch_id)
select fixture.id, branches.id
from fixture
join public.branches on branches.code = case fixture.name
  when 'gm_a' then 'm91_a'
  when 'gm_b' then 'm91_b'
  when 'keeper' then 'm91_a'
end
where fixture.name in ('gm_a', 'gm_b', 'keeper');

-- Helpers. They live in public only for this rolled-back transaction.
create or replace function public.m91_as(actor text)
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    (select json_build_object('sub', id, 'role', 'authenticated')::text from fixture where name = actor),
    true
  );
end;
$$;

-- Lookups run privileged so row level security does not hide a godown the actor cannot see.
create or replace function public.m91_branch(code_value text)
returns uuid
language sql
security definer
set search_path = ''
as $$ select id from public.branches where code = code_value; $$;

create or replace function public.m91_category(code_value text)
returns uuid
language sql
security definer
set search_path = ''
as $$ select id from public.pc_categories where code = code_value; $$;

-- A valid payload. extra overrides or adds keys.
create or replace function public.m91_payload(scope text, branch uuid, extra jsonb default '{}'::jsonb)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'title', 'Replace godown trolley wheels',
    'description', 'Four trolley wheels are worn and unsafe.',
    'category_id', public.m91_category('godown_equipment'),
    'scope_kind', scope,
    'branch_id', branch,
    'priority', 'high',
    'is_financial', true,
    'estimated_amount', '4500.00',
    'justification', 'Wheels are worn and a worker could be hurt.',
    'required_by', '2026-12-20',
    'suggested_payee', 'Local hardware'
  ) || extra;
$$;

create or replace function public.m91_expect(sql_text text, expected_state text, label text)
returns void
language plpgsql
as $$
begin
  begin
    execute sql_text;
  exception when others then
    if sqlstate = expected_state then
      return;
    end if;
    raise exception 'FAIL % raised % (%), expected %', label, sqlstate, sqlerrm, expected_state;
  end;
  raise exception 'FAIL % did not fail', label;
end;
$$;

grant execute on function public.m91_as(text) to authenticated;
grant execute on function public.m91_branch(text) to authenticated;
grant execute on function public.m91_category(text) to authenticated;
grant execute on function public.m91_payload(text, uuid, jsonb) to authenticated;
grant execute on function public.m91_expect(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Permission grants by role
-- ---------------------------------------------------------------------------
do $$
declare
  forbidden text;
begin
  -- No purchasing permission for roles outside the module.
  if exists (
    select 1
    from public.roles
    join public.role_permissions on role_permissions.role_id = roles.id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code in ('salesperson', 'store_keeper', 'delivery_person')
      and permissions.code like 'purchasing.%'
  ) then
    raise exception 'FAIL a salesperson, store keeper or delivery person has a purchasing permission';
  end if;

  -- Admin approves and verifies but does not raise tickets or record money.
  if not exists (
    select 1 from public.roles
    join public.role_permissions on role_permissions.role_id = roles.id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'admin' and permissions.code = 'purchasing.approve'
  ) then
    raise exception 'FAIL admin cannot approve';
  end if;
  if exists (
    select 1 from public.roles
    join public.role_permissions on role_permissions.role_id = roles.id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'admin'
      and permissions.code in ('purchasing.ticket.create', 'purchasing.expense.record', 'purchasing.payment.record')
  ) then
    raise exception 'FAIL admin can raise tickets or record expenses';
  end if;

  -- Godown Manager and Office Manager cannot approve, record expenses or payments.
  foreach forbidden in array array['purchasing.approve', 'purchasing.expense.record', 'purchasing.payment.record', 'purchasing.pettycash.manage', 'purchasing.ticket.read_all'] loop
    if exists (
      select 1 from public.roles
      join public.role_permissions on role_permissions.role_id = roles.id
      join public.permissions on permissions.id = role_permissions.permission_id
      where roles.code in ('godown_manager', 'office_manager') and permissions.code = forbidden
    ) then
      raise exception 'FAIL a manager role holds %', forbidden;
    end if;
  end loop;

  -- Accounts cannot approve its own spending.
  if exists (
    select 1 from public.roles
    join public.role_permissions on role_permissions.role_id = roles.id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'accounts' and permissions.code = 'purchasing.approve'
  ) then
    raise exception 'FAIL accounts can approve';
  end if;

  raise notice 'ok: permission grants by role';
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Roles outside the module are blocked everywhere
-- ---------------------------------------------------------------------------
set local role authenticated;

do $$
begin
  perform public.m91_as('sales');
  perform public.m91_expect('select public.pc_get_form_context()', '42501', 'salesperson form context');
  perform public.m91_expect($q$select public.pc_list_tickets('{}'::jsonb)$q$, '42501', 'salesperson list');
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(null, null, 'm91-sales-key-001', %L::jsonb)$q$,
      public.m91_payload('office', null)),
    '42501', 'salesperson save'
  );
  perform public.m91_as('keeper');
  perform public.m91_expect('select public.pc_get_form_context()', '42501', 'store keeper form context');
  perform public.m91_as('driver');
  perform public.m91_expect('select public.pc_get_form_context()', '42501', 'delivery person form context');
  raise notice 'ok: unauthorized roles blocked';
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Who can raise a ticket for which scope
-- ---------------------------------------------------------------------------
do $$
declare
  ctx jsonb;
  created jsonb;
  replay jsonb;
begin
  -- Godown Manager A sees only godown A in the form context.
  perform public.m91_as('gm_a');
  ctx := public.pc_get_form_context();
  if jsonb_array_length(ctx -> 'godowns') <> 1
    or (ctx -> 'godowns' -> 0 ->> 'code') <> 'm91_a'
    or (ctx ->> 'can_office')::boolean
    or not (ctx ->> 'can_create')::boolean
  then
    raise exception 'FAIL godown manager form context is wrong: %', ctx;
  end if;

  created := public.pc_save_ticket(null, null, 'm91-gm-a-key-0001', public.m91_payload('godown', public.m91_branch('m91_a')));
  if created ->> 'status' <> 'draft' or (created ->> 'version')::int <> 1 or created ->> 'ticket_no' !~ '^PCT-[0-9]{6}$' then
    raise exception 'FAIL created ticket shape is wrong: %', created;
  end if;
  insert into refs (name, id, version) values ('t_gm_a', (created ->> 'id')::uuid, 1);

  -- The same idempotency key returns the same ticket.
  replay := public.pc_save_ticket(null, null, 'm91-gm-a-key-0001', public.m91_payload('godown', public.m91_branch('m91_a')));
  if replay ->> 'id' <> created ->> 'id' then
    raise exception 'FAIL idempotent replay created a second ticket';
  end if;

  perform public.m91_expect(
    format($q$select public.pc_save_ticket(null, null, 'm91-gm-a-key-0002', %L::jsonb)$q$,
      public.m91_payload('godown', public.m91_branch('m91_b'))),
    '42501', 'godown manager A raising for godown B'
  );
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(null, null, 'm91-gm-a-key-0003', %L::jsonb)$q$,
      public.m91_payload('office', null)),
    '42501', 'godown manager raising an office ticket'
  );

  -- Office Manager: office scope only, godown only when assigned.
  perform public.m91_as('om');
  created := public.pc_save_ticket(null, null, 'm91-om-key-00001', public.m91_payload('office', null));
  insert into refs (name, id, version) values ('t_om_office', (created ->> 'id')::uuid, 1);
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(null, null, 'm91-om-key-00002', %L::jsonb)$q$,
      public.m91_payload('godown', public.m91_branch('m91_a'))),
    '42501', 'office manager raising for an unassigned godown'
  );

  -- Accounts raises for any godown and for the office.
  perform public.m91_as('acc');
  created := public.pc_save_ticket(null, null, 'm91-acc-key-00001', public.m91_payload('godown', public.m91_branch('m91_b')));
  insert into refs (name, id, version) values ('t_acc_b', (created ->> 'id')::uuid, 1);
  created := public.pc_save_ticket(null, null, 'm91-acc-key-00002', public.m91_payload('office', null));
  insert into refs (name, id, version) values ('t_acc_office', (created ->> 'id')::uuid, 1);

  -- Admin raises nothing.
  perform public.m91_as('admin');
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(null, null, 'm91-admin-key-001', %L::jsonb)$q$,
      public.m91_payload('office', null)),
    '42501', 'admin raising a ticket'
  );

  raise notice 'ok: scope rules for raising tickets';
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Visibility
-- ---------------------------------------------------------------------------
do $$
declare
  visible integer;
begin
  -- Godown Manager B must not see Godown Manager A's ticket by function or by table.
  perform public.m91_as('gm_b');
  perform public.m91_expect(
    format('select public.pc_get_ticket(%L)', (select id from refs where name = 't_gm_a')),
    'P0002', 'godown manager B opening godown A ticket'
  );
  select count(*) into visible from public.pc_tickets where id = (select id from refs where name = 't_gm_a');
  if visible <> 0 then raise exception 'FAIL godown manager B read godown A ticket through the table'; end if;
  -- B sees the Accounts ticket raised for godown B.
  select count(*) into visible from public.pc_tickets where id = (select id from refs where name = 't_acc_b');
  if visible <> 1 then raise exception 'FAIL godown manager B cannot see own godown ticket'; end if;

  -- Office Manager sees office tickets (own and Accounts) but not godown tickets.
  perform public.m91_as('om');
  select count(*) into visible from public.pc_tickets
  where id in (select id from refs where name in ('t_om_office', 't_acc_office'));
  if visible <> 2 then raise exception 'FAIL office manager cannot see office tickets (saw %)', visible; end if;
  select count(*) into visible from public.pc_tickets
  where id in (select id from refs where name in ('t_gm_a', 't_acc_b'));
  if visible <> 0 then raise exception 'FAIL office manager sees godown tickets'; end if;

  -- Accounts and Admin see everything.
  perform public.m91_as('acc');
  select count(*) into visible from public.pc_tickets where id in (select id from refs where name like 't\_%' escape '\');
  if visible <> 4 then raise exception 'FAIL accounts sees % of 4 tickets', visible; end if;
  perform public.m91_as('admin');
  select count(*) into visible from public.pc_tickets where id in (select id from refs where name like 't\_%' escape '\');
  if visible <> 4 then raise exception 'FAIL admin sees % of 4 tickets', visible; end if;

  -- Roles outside the module read zero rows.
  perform public.m91_as('sales');
  select count(*) into visible from public.pc_tickets;
  if visible <> 0 then raise exception 'FAIL salesperson reads tickets through the table'; end if;
  select count(*) into visible from public.pc_categories;
  if visible <> 0 then raise exception 'FAIL salesperson reads categories through the table'; end if;

  -- My Tickets filter.
  perform public.m91_as('gm_a');
  if (public.pc_list_tickets('{"view":"mine"}'::jsonb) ->> 'total')::int <> 1 then
    raise exception 'FAIL My Tickets count for godown manager A';
  end if;

  raise notice 'ok: ticket visibility';
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Draft editing, items, exact amounts, versions
-- ---------------------------------------------------------------------------
do $$
declare
  ticket_id uuid := (select id from refs where name = 't_gm_a');
  saved jsonb;
  detail jsonb;
begin
  perform public.m91_as('gm_a');

  -- Stale version is rejected.
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 99, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'))),
    'PT409', 'edit with a stale version'
  );

  -- Items with costs set the estimate exactly: 3 x 1500.10 = 4500.30 and 2.5 x 100.01 = 250.025, rounded to 250.03.
  saved := public.pc_save_ticket(ticket_id, 1, null, public.m91_payload(
    'godown', public.m91_branch('m91_a'),
    jsonb_build_object('estimated_amount', '1.00', 'items', jsonb_build_array(
      jsonb_build_object('description', 'Trolley wheel', 'quantity', '3', 'unit', 'pcs', 'estimated_unit_cost', '1500.10'),
      jsonb_build_object('description', 'Grease', 'quantity', '2.5', 'unit', 'kg', 'estimated_unit_cost', '100.01')
    ))
  ));
  if (saved ->> 'version')::int <> 2 then raise exception 'FAIL version did not advance: %', saved; end if;
  detail := public.pc_get_ticket(ticket_id);
  if detail -> 'ticket' ->> 'estimated_amount' <> '4750.33' then
    raise exception 'FAIL estimate from items is % (expected 4750.33)', detail -> 'ticket' ->> 'estimated_amount';
  end if;
  if jsonb_array_length(detail -> 'items') <> 2 then raise exception 'FAIL item count'; end if;
  if (detail -> 'items' -> 0 ->> 'estimated_total') <> '4500.30' then
    raise exception 'FAIL first item total %', detail -> 'items' -> 0 ->> 'estimated_total';
  end if;
  update refs set version = 2 where name = 't_gm_a';

  -- Bad input is refused with a clear error.
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 2, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'), '{"estimated_amount":"12.345"}')),
    '23514', 'three-decimal money'
  );
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 2, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'), '{"priority":"urgent"}')),
    '23514', 'unknown priority'
  );
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 2, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'), '{"is_financial":false,"estimated_amount":"10.00"}')),
    '23514', 'amount on a non-financial ticket'
  );
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 2, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'), jsonb_build_object('items', jsonb_build_array(
        jsonb_build_object('description', 'Bad', 'quantity', '0', 'unit', 'pcs')
      )))),
    '23514', 'zero quantity item'
  );

  -- Only the requester edits a draft.
  perform public.m91_as('acc');
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 2, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'))),
    '42501', 'accounts editing someone else''s draft'
  );

  raise notice 'ok: draft editing, items and exact amounts';
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Submit, resubmit, comments, cancel
-- ---------------------------------------------------------------------------
do $$
declare
  ticket_id uuid := (select id from refs where name = 't_gm_a');
  incomplete jsonb;
  submitted jsonb;
  detail jsonb;
  nonfin jsonb;
begin
  perform public.m91_as('gm_a');

  -- Incomplete drafts cannot be submitted.
  incomplete := public.pc_save_ticket(null, null, 'm91-gm-a-key-0010', public.m91_payload(
    'godown', public.m91_branch('m91_a'), '{"description":"","justification":""}'));
  perform public.m91_expect(
    format('select public.pc_submit_ticket(%L, 1)', incomplete ->> 'id'),
    '23514', 'submitting without description or justification'
  );

  -- Only the requester submits.
  perform public.m91_as('acc');
  perform public.m91_expect(
    format('select public.pc_submit_ticket(%L, 2)', ticket_id),
    '42501', 'accounts submitting a godown manager draft'
  );

  perform public.m91_as('gm_a');
  submitted := public.pc_submit_ticket(ticket_id, 2);
  if submitted ->> 'status' <> 'submitted' or (submitted ->> 'version')::int <> 3 then
    raise exception 'FAIL submit result: %', submitted;
  end if;
  update refs set version = 3 where name = 't_gm_a';

  -- A second submit, with either version, is refused.
  perform public.m91_expect(format('select public.pc_submit_ticket(%L, 3)', ticket_id), '23514', 'submitting twice');
  perform public.m91_expect(format('select public.pc_submit_ticket(%L, 2)', ticket_id), 'PT409', 'submitting with the old version');

  -- A submitted ticket is no longer editable or cancellable.
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 3, null, %L::jsonb)$q$, ticket_id,
      public.m91_payload('godown', public.m91_branch('m91_a'))),
    '42501', 'editing a submitted ticket'
  );
  perform public.m91_expect(
    format($q$select public.pc_cancel_ticket(%L, 3, 'changed my mind')$q$, ticket_id),
    '42501', 'cancelling a submitted ticket'
  );

  -- Non-financial ticket needs no amount and submits.
  nonfin := public.pc_save_ticket(null, null, 'm91-gm-a-key-0011', public.m91_payload(
    'godown', public.m91_branch('m91_a'), '{"is_financial":false,"estimated_amount":null}'));
  submitted := public.pc_submit_ticket((nonfin ->> 'id')::uuid, 1);
  if submitted ->> 'status' <> 'submitted' then raise exception 'FAIL non-financial submit'; end if;
  insert into refs (name, id, version) values ('nonfin', (nonfin ->> 'id')::uuid, 2);

  -- A financial draft without any amount cannot be submitted.
  nonfin := public.pc_save_ticket(null, null, 'm91-gm-a-key-0012', public.m91_payload(
    'godown', public.m91_branch('m91_a'), '{"estimated_amount":null}'));
  perform public.m91_expect(
    format('select public.pc_submit_ticket(%L, 1)', nonfin ->> 'id'),
    '23514', 'financial ticket without amount'
  );

  -- Cancelling a draft works once and ends editing.
  submitted := public.pc_cancel_ticket((nonfin ->> 'id')::uuid, 1, 'No longer needed');
  if submitted ->> 'status' <> 'cancelled' then raise exception 'FAIL cancel'; end if;
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(%L, 2, null, %L::jsonb)$q$, nonfin ->> 'id',
      public.m91_payload('godown', public.m91_branch('m91_a'))),
    '42501', 'editing a cancelled ticket'
  );
  perform public.m91_expect(
    format($q$select public.pc_add_ticket_comment(%L, 'hello')$q$, nonfin ->> 'id'),
    '23514', 'commenting on a cancelled ticket'
  );

  -- Comments: visible people comment, others cannot.
  perform public.pc_add_ticket_comment(ticket_id, 'Quote attached on request.');
  perform public.m91_as('admin');
  perform public.pc_add_ticket_comment(ticket_id, 'Please confirm the vendor.');
  perform public.m91_as('gm_b');
  perform public.m91_expect(
    format($q$select public.pc_add_ticket_comment(%L, 'sneaky')$q$, ticket_id),
    'P0002', 'comment by a person who cannot see the ticket'
  );
  perform public.m91_as('gm_a');
  detail := public.pc_get_ticket(ticket_id);
  if jsonb_array_length(detail -> 'comments') <> 2 then raise exception 'FAIL comment count %', jsonb_array_length(detail -> 'comments'); end if;

  -- Timeline has the right steps in order.
  if (select string_agg(e ->> 'action', ',' order by ord)
      from jsonb_array_elements(detail -> 'events') with ordinality as t(e, ord)) <> 'created,updated,submitted,commented,commented' then
    raise exception 'FAIL timeline is %', (select string_agg(e ->> 'action', ',' order by ord) from jsonb_array_elements(detail -> 'events') with ordinality as t(e, ord));
  end if;

  raise notice 'ok: submit, resubmit, cancel, comments and timeline';
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Attachments: server-chosen path, finalize, private access
-- ---------------------------------------------------------------------------
do $$
declare
  draft jsonb;
  draft_id uuid;
  upload jsonb;
  upload2 jsonb;
begin
  perform public.m91_as('gm_a');
  draft := public.pc_save_ticket(null, null, 'm91-gm-a-key-0020', public.m91_payload('godown', public.m91_branch('m91_a')));
  draft_id := (draft ->> 'id')::uuid;
  insert into refs (name, id, version) values ('att_draft', draft_id, 1);

  perform public.m91_expect(
    format($q$select public.pc_create_ticket_attachment_upload(%L, 'quote.exe', 'application/x-msdownload', 1000, null)$q$, draft_id),
    '23514', 'unsupported file type'
  );
  perform public.m91_expect(
    format($q$select public.pc_create_ticket_attachment_upload(%L, 'quote.pdf', 'application/pdf', 99999999, null)$q$, draft_id),
    '23514', 'oversized file'
  );

  upload := public.pc_create_ticket_attachment_upload(draft_id, 'quote.pdf', 'application/pdf', 2048, 'Quotation');
  if upload ->> 'bucket' <> 'purchasing-cost-documents' or upload ->> 'path' <> draft_id::text || '/' || (upload ->> 'id') then
    raise exception 'FAIL upload reservation shape: %', upload;
  end if;
  insert into refs (name, id) values ('upload_one', (upload ->> 'id')::uuid);

  -- Finalizing before the file exists in storage fails.
  perform public.m91_expect(
    format('select public.pc_finalize_ticket_attachment(%L)', upload ->> 'id'),
    '23514', 'finalizing a file that was never uploaded'
  );

  -- Another person cannot reserve or finalize on this ticket.
  perform public.m91_as('gm_b');
  perform public.m91_expect(
    format($q$select public.pc_create_ticket_attachment_upload(%L, 'x.pdf', 'application/pdf', 100, null)$q$, draft_id),
    'P0002', 'attachment on a ticket the person cannot see'
  );
  perform public.m91_expect(
    format('select public.pc_finalize_ticket_attachment(%L)', upload ->> 'id'),
    'P0002', 'finalizing someone else''s upload'
  );
  perform public.m91_as('gm_a');
end;
$$;

reset role;

-- Simulate the browser upload landing in the bucket (the storage service writes this row).
insert into storage.objects (bucket_id, name, owner, metadata)
select 'purchasing-cost-documents', storage_path, uploaded_by, jsonb_build_object('size', 2048, 'mimetype', 'application/pdf')
from public.pc_ticket_attachments
where id = (select id from refs where name = 'upload_one');

set local role authenticated;

do $$
declare
  draft_id uuid := (select id from refs where name = 'att_draft');
  attachment_path text;
  detail jsonb;
begin
  perform public.m91_as('gm_a');
  perform public.pc_finalize_ticket_attachment((select id from refs where name = 'upload_one'));
  -- Finalizing again is harmless.
  perform public.pc_finalize_ticket_attachment((select id from refs where name = 'upload_one'));

  detail := public.pc_get_ticket(draft_id);
  if jsonb_array_length(detail -> 'attachments') <> 1 then raise exception 'FAIL attachment not listed'; end if;
  attachment_path := detail -> 'attachments' -> 0 ->> 'storage_path';

  -- Storage read follows ticket visibility. Owner and admin read; gm_b and sales do not.
  if not app_private.pc_can_read_attachment(attachment_path) then raise exception 'FAIL owner cannot read attachment'; end if;
  perform public.m91_as('admin');
  if not app_private.pc_can_read_attachment(attachment_path) then raise exception 'FAIL admin cannot read attachment'; end if;
  perform public.m91_as('gm_b');
  if app_private.pc_can_read_attachment(attachment_path) then raise exception 'FAIL other godown reads attachment'; end if;
  perform public.m91_as('sales');
  if app_private.pc_can_read_attachment(attachment_path) then raise exception 'FAIL salesperson reads attachment'; end if;

  -- After submit, no more files can be added by anyone.
  perform public.m91_as('gm_a');
  perform public.pc_submit_ticket(draft_id, 1);
  perform public.m91_expect(
    format($q$select public.pc_create_ticket_attachment_upload(%L, 'late.pdf', 'application/pdf', 100, null)$q$, draft_id),
    '42501', 'attachment after submission'
  );

  raise notice 'ok: attachments';
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Categories
-- ---------------------------------------------------------------------------
do $$
declare
  created jsonb;
  cat_id uuid;
  draft jsonb;
begin
  perform public.m91_as('gm_a');
  perform public.m91_expect($q$select public.pc_save_category(null, 'Sneaky category', true)$q$, '42501', 'manager adding a category');
  perform public.m91_as('acc');
  perform public.m91_expect($q$select public.pc_save_category(null, 'Sneaky category', true)$q$, '42501', 'accounts adding a category');

  perform public.m91_as('admin');
  created := public.pc_save_category(null, 'Pest control', true);
  cat_id := (created ->> 'id')::uuid;
  if created ->> 'code' <> 'pest_control' then raise exception 'FAIL category code %', created ->> 'code'; end if;
  perform public.m91_expect($q$select public.pc_save_category(null, 'pest control', true)$q$, '23505', 'duplicate category name');

  -- A ticket can use it, then deactivation keeps the ticket intact and blocks new use.
  perform public.m91_as('gm_a');
  draft := public.pc_save_ticket(null, null, 'm91-gm-a-key-0030', public.m91_payload(
    'godown', public.m91_branch('m91_a'), jsonb_build_object('category_id', cat_id)));
  perform public.m91_as('admin');
  perform public.pc_save_category(cat_id, 'Pest control', false);
  perform public.m91_as('gm_a');
  perform public.pc_save_ticket((draft ->> 'id')::uuid, 1, null, public.m91_payload(
    'godown', public.m91_branch('m91_a'), jsonb_build_object('category_id', cat_id, 'title', 'Pest control visit')));
  perform public.m91_expect(
    format($q$select public.pc_save_ticket(null, null, 'm91-gm-a-key-0031', %L::jsonb)$q$,
      public.m91_payload('godown', public.m91_branch('m91_a'), jsonb_build_object('category_id', cat_id))),
    '23514', 'new ticket with a deactivated category'
  );
  if (public.pc_get_ticket((draft ->> 'id')::uuid) -> 'ticket' ->> 'category_name') <> 'Pest control' then
    raise exception 'FAIL deactivated category lost its name on an old ticket';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(public.pc_get_form_context() -> 'categories') c
    where c ->> 'name' = 'Pest control' and (c ->> 'is_active')::boolean = false
  ) then
    raise exception 'FAIL deactivated category missing from form context';
  end if;

  raise notice 'ok: categories';
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. No direct writes, append-only history
-- ---------------------------------------------------------------------------
do $$
begin
  perform public.m91_as('gm_a');
  perform public.m91_expect(
    $q$insert into public.pc_tickets (ticket_no, title, category_id, scope_kind, requester_id, requester_role_code)
       values ('PCT-999999', 'direct', public.m91_category('rent'), 'office', (select id from fixture where name = 'gm_a'), 'godown_manager')$q$,
    '42501', 'direct ticket insert'
  );
  perform public.m91_expect($q$update public.pc_tickets set status = 'approved'$q$, '42501', 'direct status update');
  perform public.m91_expect($q$delete from public.pc_tickets$q$, '42501', 'direct ticket delete');
  perform public.m91_expect($q$insert into public.pc_categories (code, name) values ('x_direct', 'Direct')$q$, '42501', 'direct category insert');
  perform public.m91_expect($q$insert into public.pc_ticket_events (ticket_id, action, actor_id) select id, 'x', requester_id from public.pc_tickets limit 1$q$, '42501', 'direct event insert');
  raise notice 'ok: no direct writes';
end;
$$;

reset role;

do $$
begin
  perform public.m91_expect($q$update public.pc_ticket_events set action = 'tampered'$q$, '42501', 'event update by owner role');
  perform public.m91_expect($q$delete from public.pc_ticket_events$q$, '42501', 'event delete by owner role');
  perform public.m91_expect($q$update public.pc_ticket_comments set body = 'tampered'$q$, '42501', 'comment update by owner role');
  perform public.m91_expect($q$delete from public.pc_ticket_comments$q$, '42501', 'comment delete by owner role');
  perform public.m91_expect($q$delete from public.pc_ticket_attachments$q$, '42501', 'attachment delete by owner role');
  perform public.m91_expect($q$update public.pc_ticket_attachments set file_name = 'tampered' where finalized_at is not null$q$, '42501', 'finalized attachment edit');
  raise notice 'ok: append-only history';
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Navigation counts and stock isolation
-- ---------------------------------------------------------------------------
do $$
declare
  changed text;
begin
  select string_agg(before.table_name, ', ')
  into changed
  from stock_counts_before before
  where before.row_count <> (
    xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', before.table_name), false, true, '')))[1]::text::bigint;

  if changed is not null then
    raise exception 'FAIL stock tables changed during the purchasing flow: %', changed;
  end if;
  raise notice 'ok: stock tables unchanged (% tables checked)', (select count(*) from stock_counts_before);
end;
$$;

do $$ begin raise notice 'M9.1 SQL checks passed'; end; $$;

rollback;

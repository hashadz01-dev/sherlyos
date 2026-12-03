-- M9.1 Purchasing & Cost: navigation permissions and the ticketing foundation.
-- Scope: permissions, ticket categories, tickets, items, comments, attachments, activity events,
-- a private document bucket, and the guarded functions that create, edit, submit and read tickets.
-- Not in this file: Admin decisions (M9.2), expenses and payments (M9.3), petty cash (M9.4),
-- recurring costs (M9.5), reports (M9.6), notifications (M9.7).
-- It does not read or write stock, lot, receiving, refill, dispatch, damage or invoice tables.
-- Local database only until the owner approves a cloud apply.

-- ---------------------------------------------------------------------------
-- 1. Permissions and role grants
-- ---------------------------------------------------------------------------

insert into public.permissions (code, description)
values
  ('purchasing.access', 'Open the Purchasing & Cost module.'),
  ('purchasing.ticket.create', 'Raise a Purchasing & Cost ticket for an allowed godown or office scope.'),
  ('purchasing.ticket.read_all', 'See every Purchasing & Cost ticket across godowns and the office.'),
  ('purchasing.ticket.fulfil', 'Update fulfilment progress on a ticket assigned to you.'),
  ('purchasing.scope.office', 'Raise and see office-scope Purchasing & Cost tickets.'),
  ('purchasing.approve', 'Approve, reject or hold Purchasing & Cost requests. Never your own request.'),
  ('purchasing.expense.record', 'Record actual expenses against approved tickets.'),
  ('purchasing.payment.record', 'Record payments against recorded expenses.'),
  ('purchasing.expense.verify', 'Verify recorded expenses and close tickets. Never your own recording.'),
  ('purchasing.pettycash.request', 'Request a petty cash allocation or top-up.'),
  ('purchasing.pettycash.manage', 'Maintain petty cash accounts, transfers, expenses and reconciliation.'),
  ('purchasing.pettycash.review', 'Review petty cash reconciliation and approve corrections.'),
  ('purchasing.recurring.read', 'View recurring cost plans and occurrences.'),
  ('purchasing.recurring.manage', 'Create recurring cost plans and record recurring payments.'),
  ('purchasing.category.manage', 'Add or deactivate Purchasing & Cost ticket categories.'),
  ('purchasing.report.read', 'Read consolidated Purchasing & Cost figures and exports.'),
  ('purchasing.report.godown', 'Read the cost summary of your own godown or office scope.')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('admin', 'purchasing.access'),
    ('admin', 'purchasing.ticket.read_all'),
    ('admin', 'purchasing.scope.office'),
    ('admin', 'purchasing.approve'),
    ('admin', 'purchasing.expense.verify'),
    ('admin', 'purchasing.pettycash.review'),
    ('admin', 'purchasing.recurring.read'),
    ('admin', 'purchasing.category.manage'),
    ('admin', 'purchasing.report.read'),
    ('accounts', 'purchasing.access'),
    ('accounts', 'purchasing.ticket.create'),
    ('accounts', 'purchasing.ticket.read_all'),
    ('accounts', 'purchasing.ticket.fulfil'),
    ('accounts', 'purchasing.scope.office'),
    ('accounts', 'purchasing.expense.record'),
    ('accounts', 'purchasing.payment.record'),
    ('accounts', 'purchasing.pettycash.request'),
    ('accounts', 'purchasing.pettycash.manage'),
    ('accounts', 'purchasing.recurring.read'),
    ('accounts', 'purchasing.recurring.manage'),
    ('accounts', 'purchasing.report.read'),
    ('godown_manager', 'purchasing.access'),
    ('godown_manager', 'purchasing.ticket.create'),
    ('godown_manager', 'purchasing.ticket.fulfil'),
    ('godown_manager', 'purchasing.pettycash.request'),
    ('godown_manager', 'purchasing.report.godown'),
    ('office_manager', 'purchasing.access'),
    ('office_manager', 'purchasing.ticket.create'),
    ('office_manager', 'purchasing.ticket.fulfil'),
    ('office_manager', 'purchasing.scope.office'),
    ('office_manager', 'purchasing.pettycash.request'),
    ('office_manager', 'purchasing.report.godown')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create sequence if not exists public.pc_ticket_seq;

-- Ticket categories. Deactivating keeps the row so old tickets keep their category.
create table public.pc_categories (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  code text not null,
  name text not null,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint pc_categories_code_key unique (code),
  constraint pc_categories_code_shape check (code ~ '^[a-z0-9_]{2,60}$'),
  constraint pc_categories_name_length check (
    char_length(btrim(name)) between 2 and 80 and name = btrim(name)
  )
);

create unique index pc_categories_name_key on public.pc_categories (lower(name));

create trigger pc_categories_set_updated_at
  before update on public.pc_categories
  for each row execute function app_private.set_updated_at();

-- One row per ticket. Amounts are exact decimals. Status changes only through functions.
create table public.pc_tickets (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_no text not null,
  title text not null,
  description text,
  category_id uuid not null references public.pc_categories (id) on delete restrict,
  subcategory text,
  kind text not null default 'standard',
  scope_kind text not null,
  branch_id uuid references public.branches (id) on delete restrict,
  requester_id uuid not null references public.profiles (id) on delete restrict,
  requester_role_code text not null,
  priority text not null default 'medium',
  is_financial boolean not null default true,
  estimated_amount numeric(14, 2),
  justification text,
  required_by date,
  suggested_payee text,
  status text not null default 'draft',
  assignee_id uuid references public.profiles (id) on delete restrict,
  version integer not null default 1,
  idempotency_key text,
  submitted_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid,
  constraint pc_tickets_ticket_no_key unique (ticket_no),
  constraint pc_tickets_title_length check (char_length(btrim(title)) between 3 and 160),
  constraint pc_tickets_description_length check (
    description is null or char_length(description) <= 4000
  ),
  constraint pc_tickets_subcategory_length check (
    subcategory is null or char_length(btrim(subcategory)) between 1 and 80
  ),
  constraint pc_tickets_kind_check check (kind in ('standard', 'quick_expense')),
  constraint pc_tickets_scope_check check (
    (scope_kind = 'godown' and branch_id is not null)
    or (scope_kind = 'office' and branch_id is null)
  ),
  constraint pc_tickets_priority_check check (priority in ('low', 'medium', 'high', 'critical')),
  constraint pc_tickets_amount_check check (
    estimated_amount is null or (estimated_amount >= 0 and estimated_amount < 1000000000000)
  ),
  -- A non-financial ticket carries no artificial amount.
  constraint pc_tickets_nonfinancial_amount check (is_financial or estimated_amount is null),
  constraint pc_tickets_justification_length check (
    justification is null or char_length(justification) <= 2000
  ),
  constraint pc_tickets_payee_length check (
    suggested_payee is null or char_length(btrim(suggested_payee)) between 1 and 160
  ),
  constraint pc_tickets_status_check check (
    status in (
      'draft', 'submitted', 'under_review', 'on_hold', 'approved', 'rejected',
      'in_progress', 'expense_pending', 'financial_verification_pending',
      'closed', 'cancelled'
    )
  ),
  constraint pc_tickets_version_check check (version >= 1),
  -- Anything past draft, other than a cancelled draft, was submitted.
  constraint pc_tickets_submitted_shape check (
    status in ('draft', 'cancelled') or submitted_at is not null
  )
);

create unique index pc_tickets_requester_key_idx
  on public.pc_tickets (requester_id, idempotency_key)
  where idempotency_key is not null;
create index pc_tickets_status_idx on public.pc_tickets (status, created_at desc);
create index pc_tickets_branch_idx on public.pc_tickets (branch_id, status);
create index pc_tickets_requester_idx on public.pc_tickets (requester_id, created_at desc);
create index pc_tickets_assignee_idx on public.pc_tickets (assignee_id) where assignee_id is not null;
create index pc_tickets_category_idx on public.pc_tickets (category_id);

create trigger pc_tickets_set_updated_at
  before update on public.pc_tickets
  for each row execute function app_private.set_updated_at();

-- Requested items. Replaced as a set while the ticket is a draft.
create table public.pc_ticket_items (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_id uuid not null references public.pc_tickets (id) on delete restrict,
  line_no integer not null,
  description text not null,
  quantity numeric(12, 3) not null,
  unit text not null,
  estimated_unit_cost numeric(14, 2),
  estimated_total numeric(14, 2) generated always as (
    pg_catalog.round(quantity * estimated_unit_cost, 2)
  ) stored,
  constraint pc_ticket_items_line_key unique (ticket_id, line_no),
  constraint pc_ticket_items_description_length check (
    char_length(btrim(description)) between 1 and 300
  ),
  constraint pc_ticket_items_quantity_check check (quantity > 0 and quantity < 1000000000),
  constraint pc_ticket_items_unit_length check (char_length(btrim(unit)) between 1 and 24),
  constraint pc_ticket_items_cost_check check (
    estimated_unit_cost is null
    or (estimated_unit_cost >= 0 and estimated_unit_cost < 1000000000)
  )
);

-- Append-only discussion on a ticket.
create table public.pc_ticket_comments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  -- Exact order even when rows share a transaction timestamp.
  seq bigint generated always as identity,
  ticket_id uuid not null references public.pc_tickets (id) on delete restrict,
  author_id uuid not null references public.profiles (id) on delete restrict,
  body text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint pc_ticket_comments_body_length check (char_length(btrim(body)) between 1 and 2000)
);

create index pc_ticket_comments_ticket_idx on public.pc_ticket_comments (ticket_id, created_at);

-- Files attached to a ticket. A row exists before upload and counts only once finalized.
create table public.pc_ticket_attachments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_id uuid not null references public.pc_tickets (id) on delete restrict,
  storage_path text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  label text,
  uploaded_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  finalized_at timestamptz,
  constraint pc_ticket_attachments_path_key unique (storage_path),
  constraint pc_ticket_attachments_name_length check (char_length(btrim(file_name)) between 1 and 160),
  constraint pc_ticket_attachments_mime_check check (
    mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  ),
  constraint pc_ticket_attachments_size_check check (size_bytes between 1 and 10485760),
  constraint pc_ticket_attachments_label_length check (
    label is null or char_length(btrim(label)) between 1 and 80
  )
);

create index pc_ticket_attachments_ticket_idx on public.pc_ticket_attachments (ticket_id);

-- Append-only activity timeline.
create table public.pc_ticket_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  -- Exact order even when several events share one transaction timestamp.
  seq bigint generated always as identity,
  ticket_id uuid not null references public.pc_tickets (id) on delete restrict,
  action text not null,
  previous_status text,
  next_status text,
  reason text,
  version integer,
  actor_id uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint pc_ticket_events_action_length check (char_length(btrim(action)) between 1 and 60),
  constraint pc_ticket_events_reason_length check (reason is null or char_length(reason) <= 2000)
);

create index pc_ticket_events_ticket_idx on public.pc_ticket_events (ticket_id, created_at);

comment on table public.pc_tickets is
  'M9.1 Purchasing & Cost ticket. Status moves only through guarded functions. No stock effect.';
comment on table public.pc_ticket_events is
  'Append-only activity history for a Purchasing & Cost ticket.';

insert into public.pc_categories (code, name, sort_order)
values
  ('godown_equipment', 'Godown equipment', 10),
  ('office_equipment', 'Office equipment', 20),
  ('operational_purchases', 'Operational purchases', 30),
  ('vehicle_fuel', 'Vehicle fuel', 40),
  ('vehicle_maintenance', 'Vehicle maintenance', 50),
  ('vehicle_repairs', 'Vehicle repairs', 60),
  ('loading_labour_charges', 'Loading and labour charges', 70),
  ('cleaning_housekeeping', 'Cleaning and housekeeping', 80),
  ('godown_maintenance', 'Godown maintenance', 90),
  ('office_maintenance', 'Office maintenance', 100),
  ('electrical_work', 'Electrical work', 110),
  ('plumbing', 'Plumbing', 120),
  ('cctv_security_equipment', 'CCTV and security equipment', 130),
  ('stationery', 'Stationery', 140),
  ('utility_expenses', 'Utility expenses', 150),
  ('software_subscriptions', 'Software subscriptions', 160),
  ('rent', 'Rent', 170),
  ('employee_reimbursements', 'Employee reimbursements', 180),
  ('petty_cash_requests', 'Petty cash requests', 190),
  ('general_operational', 'General operational requirements', 200),
  ('other_expenses', 'Other expenses', 210)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Guards and helpers (not callable by the browser except the read helpers noted below)
-- ---------------------------------------------------------------------------

-- History rows are never edited or removed.
create or replace function app_private.pc_block_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'purchasing history is append-only' using errcode = '42501';
end;
$$;

create trigger pc_ticket_events_append_only
  before update or delete on public.pc_ticket_events
  for each row execute function app_private.pc_block_mutation();

create trigger pc_ticket_comments_append_only
  before update or delete on public.pc_ticket_comments
  for each row execute function app_private.pc_block_mutation();

-- Attachments may only be finalized once and never removed.
create or replace function app_private.pc_attachment_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'ticket attachments cannot be removed' using errcode = '42501';
  end if;
  if old.finalized_at is not null
    or new.ticket_id is distinct from old.ticket_id
    or new.storage_path is distinct from old.storage_path
    or new.uploaded_by is distinct from old.uploaded_by
  then
    raise exception 'ticket attachments cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger pc_ticket_attachments_guard
  before update or delete on public.pc_ticket_attachments
  for each row execute function app_private.pc_attachment_guard();

revoke all on function app_private.pc_block_mutation() from public, anon, authenticated, service_role;
revoke all on function app_private.pc_attachment_guard() from public, anon, authenticated, service_role;

create or replace function app_private.pc_assert_access()
returns void
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('purchasing.access') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

-- Assigned to a godown through user_branch_assignments. Deliberately not can_work_at_branch,
-- which is company-wide for Accounts and Office Manager. Purchasing scope is stricter.
create or replace function app_private.pc_is_assigned_to_branch(target_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_branch_assignments
    where user_branch_assignments.user_id = auth.uid()
      and user_branch_assignments.branch_id = target_branch
  );
$$;

-- Who may see a ticket. Used by row level security and by every read function.
create or replace function app_private.pc_can_view_ticket(
  p_requester uuid,
  p_scope text,
  p_branch uuid,
  p_assignee uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Access comes from organizational scope only. Being the requester or the assignee does NOT
  -- widen it: a requester whose godown assignment is removed loses the ticket, and a ticket with
  -- a null or unknown scope is never opened by an id match. p_requester and p_assignee stay in
  -- the signature for the callers and for later milestones, but they grant nothing here.
  -- coalesce: a null input makes the whole expression null, and "not null" would otherwise slip
  -- past an IF guard in the read functions. The answer is always true or false.
  select coalesce(
    auth.uid() is not null
    and app_private.has_permission('purchasing.access')
    and (
      app_private.has_permission('purchasing.ticket.read_all')
      or (p_scope = 'office' and app_private.has_permission('purchasing.scope.office'))
      or (
        p_scope = 'godown'
        and p_branch is not null
        and app_private.pc_is_assigned_to_branch(p_branch)
      )
    ),
    false
  );
$$;

create or replace function app_private.pc_can_view_ticket_id(p_ticket uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pc_tickets t
    where t.id = p_ticket
      and app_private.pc_can_view_ticket(t.requester_id, t.scope_kind, t.branch_id, t.assignee_id)
  );
$$;

-- Storage: an upload is allowed only for a pending attachment row the caller created,
-- on a ticket the caller raised and that is still editable.
create or replace function app_private.pc_can_store_attachment(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pc_ticket_attachments a
    join public.pc_tickets t on t.id = a.ticket_id
    where a.storage_path = object_name
      and a.finalized_at is null
      and a.uploaded_by = auth.uid()
      and t.requester_id = auth.uid()
      and t.status in ('draft', 'on_hold')
      and app_private.has_permission('purchasing.access')
      -- Still inside the requester's scope: losing the godown assignment ends storage rights too.
      and app_private.pc_can_view_ticket(t.requester_id, t.scope_kind, t.branch_id, t.assignee_id)
  );
$$;

create or replace function app_private.pc_can_read_attachment(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pc_ticket_attachments a
    where a.storage_path = object_name
      and a.finalized_at is not null
      and app_private.pc_can_view_ticket_id(a.ticket_id)
  );
$$;

-- The one role label stored on a ticket. Accounts wins over Godown Manager over Office Manager.
create or replace function app_private.pc_requester_role_code()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select roles.code
  from public.user_roles
  join public.roles on roles.id = user_roles.role_id
  where user_roles.user_id = auth.uid()
    and roles.code in ('godown_manager', 'office_manager', 'accounts')
  order by case roles.code when 'accounts' then 1 when 'godown_manager' then 2 else 3 end
  limit 1;
$$;

-- Text cleaners. Messages are short because the app shows them to the operator.
create or replace function app_private.pc_clean_text(
  raw_value text,
  min_length integer,
  max_length integer,
  label text
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := pg_catalog.btrim(coalesce(raw_value, ''));
begin
  if char_length(cleaned) < min_length or char_length(cleaned) > max_length then
    raise exception '% must be % to % characters', label, min_length, max_length
      using errcode = '23514';
  end if;
  return cleaned;
end;
$$;

create or replace function app_private.pc_clean_optional_text(
  raw_value text,
  max_length integer,
  label text
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := pg_catalog.btrim(coalesce(raw_value, ''));
begin
  if cleaned = '' then
    return null;
  end if;
  if char_length(cleaned) > max_length then
    raise exception '% must be at most % characters', label, max_length using errcode = '23514';
  end if;
  return cleaned;
end;
$$;

-- Exact decimal parsing: at most two decimals for money, three for quantity. No exponent form.
create or replace function app_private.pc_parse_decimal(
  raw_value text,
  max_decimals integer,
  label text
)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := pg_catalog.btrim(coalesce(raw_value, ''));
begin
  if cleaned = '' then
    return null;
  end if;
  if cleaned !~ ('^[0-9]{1,12}(\.[0-9]{1,' || max_decimals::text || '})?$') then
    raise exception '% must be a number with at most % decimals', label, max_decimals
      using errcode = '23514';
  end if;
  return cleaned::numeric;
end;
$$;

create or replace function app_private.pc_parse_date(raw_value text, label text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := pg_catalog.btrim(coalesce(raw_value, ''));
begin
  if cleaned = '' then
    return null;
  end if;
  if cleaned !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception '% must be a date', label using errcode = '23514';
  end if;
  begin
    return cleaned::date;
  exception when others then
    raise exception '% must be a real date', label using errcode = '23514';
  end;
end;
$$;

create or replace function app_private.pc_record_ticket_event(
  p_ticket uuid,
  p_action text,
  p_previous text,
  p_next text,
  p_reason text,
  p_version integer
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.pc_ticket_events (
    ticket_id, action, previous_status, next_status, reason, version, actor_id
  )
  values (p_ticket, p_action, p_previous, p_next, p_reason, p_version, auth.uid());
$$;

-- Lock a ticket row and check the caller's version. Locking serializes double clicks.
create or replace function app_private.pc_lock_ticket(p_ticket uuid, p_expected_version integer)
returns public.pc_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
begin
  select * into selected from public.pc_tickets where id = p_ticket for update;
  if not found
    or not app_private.pc_can_view_ticket(
      selected.requester_id, selected.scope_kind, selected.branch_id, selected.assignee_id
    )
  then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  if p_expected_version is null or selected.version is distinct from p_expected_version then
    raise exception 'changed by someone else' using errcode = 'PT409';
  end if;
  return selected;
end;
$$;

-- Validate the scope a person wants to raise a ticket for.
create or replace function app_private.pc_assert_scope_allowed(p_scope text, p_branch uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_scope = 'office' then
    if p_branch is not null then
      raise exception 'an office ticket has no godown' using errcode = '23514';
    end if;
    if not app_private.has_permission('purchasing.scope.office') then
      raise exception 'not authorized for office tickets' using errcode = '42501';
    end if;
  elsif p_scope = 'godown' then
    if p_branch is null then
      raise exception 'choose a godown' using errcode = '23514';
    end if;
    if not exists (select 1 from public.branches where id = p_branch and is_active) then
      raise exception 'that godown is not available' using errcode = '23514';
    end if;
    if not (
      app_private.has_permission('purchasing.ticket.read_all')
      or app_private.pc_is_assigned_to_branch(p_branch)
    ) then
      raise exception 'not authorized for that godown' using errcode = '42501';
    end if;
  else
    raise exception 'scope must be godown or office' using errcode = '23514';
  end if;
end;
$$;

revoke all on function app_private.pc_assert_access() from public, anon, authenticated, service_role;
revoke all on function app_private.pc_is_assigned_to_branch(uuid) from public, anon, service_role;
revoke all on function app_private.pc_can_view_ticket(uuid, text, uuid, uuid) from public, anon, service_role;
revoke all on function app_private.pc_can_view_ticket_id(uuid) from public, anon, service_role;
revoke all on function app_private.pc_can_store_attachment(text) from public, anon, service_role;
revoke all on function app_private.pc_can_read_attachment(text) from public, anon, service_role;
revoke all on function app_private.pc_requester_role_code() from public, anon, authenticated, service_role;
revoke all on function app_private.pc_clean_text(text, integer, integer, text) from public, anon, authenticated, service_role;
revoke all on function app_private.pc_clean_optional_text(text, integer, text) from public, anon, authenticated, service_role;
revoke all on function app_private.pc_parse_decimal(text, integer, text) from public, anon, authenticated, service_role;
revoke all on function app_private.pc_parse_date(text, text) from public, anon, authenticated, service_role;
revoke all on function app_private.pc_record_ticket_event(uuid, text, text, text, text, integer) from public, anon, authenticated, service_role;
revoke all on function app_private.pc_lock_ticket(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function app_private.pc_assert_scope_allowed(text, uuid) from public, anon, authenticated, service_role;

-- Row level security and storage policies call these as the signed-in role.
grant execute on function app_private.pc_is_assigned_to_branch(uuid) to authenticated;
grant execute on function app_private.pc_can_view_ticket(uuid, text, uuid, uuid) to authenticated;
grant execute on function app_private.pc_can_view_ticket_id(uuid) to authenticated;
grant execute on function app_private.pc_can_store_attachment(text) to authenticated;
grant execute on function app_private.pc_can_read_attachment(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Row level security: read only for the signed-in role, no direct writes
-- ---------------------------------------------------------------------------

alter table public.pc_categories enable row level security;
alter table public.pc_categories force row level security;
alter table public.pc_tickets enable row level security;
alter table public.pc_tickets force row level security;
alter table public.pc_ticket_items enable row level security;
alter table public.pc_ticket_items force row level security;
alter table public.pc_ticket_comments enable row level security;
alter table public.pc_ticket_comments force row level security;
alter table public.pc_ticket_attachments enable row level security;
alter table public.pc_ticket_attachments force row level security;
alter table public.pc_ticket_events enable row level security;
alter table public.pc_ticket_events force row level security;

revoke all on public.pc_categories from public, anon, authenticated, service_role;
revoke all on public.pc_tickets from public, anon, authenticated, service_role;
revoke all on public.pc_ticket_items from public, anon, authenticated, service_role;
revoke all on public.pc_ticket_comments from public, anon, authenticated, service_role;
revoke all on public.pc_ticket_attachments from public, anon, authenticated, service_role;
revoke all on public.pc_ticket_events from public, anon, authenticated, service_role;
revoke all on sequence public.pc_ticket_seq from public, anon, authenticated, service_role;

grant select on public.pc_categories to authenticated;
grant select on public.pc_tickets to authenticated;
grant select on public.pc_ticket_items to authenticated;
grant select on public.pc_ticket_comments to authenticated;
grant select on public.pc_ticket_attachments to authenticated;
grant select on public.pc_ticket_events to authenticated;

create policy pc_categories_select on public.pc_categories
  for select to authenticated
  using (app_private.has_permission('purchasing.access'));

create policy pc_tickets_select on public.pc_tickets
  for select to authenticated
  using (app_private.pc_can_view_ticket(requester_id, scope_kind, branch_id, assignee_id));

create policy pc_ticket_items_select on public.pc_ticket_items
  for select to authenticated
  using (app_private.pc_can_view_ticket_id(ticket_id));

create policy pc_ticket_comments_select on public.pc_ticket_comments
  for select to authenticated
  using (app_private.pc_can_view_ticket_id(ticket_id));

create policy pc_ticket_attachments_select on public.pc_ticket_attachments
  for select to authenticated
  using (finalized_at is not null and app_private.pc_can_view_ticket_id(ticket_id));

create policy pc_ticket_events_select on public.pc_ticket_events
  for select to authenticated
  using (app_private.pc_can_view_ticket_id(ticket_id));

-- ---------------------------------------------------------------------------
-- 5. Private document bucket
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'purchasing-cost-documents',
  'purchasing-cost-documents',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do nothing;

create policy purchasing_cost_documents_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'purchasing-cost-documents'
    and app_private.pc_can_store_attachment(name)
  );

create policy purchasing_cost_documents_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'purchasing-cost-documents'
    and app_private.pc_can_read_attachment(name)
  );

-- ---------------------------------------------------------------------------
-- 6. Functions the app calls
-- ---------------------------------------------------------------------------

-- What the ticket form and filters need: categories, the scopes this person may raise for, and flags.
create or replace function public.pc_get_form_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  can_all boolean;
begin
  perform app_private.pc_assert_access();
  can_all := app_private.has_permission('purchasing.ticket.read_all');

  return jsonb_build_object(
    'categories', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id, 'code', c.code, 'name', c.name, 'is_active', c.is_active
        )
        order by c.sort_order, c.name
      )
      from public.pc_categories c
    ), '[]'::jsonb),
    'godowns', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', b.id, 'code', b.code, 'name', b.name)
        order by b.name
      )
      from public.branches b
      where b.is_active
        and (can_all or app_private.pc_is_assigned_to_branch(b.id))
    ), '[]'::jsonb),
    'can_create', app_private.has_permission('purchasing.ticket.create'),
    'can_office', app_private.has_permission('purchasing.scope.office'),
    'can_manage_categories', app_private.has_permission('purchasing.category.manage'),
    'role_code', app_private.pc_requester_role_code()
  );
end;
$$;

-- Create or update a draft. p_payload carries the form fields and the item list.
create or replace function public.pc_save_ticket(
  p_ticket_id uuid,
  p_expected_version integer,
  p_idempotency_key text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
  existing public.pc_tickets;
  cleaned_key text;
  v_title text;
  v_description text;
  v_category uuid;
  v_subcategory text;
  v_scope text;
  v_branch uuid;
  v_priority text;
  v_financial boolean;
  v_amount numeric;
  v_justification text;
  v_required_by date;
  v_payee text;
  v_items jsonb;
  item jsonb;
  item_count integer;
  line integer := 0;
  all_costed boolean := true;
  items_total numeric := 0;
  unit_cost numeric;
  qty numeric;
  new_id uuid;
  next_version integer;
  role_code text;
begin
  perform app_private.pc_assert_access();
  perform app_private.assert_permission('purchasing.ticket.create');

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'ticket details are missing' using errcode = '23514';
  end if;

  v_title := app_private.pc_clean_text(p_payload ->> 'title', 3, 160, 'Title');
  v_description := app_private.pc_clean_optional_text(p_payload ->> 'description', 4000, 'Description');
  v_subcategory := app_private.pc_clean_optional_text(p_payload ->> 'subcategory', 80, 'Subcategory');
  v_justification := app_private.pc_clean_optional_text(p_payload ->> 'justification', 2000, 'Justification');
  v_payee := app_private.pc_clean_optional_text(p_payload ->> 'suggested_payee', 160, 'Suggested vendor or payee');
  v_required_by := app_private.pc_parse_date(p_payload ->> 'required_by', 'Required-by date');
  v_scope := coalesce(nullif(pg_catalog.btrim(p_payload ->> 'scope_kind'), ''), '');
  v_priority := coalesce(nullif(pg_catalog.btrim(p_payload ->> 'priority'), ''), 'medium');
  v_financial := coalesce((p_payload ->> 'is_financial')::boolean, true);

  if coalesce(p_payload ->> 'category_id', '') !~ '^[0-9a-fA-F-]{36}$' then
    raise exception 'choose a category' using errcode = '23514';
  end if;
  v_category := (p_payload ->> 'category_id')::uuid;

  if v_priority not in ('low', 'medium', 'high', 'critical') then
    raise exception 'priority is not valid' using errcode = '23514';
  end if;

  if coalesce(p_payload ->> 'branch_id', '') ~ '^[0-9a-fA-F-]{36}$' then
    v_branch := (p_payload ->> 'branch_id')::uuid;
  end if;
  if v_scope = 'office' then
    v_branch := null;
  end if;
  perform app_private.pc_assert_scope_allowed(v_scope, v_branch);

  v_amount := app_private.pc_parse_decimal(p_payload ->> 'estimated_amount', 2, 'Estimated expenditure');

  v_items := coalesce(p_payload -> 'items', '[]'::jsonb);
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'items must be a list' using errcode = '23514';
  end if;
  item_count := jsonb_array_length(v_items);
  if item_count > 50 then
    raise exception 'a ticket can list at most 50 items' using errcode = '23514';
  end if;

  -- Validate every item and total the costs before anything is written.
  for item in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'each item must be an object' using errcode = '23514';
    end if;
    perform app_private.pc_clean_text(item ->> 'description', 1, 300, 'Item description');
    perform app_private.pc_clean_text(item ->> 'unit', 1, 24, 'Item unit');
    qty := app_private.pc_parse_decimal(item ->> 'quantity', 3, 'Item quantity');
    if qty is null or qty <= 0 then
      raise exception 'item quantity must be more than zero' using errcode = '23514';
    end if;
    unit_cost := app_private.pc_parse_decimal(item ->> 'estimated_unit_cost', 2, 'Item unit cost');
    if unit_cost is null then
      all_costed := false;
    else
      items_total := items_total + pg_catalog.round(qty * unit_cost, 2);
    end if;
    if not v_financial and unit_cost is not null then
      raise exception 'a non-financial ticket cannot carry item costs' using errcode = '23514';
    end if;
  end loop;

  if not v_financial then
    if v_amount is not null then
      raise exception 'a non-financial ticket has no estimated expenditure' using errcode = '23514';
    end if;
  elsif item_count > 0 and all_costed then
    -- Item costs are the authority when every item has one.
    v_amount := items_total;
  end if;

  if p_ticket_id is null then
    cleaned_key := app_private.clean_idempotency_key(p_idempotency_key);
    role_code := app_private.pc_requester_role_code();
    if role_code is null then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    -- A repeated save with the same key returns the ticket already created.
    select * into existing
    from public.pc_tickets
    where requester_id = auth.uid() and idempotency_key = cleaned_key;
    if found then
      return jsonb_build_object(
        'id', existing.id, 'ticket_no', existing.ticket_no,
        'status', existing.status, 'version', existing.version
      );
    end if;

    if not exists (select 1 from public.pc_categories where id = v_category and is_active) then
      raise exception 'that category is not available' using errcode = '23514';
    end if;

    -- Two requests with the same key can run at once: both pass the check above and the
    -- second hits the unique index. Treat that as a replay and return the first ticket.
    begin
      insert into public.pc_tickets (
        ticket_no, title, description, category_id, subcategory, scope_kind, branch_id,
        requester_id, requester_role_code, priority, is_financial, estimated_amount,
        justification, required_by, suggested_payee, status, version,
        idempotency_key, updated_by
      )
      values (
        'PCT-' || pg_catalog.lpad(pg_catalog.nextval('public.pc_ticket_seq')::text, 6, '0'),
        v_title, v_description, v_category, v_subcategory, v_scope, v_branch,
        auth.uid(), role_code, v_priority, v_financial, v_amount,
        v_justification, v_required_by, v_payee, 'draft', 1,
        cleaned_key, auth.uid()
      )
      returning * into selected;
    exception when unique_violation then
      select * into existing
      from public.pc_tickets
      where requester_id = auth.uid() and idempotency_key = cleaned_key;
      if not found then
        raise;
      end if;
      return jsonb_build_object(
        'id', existing.id, 'ticket_no', existing.ticket_no,
        'status', existing.status, 'version', existing.version
      );
    end;
    next_version := 1;
    perform app_private.pc_record_ticket_event(selected.id, 'created', null, 'draft', null, 1);
    perform app_private.write_audit(
      auth.uid(), 'purchasing.ticket.created', 'pc_tickets', selected.id,
      jsonb_build_object('ticket_no', selected.ticket_no)
    );
  else
    selected := app_private.pc_lock_ticket(p_ticket_id, p_expected_version);
    if selected.requester_id is distinct from auth.uid() or selected.status <> 'draft' then
      raise exception 'only the requester can edit a draft ticket' using errcode = '42501';
    end if;
    -- A category already on the ticket may stay even after it was deactivated.
    if v_category is distinct from selected.category_id
      and not exists (select 1 from public.pc_categories where id = v_category and is_active)
    then
      raise exception 'that category is not available' using errcode = '23514';
    end if;
    next_version := selected.version + 1;
    update public.pc_tickets
    set title = v_title,
        description = v_description,
        category_id = v_category,
        subcategory = v_subcategory,
        scope_kind = v_scope,
        branch_id = v_branch,
        priority = v_priority,
        is_financial = v_financial,
        estimated_amount = v_amount,
        justification = v_justification,
        required_by = v_required_by,
        suggested_payee = v_payee,
        version = next_version,
        updated_by = auth.uid()
    where id = selected.id;
    delete from public.pc_ticket_items where ticket_id = selected.id;
    perform app_private.pc_record_ticket_event(selected.id, 'updated', 'draft', 'draft', null, next_version);
  end if;

  line := 0;
  for item in select value from jsonb_array_elements(v_items) loop
    line := line + 1;
    insert into public.pc_ticket_items (
      ticket_id, line_no, description, quantity, unit, estimated_unit_cost
    )
    values (
      selected.id, line,
      app_private.pc_clean_text(item ->> 'description', 1, 300, 'Item description'),
      app_private.pc_parse_decimal(item ->> 'quantity', 3, 'Item quantity'),
      app_private.pc_clean_text(item ->> 'unit', 1, 24, 'Item unit'),
      app_private.pc_parse_decimal(item ->> 'estimated_unit_cost', 2, 'Item unit cost')
    );
  end loop;

  new_id := selected.id;
  return jsonb_build_object(
    'id', new_id,
    'ticket_no', selected.ticket_no,
    'status', 'draft',
    'version', next_version
  );
end;
$$;

-- Send a finished draft to Admin review.
create or replace function public.pc_submit_ticket(p_ticket_id uuid, p_expected_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
  next_version integer;
begin
  perform app_private.pc_assert_access();
  perform app_private.assert_permission('purchasing.ticket.create');
  selected := app_private.pc_lock_ticket(p_ticket_id, p_expected_version);

  if selected.requester_id is distinct from auth.uid() then
    raise exception 'only the requester can submit this ticket' using errcode = '42501';
  end if;
  if selected.status <> 'draft' then
    raise exception 'only a draft can be submitted' using errcode = '23514';
  end if;

  -- Re-check the scope: assignments can change between saving and submitting.
  perform app_private.pc_assert_scope_allowed(selected.scope_kind, selected.branch_id);

  if coalesce(pg_catalog.btrim(selected.description), '') = '' then
    raise exception 'add a description before submitting' using errcode = '23514';
  end if;
  if char_length(coalesce(pg_catalog.btrim(selected.justification), '')) < 5 then
    raise exception 'add the justification before submitting' using errcode = '23514';
  end if;
  if selected.is_financial and coalesce(selected.estimated_amount, 0) <= 0 then
    raise exception 'add the estimated expenditure before submitting' using errcode = '23514';
  end if;

  next_version := selected.version + 1;
  update public.pc_tickets
  set status = 'submitted',
      submitted_at = pg_catalog.now(),
      version = next_version,
      updated_by = auth.uid()
  where id = selected.id;

  perform app_private.pc_record_ticket_event(selected.id, 'submitted', 'draft', 'submitted', null, next_version);
  perform app_private.write_audit(
    auth.uid(), 'purchasing.ticket.submitted', 'pc_tickets', selected.id,
    jsonb_build_object('ticket_no', selected.ticket_no)
  );

  return jsonb_build_object(
    'id', selected.id, 'ticket_no', selected.ticket_no,
    'status', 'submitted', 'version', next_version
  );
end;
$$;

-- The requester withdraws a draft.
create or replace function public.pc_cancel_ticket(
  p_ticket_id uuid,
  p_expected_version integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
  cleaned_reason text;
  next_version integer;
begin
  perform app_private.pc_assert_access();
  perform app_private.assert_permission('purchasing.ticket.create');
  cleaned_reason := app_private.pc_clean_text(p_reason, 3, 500, 'Reason');
  selected := app_private.pc_lock_ticket(p_ticket_id, p_expected_version);

  if selected.requester_id is distinct from auth.uid() or selected.status <> 'draft' then
    raise exception 'only the requester can cancel a draft ticket' using errcode = '42501';
  end if;

  next_version := selected.version + 1;
  update public.pc_tickets
  set status = 'cancelled', version = next_version, updated_by = auth.uid()
  where id = selected.id;

  perform app_private.pc_record_ticket_event(
    selected.id, 'cancelled', 'draft', 'cancelled', cleaned_reason, next_version
  );
  perform app_private.write_audit(
    auth.uid(), 'purchasing.ticket.cancelled', 'pc_tickets', selected.id,
    jsonb_build_object('ticket_no', selected.ticket_no)
  );

  return jsonb_build_object(
    'id', selected.id, 'ticket_no', selected.ticket_no,
    'status', 'cancelled', 'version', next_version
  );
end;
$$;

-- Add a comment. Anyone who can see the ticket may comment until it is cancelled.
create or replace function public.pc_add_ticket_comment(p_ticket_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
  cleaned_body text;
  comment_id uuid;
begin
  perform app_private.pc_assert_access();
  cleaned_body := app_private.pc_clean_text(p_body, 1, 2000, 'Comment');

  select * into selected from public.pc_tickets where id = p_ticket_id for update;
  if not found
    or not app_private.pc_can_view_ticket(
      selected.requester_id, selected.scope_kind, selected.branch_id, selected.assignee_id
    )
  then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  if selected.status = 'cancelled' then
    raise exception 'a cancelled ticket cannot take comments' using errcode = '23514';
  end if;

  insert into public.pc_ticket_comments (ticket_id, author_id, body)
  values (selected.id, auth.uid(), cleaned_body)
  returning id into comment_id;

  perform app_private.pc_record_ticket_event(
    selected.id, 'commented', selected.status, selected.status, null, selected.version
  );

  return jsonb_build_object('id', comment_id);
end;
$$;

-- Step 1 of an upload: reserve a server-chosen path. The browser uploads to that path next.
create or replace function public.pc_create_ticket_attachment_upload(
  p_ticket_id uuid,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint,
  p_label text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
  cleaned_name text;
  attachment_id uuid := pg_catalog.gen_random_uuid();
  object_path text;
begin
  perform app_private.pc_assert_access();
  cleaned_name := app_private.pc_clean_text(
    pg_catalog.regexp_replace(coalesce(p_file_name, ''), '[\\/:*?"<>|]+', '_', 'g'),
    1, 160, 'File name'
  );
  if p_mime_type is null
    or p_mime_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  then
    raise exception 'attach a PDF, JPEG, PNG or WebP file' using errcode = '23514';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 10485760 then
    raise exception 'a file must be 10 MB or smaller' using errcode = '23514';
  end if;

  select * into selected from public.pc_tickets where id = p_ticket_id for update;
  if not found
    or not app_private.pc_can_view_ticket(
      selected.requester_id, selected.scope_kind, selected.branch_id, selected.assignee_id
    )
  then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  if selected.requester_id is distinct from auth.uid() or selected.status not in ('draft', 'on_hold') then
    raise exception 'files can be added only by the requester while the ticket is a draft or on hold'
      using errcode = '42501';
  end if;
  if (
    select count(*) from public.pc_ticket_attachments
    where ticket_id = selected.id and finalized_at is not null
  ) >= 20 then
    raise exception 'a ticket can hold at most 20 files' using errcode = '23514';
  end if;

  object_path := selected.id::text || '/' || attachment_id::text;
  insert into public.pc_ticket_attachments (
    id, ticket_id, storage_path, file_name, mime_type, size_bytes, label, uploaded_by
  )
  values (
    attachment_id, selected.id, object_path, cleaned_name, p_mime_type, p_size_bytes,
    app_private.pc_clean_optional_text(p_label, 80, 'Label'), auth.uid()
  );

  return jsonb_build_object(
    'id', attachment_id,
    'bucket', 'purchasing-cost-documents',
    'path', object_path
  );
end;
$$;

-- Step 2 of an upload: confirm the file really exists in storage before it is listed.
create or replace function public.pc_finalize_ticket_attachment(p_attachment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  attachment public.pc_ticket_attachments;
  selected public.pc_tickets;
  stored_size bigint;
begin
  perform app_private.pc_assert_access();

  select * into attachment from public.pc_ticket_attachments where id = p_attachment_id for update;
  if not found or attachment.uploaded_by is distinct from auth.uid() then
    raise exception 'upload not found' using errcode = 'P0002';
  end if;
  if attachment.finalized_at is not null then
    return jsonb_build_object('id', attachment.id);
  end if;

  select * into selected from public.pc_tickets where id = attachment.ticket_id;
  select (storage.objects.metadata ->> 'size')::bigint
  into stored_size
  from storage.objects
  where storage.objects.bucket_id = 'purchasing-cost-documents'
    and storage.objects.name = attachment.storage_path;

  if stored_size is null then
    raise exception 'the file was not uploaded' using errcode = '23514';
  end if;
  if stored_size < 1 or stored_size > 10485760 then
    raise exception 'a file must be 10 MB or smaller' using errcode = '23514';
  end if;

  update public.pc_ticket_attachments
  set finalized_at = pg_catalog.now(), size_bytes = stored_size
  where id = attachment.id;

  perform app_private.pc_record_ticket_event(
    selected.id, 'attachment_added', selected.status, selected.status, attachment.file_name, selected.version
  );

  return jsonb_build_object('id', attachment.id);
end;
$$;

-- Add, rename or deactivate a ticket category. Admin only. Rows are never deleted.
create or replace function public.pc_save_category(
  p_category_id uuid,
  p_name text,
  p_is_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_name text;
  cleaned_code text;
  saved public.pc_categories;
begin
  perform app_private.pc_assert_access();
  perform app_private.assert_permission('purchasing.category.manage');
  cleaned_name := app_private.pc_clean_text(p_name, 2, 80, 'Category name');

  if p_category_id is null then
    cleaned_code := pg_catalog.btrim(
      pg_catalog.regexp_replace(pg_catalog.lower(cleaned_name), '[^a-z0-9]+', '_', 'g'), '_'
    );
    if cleaned_code !~ '^[a-z0-9_]{2,60}$' then
      raise exception 'category name needs letters or numbers' using errcode = '23514';
    end if;
    begin
      insert into public.pc_categories (code, name, sort_order, is_active, created_by)
      values (
        cleaned_code, cleaned_name,
        coalesce((select max(sort_order) from public.pc_categories), 0) + 10,
        coalesce(p_is_active, true), auth.uid()
      )
      returning * into saved;
    exception when unique_violation then
      raise exception 'a category with that name already exists' using errcode = '23505';
    end;
  else
    begin
      update public.pc_categories
      set name = cleaned_name, is_active = coalesce(p_is_active, is_active)
      where id = p_category_id
      returning * into saved;
    exception when unique_violation then
      raise exception 'a category with that name already exists' using errcode = '23505';
    end;
    if not found then
      raise exception 'category not found' using errcode = 'P0002';
    end if;
  end if;

  perform app_private.write_audit(
    auth.uid(), 'purchasing.category.saved', 'pc_categories', saved.id,
    jsonb_build_object('name', saved.name, 'is_active', saved.is_active)
  );

  return jsonb_build_object(
    'id', saved.id, 'code', saved.code, 'name', saved.name, 'is_active', saved.is_active
  );
end;
$$;

-- List tickets the caller may see. Amounts come back as text so no precision is lost.
create or replace function public.pc_list_tickets(p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_view text := coalesce(f ->> 'view', 'all');
  v_status text := nullif(pg_catalog.btrim(f ->> 'status'), '');
  v_priority text := nullif(pg_catalog.btrim(f ->> 'priority'), '');
  v_category uuid;
  v_branch uuid;
  v_search text := nullif(pg_catalog.btrim(f ->> 'search'), '');
  v_from timestamptz;
  v_to timestamptz;
  v_page integer := greatest(coalesce((f ->> 'page')::integer, 1), 1);
  v_size integer := least(greatest(coalesce((f ->> 'page_size')::integer, 25), 1), 200);
  v_pattern text;
  v_total integer;
  v_items jsonb;
begin
  perform app_private.pc_assert_access();

  if v_view not in ('all', 'mine', 'assigned') then
    raise exception 'view is not valid' using errcode = '23514';
  end if;
  if coalesce(f ->> 'category_id', '') ~ '^[0-9a-fA-F-]{36}$' then
    v_category := (f ->> 'category_id')::uuid;
  end if;
  if coalesce(f ->> 'branch_id', '') ~ '^[0-9a-fA-F-]{36}$' then
    v_branch := (f ->> 'branch_id')::uuid;
  end if;
  if nullif(f ->> 'created_from', '') is not null then
    v_from := (f ->> 'created_from')::timestamptz;
  end if;
  if nullif(f ->> 'created_to', '') is not null then
    v_to := (f ->> 'created_to')::timestamptz;
  end if;
  if v_search is not null then
    v_search := pg_catalog.left(v_search, 80);
    v_pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(v_search, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  select count(*) into v_total
  from public.pc_tickets t
  join public.profiles rq on rq.id = t.requester_id
  where app_private.pc_can_view_ticket(t.requester_id, t.scope_kind, t.branch_id, t.assignee_id)
    and (v_view <> 'mine' or t.requester_id = auth.uid())
    and (v_view <> 'assigned' or t.assignee_id = auth.uid())
    and (v_status is null or t.status = v_status)
    and (v_priority is null or t.priority = v_priority)
    and (v_category is null or t.category_id = v_category)
    and (v_branch is null or t.branch_id = v_branch)
    and (v_from is null or t.created_at >= v_from)
    and (v_to is null or t.created_at < v_to)
    and (
      v_pattern is null
      or t.title ilike v_pattern
      or t.ticket_no ilike v_pattern
      or rq.full_name ilike v_pattern
    );

  select coalesce(jsonb_agg(page_row order by page_row_created desc), '[]'::jsonb)
  into v_items
  from (
    select
      t.created_at as page_row_created,
      jsonb_build_object(
        'id', t.id,
        'ticket_no', t.ticket_no,
        'title', t.title,
        'status', t.status,
        'priority', t.priority,
        'category_id', t.category_id,
        'category_name', c.name,
        'subcategory', t.subcategory,
        'scope_kind', t.scope_kind,
        'branch_id', t.branch_id,
        'branch_name', b.name,
        'branch_code', b.code,
        'requester_id', t.requester_id,
        'requester_name', rq.full_name,
        'requester_role_code', t.requester_role_code,
        'assignee_id', t.assignee_id,
        'assignee_name', asg.full_name,
        'is_financial', t.is_financial,
        'estimated_amount', t.estimated_amount::text,
        -- Approved amounts arrive with M9.2.
        'approved_amount', null,
        'required_by', t.required_by,
        'submitted_at', t.submitted_at,
        'created_at', t.created_at,
        'updated_at', t.updated_at,
        'version', t.version,
        'attachment_count', (
          select count(*) from public.pc_ticket_attachments a
          where a.ticket_id = t.id and a.finalized_at is not null
        ),
        'comment_count', (
          select count(*) from public.pc_ticket_comments m where m.ticket_id = t.id
        )
      ) as page_row
    from public.pc_tickets t
    join public.profiles rq on rq.id = t.requester_id
    join public.pc_categories c on c.id = t.category_id
    left join public.branches b on b.id = t.branch_id
    left join public.profiles asg on asg.id = t.assignee_id
    where app_private.pc_can_view_ticket(t.requester_id, t.scope_kind, t.branch_id, t.assignee_id)
      and (v_view <> 'mine' or t.requester_id = auth.uid())
      and (v_view <> 'assigned' or t.assignee_id = auth.uid())
      and (v_status is null or t.status = v_status)
      and (v_priority is null or t.priority = v_priority)
      and (v_category is null or t.category_id = v_category)
      and (v_branch is null or t.branch_id = v_branch)
      and (v_from is null or t.created_at >= v_from)
      and (v_to is null or t.created_at < v_to)
      and (
        v_pattern is null
        or t.title ilike v_pattern
        or t.ticket_no ilike v_pattern
        or rq.full_name ilike v_pattern
      )
    order by t.created_at desc, t.id
    limit v_size offset (v_page - 1) * v_size
  ) page;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'page_size', v_size
  );
end;
$$;

-- One ticket with items, comments, attachments, history and what the caller may do next.
create or replace function public.pc_get_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t public.pc_tickets;
  is_owner boolean;
begin
  perform app_private.pc_assert_access();

  select * into t from public.pc_tickets where id = p_ticket_id;
  if not found
    or not app_private.pc_can_view_ticket(t.requester_id, t.scope_kind, t.branch_id, t.assignee_id)
  then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  is_owner := t.requester_id = auth.uid();

  return jsonb_build_object(
    'ticket', (
      select jsonb_build_object(
        'id', t.id,
        'ticket_no', t.ticket_no,
        'title', t.title,
        'description', t.description,
        'status', t.status,
        'priority', t.priority,
        'kind', t.kind,
        'category_id', t.category_id,
        'category_name', c.name,
        'subcategory', t.subcategory,
        'scope_kind', t.scope_kind,
        'branch_id', t.branch_id,
        'branch_name', b.name,
        'branch_code', b.code,
        'requester_id', t.requester_id,
        'requester_name', rq.full_name,
        'requester_role_code', t.requester_role_code,
        'assignee_id', t.assignee_id,
        'assignee_name', asg.full_name,
        'is_financial', t.is_financial,
        'estimated_amount', t.estimated_amount::text,
        'approved_amount', null,
        'justification', t.justification,
        'required_by', t.required_by,
        'suggested_payee', t.suggested_payee,
        'submitted_at', t.submitted_at,
        'created_at', t.created_at,
        'updated_at', t.updated_at,
        'version', t.version
      )
      from public.pc_categories c
      join public.profiles rq on rq.id = t.requester_id
      left join public.branches b on b.id = t.branch_id
      left join public.profiles asg on asg.id = t.assignee_id
      where c.id = t.category_id
    ),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', i.id,
          'line_no', i.line_no,
          'description', i.description,
          'quantity', i.quantity::text,
          'unit', i.unit,
          'estimated_unit_cost', i.estimated_unit_cost::text,
          'estimated_total', i.estimated_total::text
        )
        order by i.line_no
      )
      from public.pc_ticket_items i
      where i.ticket_id = t.id
    ), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'body', m.body,
          'author_id', m.author_id,
          'author_name', p.full_name,
          'created_at', m.created_at
        )
        order by m.seq
      )
      from public.pc_ticket_comments m
      join public.profiles p on p.id = m.author_id
      where m.ticket_id = t.id
    ), '[]'::jsonb),
    'attachments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'file_name', a.file_name,
          'mime_type', a.mime_type,
          'size_bytes', a.size_bytes,
          'label', a.label,
          'storage_path', a.storage_path,
          'uploaded_by', a.uploaded_by,
          'uploader_name', p.full_name,
          'created_at', a.created_at
        )
        order by a.created_at, a.id
      )
      from public.pc_ticket_attachments a
      join public.profiles p on p.id = a.uploaded_by
      where a.ticket_id = t.id and a.finalized_at is not null
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'action', e.action,
          'previous_status', e.previous_status,
          'next_status', e.next_status,
          'reason', e.reason,
          'version', e.version,
          'actor_id', e.actor_id,
          'actor_name', p.full_name,
          'created_at', e.created_at
        )
        order by e.seq
      )
      from public.pc_ticket_events e
      left join public.profiles p on p.id = e.actor_id
      where e.ticket_id = t.id
    ), '[]'::jsonb),
    'capabilities', jsonb_build_object(
      'can_edit', is_owner and t.status = 'draft' and app_private.has_permission('purchasing.ticket.create'),
      'can_submit', is_owner and t.status = 'draft' and app_private.has_permission('purchasing.ticket.create'),
      'can_cancel', is_owner and t.status = 'draft' and app_private.has_permission('purchasing.ticket.create'),
      'can_comment', t.status <> 'cancelled',
      'can_attach', is_owner and t.status in ('draft', 'on_hold')
    )
  );
end;
$$;

revoke all on function public.pc_get_form_context() from public, anon, service_role;
revoke all on function public.pc_save_ticket(uuid, integer, text, jsonb) from public, anon, service_role;
revoke all on function public.pc_submit_ticket(uuid, integer) from public, anon, service_role;
revoke all on function public.pc_cancel_ticket(uuid, integer, text) from public, anon, service_role;
revoke all on function public.pc_add_ticket_comment(uuid, text) from public, anon, service_role;
revoke all on function public.pc_create_ticket_attachment_upload(uuid, text, text, bigint, text) from public, anon, service_role;
revoke all on function public.pc_finalize_ticket_attachment(uuid) from public, anon, service_role;
revoke all on function public.pc_save_category(uuid, text, boolean) from public, anon, service_role;
revoke all on function public.pc_list_tickets(jsonb) from public, anon, service_role;
revoke all on function public.pc_get_ticket(uuid) from public, anon, service_role;

grant execute on function public.pc_get_form_context() to authenticated;
grant execute on function public.pc_save_ticket(uuid, integer, text, jsonb) to authenticated;
grant execute on function public.pc_submit_ticket(uuid, integer) to authenticated;
grant execute on function public.pc_cancel_ticket(uuid, integer, text) to authenticated;
grant execute on function public.pc_add_ticket_comment(uuid, text) to authenticated;
grant execute on function public.pc_create_ticket_attachment_upload(uuid, text, text, bigint, text) to authenticated;
grant execute on function public.pc_finalize_ticket_attachment(uuid) to authenticated;
grant execute on function public.pc_save_category(uuid, text, boolean) to authenticated;
grant execute on function public.pc_list_tickets(jsonb) to authenticated;
grant execute on function public.pc_get_ticket(uuid) to authenticated;

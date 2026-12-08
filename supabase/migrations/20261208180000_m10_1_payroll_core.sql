-- M10.1 Core Payroll: pay packages, statutory policies, periods/runs, compute lifecycle,
-- advances, queries, and audit events. Additive only. Local until owner approves cloud apply.
-- Does not touch stock, purchasing petty cash, OT, or sales-incentive engines.

-- ---------------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------------

insert into public.permissions (code, description)
values
  ('payroll.access', 'Open the Payroll module.'),
  ('payroll.employees.manage', 'Maintain employee pay packages and salary advances.'),
  ('payroll.compute', 'Lock payroll periods/runs and compute salary lines.'),
  ('payroll.hr_review', 'Mark a computed payroll run as HR OK.'),
  ('payroll.review', 'Mark a payroll run as reviewed.'),
  ('payroll.approve', 'Approve a reviewed payroll run (four-eyes).'),
  ('payroll.disburse', 'Mark an approved payroll run as disbursed.'),
  ('payroll.audit', 'Read payroll run activity and audit filters.'),
  ('payroll.policy.manage', 'Activate or draft statutory PF/ESI/PT policies.')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('admin', 'payroll.access'),
    ('admin', 'payroll.employees.manage'),
    ('admin', 'payroll.compute'),
    ('admin', 'payroll.hr_review'),
    ('admin', 'payroll.review'),
    ('admin', 'payroll.approve'),
    ('admin', 'payroll.disburse'),
    ('admin', 'payroll.audit'),
    ('admin', 'payroll.policy.manage'),
    ('accounts', 'payroll.access'),
    ('accounts', 'payroll.employees.manage'),
    ('accounts', 'payroll.compute'),
    ('accounts', 'payroll.review'),
    ('accounts', 'payroll.approve'),
    ('accounts', 'payroll.disburse'),
    ('accounts', 'payroll.audit'),
    ('office_manager', 'payroll.access'),
    ('office_manager', 'payroll.hr_review'),
    ('office_manager', 'payroll.audit')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.payroll_pay_components (
  code text primary key,
  label text not null,
  kind text not null check (kind in ('earning', 'deduction', 'employer')),
  calc_mode text not null check (calc_mode in ('fixed', 'manual', 'statutory')),
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  constraint payroll_pay_components_code_shape check (code ~ '^[a-z0-9_]{2,40}$'),
  constraint payroll_pay_components_label_shape check (
    char_length(btrim(label)) between 2 and 80 and label = btrim(label)
  )
);

insert into public.payroll_pay_components (code, label, kind, calc_mode, sort_order)
values
  ('basic', 'Basic', 'earning', 'fixed', 10),
  ('da', 'DA', 'earning', 'fixed', 20),
  ('hra', 'HRA', 'earning', 'fixed', 30),
  ('travel', 'Travel expense', 'earning', 'fixed', 40),
  ('food', 'Food allowance', 'earning', 'fixed', 50),
  ('sales_commission', 'Sales commission', 'earning', 'manual', 60),
  ('cleaning', 'Cleaning', 'earning', 'manual', 70),
  ('incentive', 'Incentive', 'earning', 'manual', 80),
  ('batta', 'Batta', 'earning', 'manual', 90),
  ('milk_unloading', 'Milk / AVT unloading', 'earning', 'manual', 100),
  ('lop', 'LOP', 'deduction', 'manual', 110),
  ('esi', 'ESI', 'deduction', 'statutory', 120),
  ('pf', 'PF contribution', 'deduction', 'statutory', 130),
  ('pt', 'Professional tax', 'deduction', 'statutory', 140),
  ('welfare', 'Welfare', 'deduction', 'statutory', 150),
  ('advance', 'Advance', 'deduction', 'manual', 160),
  ('esi_employer', 'ESI employer', 'employer', 'statutory', 170),
  ('pf_employer', 'PF employer', 'employer', 'statutory', 180)
on conflict (code) do nothing;

create table if not exists public.payroll_employee_pay (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  effective_from date not null,
  effective_to date,
  basic numeric(14, 2) not null default 0 check (basic >= 0),
  da numeric(14, 2) not null default 0 check (da >= 0),
  hra numeric(14, 2) not null default 0 check (hra >= 0),
  travel numeric(14, 2) not null default 0 check (travel >= 0),
  food numeric(14, 2) not null default 0 check (food >= 0),
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  constraint payroll_employee_pay_window check (
    effective_to is null or effective_to >= effective_from
  ),
  constraint payroll_employee_pay_notes_len check (
    notes is null or char_length(notes) <= 2000
  )
);

create index if not exists payroll_employee_pay_employee_idx
  on public.payroll_employee_pay (employee_id, effective_from desc);

create unique index if not exists payroll_employee_pay_open_window_idx
  on public.payroll_employee_pay (employee_id)
  where effective_to is null;

create table if not exists public.payroll_statutory_policies (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  label text not null,
  status text not null default 'draft'
    check (status in ('draft', 'active', 'retired')),
  effective_from date not null,
  effective_to date,
  pf_employee_rate numeric(8, 6) not null default 0.12,
  pf_employer_rate numeric(8, 6) not null default 0.12,
  pf_wage_ceiling numeric(14, 2) not null default 15000,
  esi_employee_rate numeric(8, 6) not null default 0.0075,
  esi_employer_rate numeric(8, 6) not null default 0.0325,
  esi_wage_ceiling numeric(14, 2) not null default 21000,
  pt_amount numeric(14, 2) not null default 0 check (pt_amount >= 0),
  welfare_amount numeric(14, 2) not null default 50 check (welfare_amount >= 0),
  rounding text not null default 'nearest'
    check (rounding in ('nearest', 'up', 'down')),
  source_note text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  activated_at timestamptz,
  activated_by uuid,
  constraint payroll_statutory_policies_code_shape check (code ~ '^[a-z0-9_]{2,40}$'),
  constraint payroll_statutory_policies_window check (
    effective_to is null or effective_to >= effective_from
  )
);

create index if not exists payroll_statutory_policies_active_idx
  on public.payroll_statutory_policies (status, effective_from desc);

insert into public.payroll_statutory_policies (
  code, label, status, effective_from,
  pf_employee_rate, pf_employer_rate, pf_wage_ceiling,
  esi_employee_rate, esi_employer_rate, esi_wage_ceiling,
  pt_amount, welfare_amount, source_note
)
select
  'sherlys_draft_2026',
  'Sherlys draft statutory (unverified)',
  'draft',
  date '2026-04-01',
  0.12, 0.12, 15000,
  0.0075, 0.0325, 21000,
  0, 50,
  'Seeded from salary workbook patterns and discussion. Not legally verified. Activate only after Accounts review.'
where not exists (
  select 1 from public.payroll_statutory_policies where code = 'sherlys_draft_2026'
);

create table if not exists public.payroll_periods (
  id uuid primary key default gen_random_uuid(),
  year_month text not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'open'
    check (status in ('open', 'locked')),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  locked_at timestamptz,
  locked_by uuid,
  constraint payroll_periods_year_month_key unique (year_month),
  constraint payroll_periods_year_month_shape check (year_month ~ '^\d{4}-\d{2}$'),
  constraint payroll_periods_window check (period_end >= period_start)
);

create table if not exists public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.payroll_periods (id) on delete restrict,
  branch_id uuid references public.branches (id) on delete restrict,
  status text not null default 'open'
    check (status in (
      'open', 'locked', 'computed', 'hr_ok', 'reviewed', 'approved', 'disbursed'
    )),
  run_hash text,
  disbursed_reference text,
  employee_count integer not null default 0 check (employee_count >= 0),
  gross_total numeric(14, 2) not null default 0,
  deduction_total numeric(14, 2) not null default 0,
  net_total numeric(14, 2) not null default 0,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  constraint payroll_runs_disbursed_ref_len check (
    disbursed_reference is null or char_length(btrim(disbursed_reference)) between 1 and 120
  )
);

create unique index if not exists payroll_runs_period_branch_key
  on public.payroll_runs (period_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));

create index if not exists payroll_runs_status_idx
  on public.payroll_runs (status, created_at desc);

create table if not exists public.payroll_run_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete restrict,
  employee_code text not null,
  full_name text not null,
  designation text not null,
  branch_id uuid,
  branch_name text,
  bank_last4 text,
  pf_applicable boolean not null default false,
  esi_applicable boolean not null default false,
  pt_applicable boolean not null default false,
  basic numeric(14, 2) not null default 0,
  da numeric(14, 2) not null default 0,
  hra numeric(14, 2) not null default 0,
  travel numeric(14, 2) not null default 0,
  food numeric(14, 2) not null default 0,
  sales_commission numeric(14, 2) not null default 0,
  cleaning numeric(14, 2) not null default 0,
  incentive numeric(14, 2) not null default 0,
  batta numeric(14, 2) not null default 0,
  milk_unloading numeric(14, 2) not null default 0,
  lop numeric(14, 2) not null default 0,
  advance_request numeric(14, 2) not null default 0,
  other_deduction numeric(14, 2) not null default 0,
  gross_amount numeric(14, 2) not null default 0,
  deduction_amount numeric(14, 2) not null default 0,
  net_amount numeric(14, 2) not null default 0,
  flags jsonb not null default '[]'::jsonb,
  notes text,
  constraint payroll_run_lines_employee_unique unique (run_id, employee_id),
  constraint payroll_run_lines_amounts_nonneg check (
    basic >= 0 and da >= 0 and hra >= 0 and travel >= 0 and food >= 0
    and sales_commission >= 0 and cleaning >= 0 and incentive >= 0
    and batta >= 0 and milk_unloading >= 0 and lop >= 0
    and advance_request >= 0 and other_deduction >= 0
  )
);

create index if not exists payroll_run_lines_run_idx
  on public.payroll_run_lines (run_id);

create table if not exists public.payroll_run_line_items (
  id uuid primary key default gen_random_uuid(),
  run_line_id uuid not null references public.payroll_run_lines (id) on delete cascade,
  component_code text not null references public.payroll_pay_components (code),
  amount numeric(14, 2) not null,
  calc_note text,
  constraint payroll_run_line_items_unique unique (run_line_id, component_code)
);

create table if not exists public.payroll_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs (id) on delete cascade,
  actor_id uuid,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default timezone('utc', now()),
  constraint payroll_run_events_action_shape check (
    char_length(btrim(action)) between 1 and 80
  )
);

create index if not exists payroll_run_events_run_idx
  on public.payroll_run_events (run_id, occurred_at desc);

create table if not exists public.payroll_advances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  granted_on date not null default (timezone('utc', now()))::date,
  amount numeric(14, 2) not null check (amount > 0),
  outstanding numeric(14, 2) not null check (outstanding >= 0),
  note text,
  status text not null default 'open'
    check (status in ('open', 'settled', 'cancelled')),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  settled_run_id uuid references public.payroll_runs (id) on delete set null,
  constraint payroll_advances_outstanding_le_amount check (outstanding <= amount),
  constraint payroll_advances_note_len check (note is null or char_length(note) <= 1000)
);

create index if not exists payroll_advances_employee_idx
  on public.payroll_advances (employee_id, status);

create table if not exists public.payroll_queries (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs (id) on delete cascade,
  run_line_id uuid references public.payroll_run_lines (id) on delete set null,
  status text not null default 'open'
    check (status in ('open', 'acknowledged', 'closed')),
  reason_code text not null,
  detail text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  constraint payroll_queries_reason_shape check (
    char_length(btrim(reason_code)) between 2 and 60
  )
);

create index if not exists payroll_queries_status_idx
  on public.payroll_queries (status, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. RLS — select for payroll.access; no direct client writes
-- ---------------------------------------------------------------------------

alter table public.payroll_pay_components enable row level security;
alter table public.payroll_pay_components force row level security;
alter table public.payroll_employee_pay enable row level security;
alter table public.payroll_employee_pay force row level security;
alter table public.payroll_statutory_policies enable row level security;
alter table public.payroll_statutory_policies force row level security;
alter table public.payroll_periods enable row level security;
alter table public.payroll_periods force row level security;
alter table public.payroll_runs enable row level security;
alter table public.payroll_runs force row level security;
alter table public.payroll_run_lines enable row level security;
alter table public.payroll_run_lines force row level security;
alter table public.payroll_run_line_items enable row level security;
alter table public.payroll_run_line_items force row level security;
alter table public.payroll_run_events enable row level security;
alter table public.payroll_run_events force row level security;
alter table public.payroll_advances enable row level security;
alter table public.payroll_advances force row level security;
alter table public.payroll_queries enable row level security;
alter table public.payroll_queries force row level security;

revoke all on table public.payroll_pay_components from public, anon, authenticated;
revoke all on table public.payroll_employee_pay from public, anon, authenticated;
revoke all on table public.payroll_statutory_policies from public, anon, authenticated;
revoke all on table public.payroll_periods from public, anon, authenticated;
revoke all on table public.payroll_runs from public, anon, authenticated;
revoke all on table public.payroll_run_lines from public, anon, authenticated;
revoke all on table public.payroll_run_line_items from public, anon, authenticated;
revoke all on table public.payroll_run_events from public, anon, authenticated;
revoke all on table public.payroll_advances from public, anon, authenticated;
revoke all on table public.payroll_queries from public, anon, authenticated;

grant select on table public.payroll_pay_components to authenticated;
grant select on table public.payroll_employee_pay to authenticated;
grant select on table public.payroll_statutory_policies to authenticated;
grant select on table public.payroll_periods to authenticated;
grant select on table public.payroll_runs to authenticated;
grant select on table public.payroll_run_lines to authenticated;
grant select on table public.payroll_run_line_items to authenticated;
grant select on table public.payroll_run_events to authenticated;
grant select on table public.payroll_advances to authenticated;
grant select on table public.payroll_queries to authenticated;

create policy payroll_pay_components_select
  on public.payroll_pay_components for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_employee_pay_select
  on public.payroll_employee_pay for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_statutory_policies_select
  on public.payroll_statutory_policies for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_periods_select
  on public.payroll_periods for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_runs_select
  on public.payroll_runs for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_run_lines_select
  on public.payroll_run_lines for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_run_line_items_select
  on public.payroll_run_line_items for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_run_events_select
  on public.payroll_run_events for select to authenticated
  using (
    (select app_private.has_permission('payroll.access'))
    or (select app_private.has_permission('payroll.audit'))
  );

create policy payroll_advances_select
  on public.payroll_advances for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

create policy payroll_queries_select
  on public.payroll_queries for select to authenticated
  using ((select app_private.has_permission('payroll.access')));

-- ---------------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.payroll_require(permission_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission(permission_code) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.payroll_round_amount(
  value numeric,
  mode text
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case mode
    when 'up' then ceil(value)
    when 'down' then floor(value)
    else round(value, 0)
  end;
$$;

create or replace function app_private.payroll_append_event(
  p_run_id uuid,
  p_action text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.payroll_run_events (run_id, actor_id, action, metadata)
  values (p_run_id, auth.uid(), p_action, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

create or replace function app_private.payroll_active_policy(as_of date)
returns public.payroll_statutory_policies
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  row public.payroll_statutory_policies;
begin
  select *
  into row
  from public.payroll_statutory_policies p
  where p.status = 'active'
    and p.effective_from <= as_of
    and (p.effective_to is null or p.effective_to >= as_of)
  order by p.effective_from desc
  limit 1;

  if row.id is null then
    -- Fall back to newest draft so compute can still run before activation.
    select *
    into row
    from public.payroll_statutory_policies p
    where p.effective_from <= as_of
      and (p.effective_to is null or p.effective_to >= as_of)
    order by
      case when p.status = 'draft' then 0 else 1 end,
      p.effective_from desc
    limit 1;
  end if;

  if row.id is null then
    raise exception 'no statutory payroll policy for %', as_of using errcode = 'P0001';
  end if;

  return row;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Pay package + advance RPCs
-- ---------------------------------------------------------------------------

create or replace function public.payroll_upsert_employee_pay(
  p_employee_id uuid,
  p_effective_from date,
  p_basic numeric,
  p_da numeric,
  p_hra numeric,
  p_travel numeric,
  p_food numeric,
  p_notes text default null
)
returns public.payroll_employee_pay
language plpgsql
security definer
set search_path = ''
as $$
declare
  created public.payroll_employee_pay;
begin
  perform app_private.payroll_require('payroll.employees.manage');

  if not exists (
    select 1 from public.employees e where e.id = p_employee_id and e.status = 'active'
  ) then
    raise exception 'employee not found or inactive' using errcode = 'P0001';
  end if;

  if p_basic is null or p_basic < 0 or p_da < 0 or p_hra < 0 or p_travel < 0 or p_food < 0 then
    raise exception 'pay amounts must be zero or positive' using errcode = '22023';
  end if;

  update public.payroll_employee_pay
  set
    effective_to = p_effective_from - 1,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where employee_id = p_employee_id
    and effective_to is null
    and effective_from < p_effective_from;

  insert into public.payroll_employee_pay (
    employee_id, effective_from, basic, da, hra, travel, food, notes, created_by, updated_by
  )
  values (
    p_employee_id, p_effective_from,
    round(p_basic, 2), round(coalesce(p_da, 0), 2), round(coalesce(p_hra, 0), 2),
    round(coalesce(p_travel, 0), 2), round(coalesce(p_food, 0), 2),
    nullif(btrim(p_notes), ''), auth.uid(), auth.uid()
  )
  returning * into created;

  -- Keep HR statutory basic reference aligned for directory cards.
  insert into public.employee_statutory (employee_id, basic_salary_ref, updated_by)
  values (p_employee_id, created.basic, auth.uid())
  on conflict (employee_id) do update
  set basic_salary_ref = excluded.basic_salary_ref,
      updated_at = timezone('utc', now()),
      updated_by = auth.uid();

  return created;
end;
$$;

revoke all on function public.payroll_upsert_employee_pay(uuid, date, numeric, numeric, numeric, numeric, numeric, text)
  from public, anon;
grant execute on function public.payroll_upsert_employee_pay(uuid, date, numeric, numeric, numeric, numeric, numeric, text)
  to authenticated;

create or replace function public.payroll_create_advance(
  p_employee_id uuid,
  p_amount numeric,
  p_granted_on date default (timezone('utc', now()))::date,
  p_note text default null
)
returns public.payroll_advances
language plpgsql
security definer
set search_path = ''
as $$
declare
  created public.payroll_advances;
begin
  perform app_private.payroll_require('payroll.employees.manage');

  if p_amount is null or p_amount <= 0 then
    raise exception 'advance amount must be positive' using errcode = '22023';
  end if;

  insert into public.payroll_advances (
    employee_id, granted_on, amount, outstanding, note, created_by
  )
  values (
    p_employee_id, coalesce(p_granted_on, (timezone('utc', now()))::date),
    round(p_amount, 2), round(p_amount, 2), nullif(btrim(p_note), ''), auth.uid()
  )
  returning * into created;

  return created;
end;
$$;

revoke all on function public.payroll_create_advance(uuid, numeric, date, text) from public, anon;
grant execute on function public.payroll_create_advance(uuid, numeric, date, text) to authenticated;

create or replace function public.payroll_activate_policy(p_policy_id uuid)
returns public.payroll_statutory_policies
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.payroll_statutory_policies;
begin
  perform app_private.payroll_require('payroll.policy.manage');

  update public.payroll_statutory_policies
  set status = 'retired'
  where status = 'active';

  update public.payroll_statutory_policies
  set
    status = 'active',
    activated_at = timezone('utc', now()),
    activated_by = auth.uid()
  where id = p_policy_id
  returning * into row;

  if row.id is null then
    raise exception 'policy not found' using errcode = 'P0001';
  end if;

  return row;
end;
$$;

revoke all on function public.payroll_activate_policy(uuid) from public, anon;
grant execute on function public.payroll_activate_policy(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Period / run lifecycle RPCs
-- ---------------------------------------------------------------------------

create or replace function public.payroll_ensure_period(p_year_month text)
returns public.payroll_periods
language plpgsql
security definer
set search_path = ''
as $$
declare
  ym text := btrim(p_year_month);
  start_d date;
  end_d date;
  row public.payroll_periods;
begin
  perform app_private.payroll_require('payroll.compute');

  if ym !~ '^\d{4}-\d{2}$' then
    raise exception 'year_month must be YYYY-MM' using errcode = '22023';
  end if;

  start_d := (ym || '-01')::date;
  end_d := (start_d + interval '1 month - 1 day')::date;

  insert into public.payroll_periods (year_month, period_start, period_end, created_by)
  values (ym, start_d, end_d, auth.uid())
  on conflict (year_month) do update
  set year_month = excluded.year_month
  returning * into row;

  select * into row from public.payroll_periods where year_month = ym;
  return row;
end;
$$;

revoke all on function public.payroll_ensure_period(text) from public, anon;
grant execute on function public.payroll_ensure_period(text) to authenticated;

create or replace function public.payroll_open_run(
  p_period_id uuid,
  p_branch_id uuid default null
)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  period public.payroll_periods;
  created public.payroll_runs;
  emp record;
  pay public.payroll_employee_pay;
  stat public.employee_statutory;
  bank_last4 text;
  line_id uuid;
begin
  perform app_private.payroll_require('payroll.compute');

  select * into period from public.payroll_periods where id = p_period_id;
  if period.id is null then
    raise exception 'period not found' using errcode = 'P0001';
  end if;
  if period.status <> 'open' then
    raise exception 'period is locked' using errcode = 'P0001';
  end if;

  insert into public.payroll_runs (period_id, branch_id, status, created_by, updated_by)
  values (p_period_id, p_branch_id, 'open', auth.uid(), auth.uid())
  returning * into created;

  for emp in
    select e.*, b.name as branch_name
    from public.employees e
    left join public.branches b on b.id = e.branch_id
    where e.status = 'active'
      and (p_branch_id is null or e.branch_id = p_branch_id)
    order by e.full_name
  loop
    select * into pay
    from public.payroll_employee_pay p
    where p.employee_id = emp.id
      and p.effective_from <= period.period_end
      and (p.effective_to is null or p.effective_to >= period.period_end)
    order by p.effective_from desc
    limit 1;

    select * into stat from public.employee_statutory s where s.employee_id = emp.id;
    bank_last4 := case
      when stat.bank_account_number is null or length(btrim(stat.bank_account_number)) < 4 then null
      else right(btrim(stat.bank_account_number), 4)
    end;

    insert into public.payroll_run_lines (
      run_id, employee_id, employee_code, full_name, designation,
      branch_id, branch_name, bank_last4,
      pf_applicable, esi_applicable, pt_applicable,
      basic, da, hra, travel, food
    )
    values (
      created.id, emp.id, emp.employee_code, emp.full_name, emp.designation,
      emp.branch_id, emp.branch_name, bank_last4,
      coalesce(stat.pf_applicable, false),
      coalesce(stat.esi_applicable, false),
      coalesce(stat.pt_applicable, false),
      coalesce(pay.basic, coalesce(stat.basic_salary_ref, 0)),
      coalesce(pay.da, 0),
      coalesce(pay.hra, 0),
      coalesce(pay.travel, 0),
      coalesce(pay.food, 0)
    )
    returning id into line_id;
  end loop;

  update public.payroll_runs
  set employee_count = (
    select count(*)::integer from public.payroll_run_lines where run_id = created.id
  )
  where id = created.id
  returning * into created;

  perform app_private.payroll_append_event(
    created.id,
    'open_payroll_run',
    jsonb_build_object('employee_count', created.employee_count)
  );

  return created;
end;
$$;

revoke all on function public.payroll_open_run(uuid, uuid) from public, anon;
grant execute on function public.payroll_open_run(uuid, uuid) to authenticated;

create or replace function public.payroll_update_run_line(
  p_line_id uuid,
  p_sales_commission numeric default null,
  p_cleaning numeric default null,
  p_incentive numeric default null,
  p_batta numeric default null,
  p_milk_unloading numeric default null,
  p_lop numeric default null,
  p_advance_request numeric default null,
  p_other_deduction numeric default null,
  p_notes text default null
)
returns public.payroll_run_lines
language plpgsql
security definer
set search_path = ''
as $$
declare
  line public.payroll_run_lines;
  run public.payroll_runs;
begin
  perform app_private.payroll_require('payroll.employees.manage');

  select * into line from public.payroll_run_lines where id = p_line_id;
  if line.id is null then
    raise exception 'run line not found' using errcode = 'P0001';
  end if;

  select * into run from public.payroll_runs where id = line.run_id;
  if run.status <> 'open' then
    raise exception 'manual amounts can only change while the run is open' using errcode = 'P0001';
  end if;

  update public.payroll_run_lines
  set
    sales_commission = coalesce(p_sales_commission, sales_commission),
    cleaning = coalesce(p_cleaning, cleaning),
    incentive = coalesce(p_incentive, incentive),
    batta = coalesce(p_batta, batta),
    milk_unloading = coalesce(p_milk_unloading, milk_unloading),
    lop = coalesce(p_lop, lop),
    advance_request = coalesce(p_advance_request, advance_request),
    other_deduction = coalesce(p_other_deduction, other_deduction),
    notes = coalesce(nullif(btrim(p_notes), ''), notes)
  where id = p_line_id
  returning * into line;

  return line;
end;
$$;

revoke all on function public.payroll_update_run_line(
  uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text
) from public, anon;
grant execute on function public.payroll_update_run_line(
  uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text
) to authenticated;

create or replace function public.payroll_lock_run(p_run_id uuid)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
begin
  perform app_private.payroll_require('payroll.compute');

  select * into run from public.payroll_runs where id = p_run_id for update;
  if run.id is null then
    raise exception 'run not found' using errcode = 'P0001';
  end if;
  if run.status <> 'open' then
    raise exception 'only open runs can be locked' using errcode = 'P0001';
  end if;

  update public.payroll_runs
  set status = 'locked', updated_at = timezone('utc', now()), updated_by = auth.uid(),
      version = version + 1
  where id = p_run_id
  returning * into run;

  update public.payroll_periods
  set status = 'locked', locked_at = timezone('utc', now()), locked_by = auth.uid()
  where id = run.period_id and status = 'open';

  perform app_private.payroll_append_event(p_run_id, 'lock_payroll_run', '{}'::jsonb);
  return run;
end;
$$;

revoke all on function public.payroll_lock_run(uuid) from public, anon;
grant execute on function public.payroll_lock_run(uuid) to authenticated;

create or replace function public.payroll_compute_run(p_run_id uuid)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  period public.payroll_periods;
  policy public.payroll_statutory_policies;
  line public.payroll_run_lines;
  earnings numeric;
  gross numeric;
  pf_base numeric;
  esi_base numeric;
  pf_amt numeric;
  esi_amt numeric;
  esi_er numeric;
  pf_er numeric;
  pt_amt numeric;
  welfare_amt numeric;
  advance_amt numeric;
  outstanding numeric;
  deductions numeric;
  net numeric;
  flags jsonb;
  hash_src text := '';
  query_reason text;
begin
  perform app_private.payroll_require('payroll.compute');

  select * into run from public.payroll_runs where id = p_run_id for update;
  if run.id is null then
    raise exception 'run not found' using errcode = 'P0001';
  end if;
  if run.status not in ('locked', 'computed') then
    raise exception 'run must be locked (or recomputed from computed)' using errcode = 'P0001';
  end if;

  select * into period from public.payroll_periods where id = run.period_id;
  policy := app_private.payroll_active_policy(period.period_end);

  delete from public.payroll_run_line_items i
  using public.payroll_run_lines l
  where i.run_line_id = l.id and l.run_id = p_run_id;

  delete from public.payroll_queries where run_id = p_run_id and status = 'open';

  for line in
    select * from public.payroll_run_lines where run_id = p_run_id order by full_name
  loop
    earnings := line.basic + line.da + line.hra + line.travel + line.food
      + line.sales_commission + line.cleaning + line.incentive
      + line.batta + line.milk_unloading;
    gross := greatest(earnings - line.lop, 0);

    pf_base := least(gross, policy.pf_wage_ceiling);
    if not line.pf_applicable then
      pf_base := 0;
      pf_amt := 0;
      pf_er := 0;
    else
      pf_amt := app_private.payroll_round_amount(pf_base * policy.pf_employee_rate, policy.rounding);
      pf_er := app_private.payroll_round_amount(pf_base * policy.pf_employer_rate, policy.rounding);
    end if;

    esi_base := gross;
    if not line.esi_applicable or gross > policy.esi_wage_ceiling then
      esi_base := 0;
      esi_amt := 0;
      esi_er := 0;
    else
      esi_amt := app_private.payroll_round_amount(esi_base * policy.esi_employee_rate, policy.rounding);
      esi_er := app_private.payroll_round_amount(esi_base * policy.esi_employer_rate, policy.rounding);
    end if;

    pt_amt := case when line.pt_applicable then policy.pt_amount else 0 end;
    welfare_amt := policy.welfare_amount;

    select coalesce(sum(a.outstanding), 0) into outstanding
    from public.payroll_advances a
    where a.employee_id = line.employee_id and a.status = 'open';

    advance_amt := least(coalesce(line.advance_request, 0), outstanding);
    if line.advance_request > 0 and outstanding = 0 then
      advance_amt := 0;
    end if;

    deductions := pf_amt + esi_amt + pt_amt + welfare_amt + advance_amt + line.other_deduction;
    net := gross - deductions;

    flags := '[]'::jsonb;
    if line.bank_last4 is null then
      flags := flags || jsonb_build_array('missing_bank');
    end if;
    if line.lop > 0 and coalesce(line.notes, '') = '' then
      flags := flags || jsonb_build_array('lop_without_note');
    end if;
    if line.pf_applicable and pf_amt = 0 and gross > 0 then
      flags := flags || jsonb_build_array('pf_zero_with_flag');
    end if;

    update public.payroll_run_lines
    set
      gross_amount = round(gross, 2),
      deduction_amount = round(deductions, 2),
      net_amount = round(net, 2),
      flags = flags
    where id = line.id;

    insert into public.payroll_run_line_items (run_line_id, component_code, amount, calc_note)
    values
      (line.id, 'basic', line.basic, 'package'),
      (line.id, 'da', line.da, 'package'),
      (line.id, 'hra', line.hra, 'package'),
      (line.id, 'travel', line.travel, 'package'),
      (line.id, 'food', line.food, 'package'),
      (line.id, 'sales_commission', line.sales_commission, 'manual'),
      (line.id, 'cleaning', line.cleaning, 'manual'),
      (line.id, 'incentive', line.incentive, 'manual'),
      (line.id, 'batta', line.batta, 'manual'),
      (line.id, 'milk_unloading', line.milk_unloading, 'manual'),
      (line.id, 'lop', line.lop, 'manual'),
      (line.id, 'pf', pf_amt, format('base %s x %s', pf_base, policy.pf_employee_rate)),
      (line.id, 'esi', esi_amt, format('base %s x %s', esi_base, policy.esi_employee_rate)),
      (line.id, 'pt', pt_amt, 'policy'),
      (line.id, 'welfare', welfare_amt, 'policy'),
      (line.id, 'advance', advance_amt, format('outstanding %s', outstanding)),
      (line.id, 'pf_employer', pf_er, 'employer'),
      (line.id, 'esi_employer', esi_er, 'employer');

    hash_src := hash_src || line.employee_id::text || ':' || round(net, 2)::text || ';';

    for query_reason in
      select jsonb_array_elements_text(flags)
    loop
      insert into public.payroll_queries (run_id, run_line_id, reason_code, detail, created_by)
      values (
        p_run_id, line.id, query_reason,
        format('%s — %s', line.full_name, query_reason),
        auth.uid()
      );
    end loop;
  end loop;

  update public.payroll_runs
  set
    status = 'computed',
    run_hash = encode(sha256(convert_to(hash_src, 'UTF8')), 'hex'),
    employee_count = (select count(*)::integer from public.payroll_run_lines where run_id = p_run_id),
    gross_total = (select coalesce(sum(gross_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    deduction_total = (select coalesce(sum(deduction_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    net_total = (select coalesce(sum(net_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid(),
    version = version + 1
  where id = p_run_id
  returning * into run;

  perform app_private.payroll_append_event(
    p_run_id,
    'compute_payroll_run',
    jsonb_build_object('run_hash', run.run_hash, 'net_total', run.net_total)
  );

  return run;
end;
$$;

revoke all on function public.payroll_compute_run(uuid) from public, anon;
grant execute on function public.payroll_compute_run(uuid) to authenticated;

create or replace function public.payroll_transition_run(
  p_run_id uuid,
  p_action text,
  p_disbursed_reference text default null
)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  last_actor uuid;
  next_status text;
  required_perm text;
  from_status text;
begin
  select * into run from public.payroll_runs where id = p_run_id for update;
  if run.id is null then
    raise exception 'run not found' using errcode = 'P0001';
  end if;

  case p_action
    when 'hr_ok' then
      required_perm := 'payroll.hr_review';
      from_status := 'computed';
      next_status := 'hr_ok';
    when 'review' then
      required_perm := 'payroll.review';
      from_status := 'hr_ok';
      next_status := 'reviewed';
    when 'approve' then
      required_perm := 'payroll.approve';
      from_status := 'reviewed';
      next_status := 'approved';
    when 'disburse' then
      required_perm := 'payroll.disburse';
      from_status := 'approved';
      next_status := 'disbursed';
    else
      raise exception 'unknown action' using errcode = '22023';
  end case;

  perform app_private.payroll_require(required_perm);

  if run.status <> from_status then
    raise exception 'run status must be % before %', from_status, p_action
      using errcode = 'P0001';
  end if;

  if p_action = 'approve' then
    select e.actor_id into last_actor
    from public.payroll_run_events e
    where e.run_id = p_run_id
      and e.action in ('hr_ok_payroll_run', 'mark_reviewed_payroll_run')
    order by e.occurred_at desc
    limit 1;

    if last_actor is not null and last_actor = auth.uid() then
      raise exception 'four-eyes: approver cannot be the last HR OK / review actor'
        using errcode = '42501';
    end if;
  end if;

  if p_action = 'disburse' then
    if p_disbursed_reference is null or btrim(p_disbursed_reference) = '' then
      raise exception 'disbursed reference is required' using errcode = '22023';
    end if;

    -- Settle advances used on this run (amount taken from computed advance items).
    update public.payroll_advances a
    set
      outstanding = greatest(a.outstanding - i.amount, 0),
      status = case when a.outstanding - i.amount <= 0 then 'settled' else 'open' end,
      settled_run_id = case when a.outstanding - i.amount <= 0 then p_run_id else a.settled_run_id end
    from public.payroll_run_lines l
    join public.payroll_run_line_items i
      on i.run_line_id = l.id and i.component_code = 'advance' and i.amount > 0
    where l.run_id = p_run_id
      and a.employee_id = l.employee_id
      and a.status = 'open'
      and a.id = (
        select a2.id
        from public.payroll_advances a2
        where a2.employee_id = l.employee_id and a2.status = 'open'
        order by a2.granted_on, a2.created_at
        limit 1
      );
  end if;

  update public.payroll_runs
  set
    status = next_status,
    disbursed_reference = case
      when p_action = 'disburse' then btrim(p_disbursed_reference)
      else disbursed_reference
    end,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid(),
    version = version + 1
  where id = p_run_id
  returning * into run;

  perform app_private.payroll_append_event(
    p_run_id,
    case p_action
      when 'hr_ok' then 'hr_ok_payroll_run'
      when 'review' then 'mark_reviewed_payroll_run'
      when 'approve' then 'approve_payroll_run'
      when 'disburse' then 'mark_disbursed_payroll_run'
    end,
    jsonb_build_object(
      'status', next_status,
      'disbursed_reference', run.disbursed_reference
    )
  );

  perform app_private.write_audit(
    auth.uid(),
    p_action,
    'PAYROLL_RUN',
    p_run_id,
    jsonb_build_object('status', next_status)
  );

  return run;
end;
$$;

revoke all on function public.payroll_transition_run(uuid, text, text) from public, anon;
grant execute on function public.payroll_transition_run(uuid, text, text) to authenticated;

create or replace function public.payroll_set_query_status(
  p_query_id uuid,
  p_status text
)
returns public.payroll_queries
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.payroll_queries;
begin
  perform app_private.payroll_require('payroll.review');

  if p_status not in ('open', 'acknowledged', 'closed') then
    raise exception 'invalid query status' using errcode = '22023';
  end if;

  update public.payroll_queries
  set status = p_status, updated_at = timezone('utc', now()), updated_by = auth.uid()
  where id = p_query_id
  returning * into row;

  if row.id is null then
    raise exception 'query not found' using errcode = 'P0001';
  end if;

  return row;
end;
$$;

revoke all on function public.payroll_set_query_status(uuid, text) from public, anon;
grant execute on function public.payroll_set_query_status(uuid, text) to authenticated;

create or replace function public.payroll_home_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform app_private.payroll_require('payroll.access');

  select jsonb_build_object(
    'employee_count', (
      select count(*)::integer from public.employees where status = 'active'
    ),
    'open_queries', (
      select count(*)::integer from public.payroll_queries where status = 'open'
    ),
    'runs', coalesce((
      select jsonb_agg(row_to_json(r) order by r.created_at desc)
      from (
        select
          runs.id,
          runs.status,
          runs.net_total,
          runs.employee_count,
          runs.created_at,
          periods.year_month,
          branches.name as branch_name
        from public.payroll_runs runs
        join public.payroll_periods periods on periods.id = runs.period_id
        left join public.branches on branches.id = runs.branch_id
        order by runs.created_at desc
        limit 12
      ) r
    ), '[]'::jsonb),
    'month_payout', (
      select coalesce(sum(runs.net_total), 0)
      from public.payroll_runs runs
      join public.payroll_periods periods on periods.id = runs.period_id
      where periods.year_month = to_char(timezone('utc', now()), 'YYYY-MM')
        and runs.status in ('approved', 'disbursed', 'reviewed', 'hr_ok', 'computed')
    )
  )
  into result;

  return result;
end;
$$;

revoke all on function public.payroll_home_summary() from public, anon;
grant execute on function public.payroll_home_summary() to authenticated;

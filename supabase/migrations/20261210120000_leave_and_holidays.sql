-- ALM leave balances, apply-leave applications, and year-based holidays.
-- Approval chain is intentionally deferred: applications stay pending; balances
-- display as entitled/entitled (12/12) until approve RPCs exist.
-- Additive. Do NOT apply to the owner cloud project without explicit approval.

-- ---------------------------------------------------------------------------
-- Permissions + roles
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description)
values
  ('leave.read', 'Read leave balances, applications, and holiday calendar.'),
  ('leave.apply', 'Submit own leave applications.'),
  ('leave.manage', 'Manage holiday calendar and ensure leave balance rows.'),
  ('leave.approve', 'See leave approvals (approval actions arrive in a later milestone).')
on conflict (code) do nothing;

-- Staff login role: apply + read only (no holiday manage, no approvals nav)
insert into public.roles (code, name, description)
values (
  'employee',
  'Employee',
  'Linked HR staff login. Can apply for leave and read own balance and holidays.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'admin'
  and permissions.code in ('leave.read', 'leave.apply', 'leave.manage', 'leave.approve')
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'employee'
  and permissions.code in ('leave.read', 'leave.apply')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Casual leave balances (one row per employee / year / type)
-- ---------------------------------------------------------------------------
create table if not exists public.leave_balances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  year integer not null,
  leave_type text not null default 'casual',
  entitled integer not null default 12,
  used integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint leave_balances_type_check check (leave_type = 'casual'),
  constraint leave_balances_year_check check (year between 2000 and 2100),
  constraint leave_balances_entitled_check check (entitled >= 0),
  constraint leave_balances_used_check check (used >= 0),
  constraint leave_balances_unique unique (employee_id, year, leave_type)
);

comment on table public.leave_balances is
  'Per-employee casual leave entitlement. UI shows entitled/entitled until approvals mutate used.';

create index if not exists leave_balances_employee_year_idx
  on public.leave_balances (employee_id, year);

-- ---------------------------------------------------------------------------
-- Leave applications (apply only; status stays pending in this phase)
-- ---------------------------------------------------------------------------
create table if not exists public.leave_applications (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  leave_type text not null default 'casual',
  from_date date not null,
  to_date date not null,
  days numeric(6, 2) not null,
  reason text not null default '',
  status text not null default 'pending',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint leave_applications_type_check check (leave_type = 'casual'),
  constraint leave_applications_dates_check check (to_date >= from_date),
  constraint leave_applications_days_check check (days > 0),
  constraint leave_applications_status_check check (
    status in ('pending', 'approved', 'rejected', 'cancelled')
  )
);

comment on table public.leave_applications is
  'Staff leave requests. Approve/reject RPCs are not shipped yet; rows remain pending.';

create index if not exists leave_applications_employee_idx
  on public.leave_applications (employee_id, created_at desc);

create index if not exists leave_applications_status_idx
  on public.leave_applications (status, from_date);

-- ---------------------------------------------------------------------------
-- Holidays (year-scoped calendar)
-- ---------------------------------------------------------------------------
create table if not exists public.holidays (
  id uuid primary key default gen_random_uuid(),
  year integer not null,
  starts_on date not null,
  ends_on date not null,
  name text not null,
  office_working boolean not null default false,
  notes text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint holidays_year_check check (year between 2000 and 2100),
  constraint holidays_dates_check check (ends_on >= starts_on),
  constraint holidays_name_shape check (char_length(btrim(name)) between 1 and 120)
);

comment on table public.holidays is
  'Company holidays managed by year. office_working marks red-alert style days where office still works.';

create index if not exists holidays_year_starts_idx
  on public.holidays (year, starts_on);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.leave_balances enable row level security;
alter table public.leave_applications enable row level security;
alter table public.holidays enable row level security;

create policy leave_balances_select
  on public.leave_balances
  for select
  to authenticated
  using (
    app_private.has_permission('leave.read')
    and (
      app_private.has_permission('leave.manage')
      or employee_id in (
        select e.id from public.employees e where e.auth_user_id = auth.uid()
      )
    )
  );

create policy leave_applications_select
  on public.leave_applications
  for select
  to authenticated
  using (
    app_private.has_permission('leave.read')
    and (
      app_private.has_permission('leave.approve')
      or app_private.has_permission('leave.manage')
      or employee_id in (
        select e.id from public.employees e where e.auth_user_id = auth.uid()
      )
    )
  );

create policy holidays_select
  on public.holidays
  for select
  to authenticated
  using (app_private.has_permission('leave.read'));

revoke all on public.leave_balances, public.leave_applications, public.holidays from anon;
grant select on public.leave_balances, public.leave_applications, public.holidays to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers / RPCs
-- ---------------------------------------------------------------------------

-- Resolve the signed-in user's linked HR employee id (null when not linked).
create or replace function public.leave_get_my_employee_id()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  emp_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  select e.id into emp_id
  from public.employees e
  where e.auth_user_id = auth.uid()
  limit 1;
  return emp_id;
end;
$$;

comment on function public.leave_get_my_employee_id() is
  'Returns the HR employee id linked to auth.uid(), or null when the login is not linked.';

revoke all on function public.leave_get_my_employee_id() from public, anon;
grant execute on function public.leave_get_my_employee_id() to authenticated;

-- Ensure every active employee has a casual balance row for the year.
create or replace function public.leave_ensure_year_balances(p_year integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_year integer := coalesce(
    p_year,
    extract(year from (timezone('Asia/Kolkata', now())))::integer
  );
  inserted_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not (
    app_private.has_permission('leave.manage')
    or app_private.has_permission('leave.apply')
  ) then
    raise exception 'Not allowed to ensure leave balances' using errcode = '42501';
  end if;

  insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
  select e.id, target_year, 'casual', 12, 0
  from public.employees e
  where e.status = 'active'
  on conflict (employee_id, year, leave_type) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

comment on function public.leave_ensure_year_balances(integer) is
  'Inserts missing casual leave rows (entitled 12) for active employees for the IST year.';

revoke all on function public.leave_ensure_year_balances(integer) from public, anon;
grant execute on function public.leave_ensure_year_balances(integer) to authenticated;

-- One balance row (own or any when leave.manage).
create or replace function public.leave_get_balance(
  p_employee_id uuid default null,
  p_year integer default null,
  p_leave_type text default 'casual'
)
returns public.leave_balances
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_year integer := coalesce(
    p_year,
    extract(year from (timezone('Asia/Kolkata', now())))::integer
  );
  target_employee uuid;
  my_id uuid;
  row_out public.leave_balances;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('leave.read') then
    raise exception 'Not allowed to read leave balances' using errcode = '42501';
  end if;

  select public.leave_get_my_employee_id() into my_id;
  target_employee := p_employee_id;

  if target_employee is null then
    target_employee := my_id;
  end if;
  if target_employee is null then
    return null;
  end if;

  if target_employee is distinct from my_id
    and not app_private.has_permission('leave.manage')
    and not app_private.has_permission('employees.read')
  then
    raise exception 'Not allowed to read another employee leave balance' using errcode = '42501';
  end if;

  -- Ensure the year row exists before reading (idempotent)
  insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
  values (target_employee, target_year, coalesce(nullif(btrim(p_leave_type), ''), 'casual'), 12, 0)
  on conflict (employee_id, year, leave_type) do nothing;

  select * into row_out
  from public.leave_balances b
  where b.employee_id = target_employee
    and b.year = target_year
    and b.leave_type = coalesce(nullif(btrim(p_leave_type), ''), 'casual');

  return row_out;
end;
$$;

comment on function public.leave_get_balance(uuid, integer, text) is
  'Returns casual leave balance for an employee/year; creates the 12-day row when missing.';

revoke all on function public.leave_get_balance(uuid, integer, text) from public, anon;
grant execute on function public.leave_get_balance(uuid, integer, text) to authenticated;

-- Submit own leave application (no balance mutation until approvals exist).
create or replace function public.leave_apply(
  p_from_date date,
  p_to_date date,
  p_reason text,
  p_leave_type text default 'casual'
)
returns public.leave_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  emp_id uuid;
  day_count numeric(6, 2);
  row_out public.leave_applications;
  clean_type text := coalesce(nullif(btrim(p_leave_type), ''), 'casual');
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('leave.apply') then
    raise exception 'Not allowed to apply for leave' using errcode = '42501';
  end if;
  if clean_type <> 'casual' then
    raise exception 'Only casual leave is supported' using errcode = '22023';
  end if;
  if p_from_date is null or p_to_date is null then
    raise exception 'From and to dates are required' using errcode = '22023';
  end if;
  if p_to_date < p_from_date then
    raise exception 'To date must be on or after from date' using errcode = '22023';
  end if;

  select public.leave_get_my_employee_id() into emp_id;
  if emp_id is null then
    raise exception 'This login is not linked to an HR employee. Ask Admin to link it under Users & Role.'
      using errcode = 'P0001';
  end if;

  day_count := (p_to_date - p_from_date) + 1;

  insert into public.leave_applications (
    employee_id,
    leave_type,
    from_date,
    to_date,
    days,
    reason,
    status,
    created_by
  )
  values (
    emp_id,
    clean_type,
    p_from_date,
    p_to_date,
    day_count,
    coalesce(btrim(p_reason), ''),
    'pending',
    auth.uid()
  )
  returning * into row_out;

  return row_out;
end;
$$;

comment on function public.leave_apply(date, date, text, text) is
  'Creates a pending casual leave application for the linked employee. Does not change balances.';

revoke all on function public.leave_apply(date, date, text, text) from public, anon;
grant execute on function public.leave_apply(date, date, text, text) to authenticated;

-- Own applications (newest first).
create or replace function public.leave_list_my_applications()
returns setof public.leave_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  emp_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('leave.read') then
    raise exception 'Not allowed to read leave applications' using errcode = '42501';
  end if;

  select public.leave_get_my_employee_id() into emp_id;
  if emp_id is null then
    return;
  end if;

  return query
  select a.*
  from public.leave_applications a
  where a.employee_id = emp_id
  order by a.created_at desc;
end;
$$;

revoke all on function public.leave_list_my_applications() from public, anon;
grant execute on function public.leave_list_my_applications() to authenticated;

-- Holiday list for a year.
create or replace function public.holiday_list(p_year integer)
returns setof public.holidays
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('leave.read') then
    raise exception 'Not allowed to read holidays' using errcode = '42501';
  end if;

  return query
  select h.*
  from public.holidays h
  where h.year = p_year
  order by h.starts_on, h.name;
end;
$$;

revoke all on function public.holiday_list(integer) from public, anon;
grant execute on function public.holiday_list(integer) to authenticated;

-- Insert or update a holiday (leave.manage).
create or replace function public.holiday_upsert(
  p_id uuid,
  p_starts_on date,
  p_ends_on date,
  p_name text,
  p_office_working boolean default false,
  p_notes text default null
)
returns public.holidays
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_name text := btrim(coalesce(p_name, ''));
  target_year integer;
  row_out public.holidays;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('leave.manage') then
    raise exception 'Not allowed to manage holidays' using errcode = '42501';
  end if;
  if p_starts_on is null or p_ends_on is null then
    raise exception 'Holiday dates are required' using errcode = '22023';
  end if;
  if p_ends_on < p_starts_on then
    raise exception 'End date must be on or after start date' using errcode = '22023';
  end if;
  if char_length(clean_name) < 1 then
    raise exception 'Holiday name is required' using errcode = '22023';
  end if;

  target_year := extract(year from p_starts_on)::integer;

  if p_id is null then
    insert into public.holidays (
      year, starts_on, ends_on, name, office_working, notes, created_by
    )
    values (
      target_year,
      p_starts_on,
      p_ends_on,
      clean_name,
      coalesce(p_office_working, false),
      nullif(btrim(coalesce(p_notes, '')), ''),
      auth.uid()
    )
    returning * into row_out;
  else
    update public.holidays h
    set
      year = target_year,
      starts_on = p_starts_on,
      ends_on = p_ends_on,
      name = clean_name,
      office_working = coalesce(p_office_working, false),
      notes = nullif(btrim(coalesce(p_notes, '')), ''),
      updated_at = timezone('utc', now())
    where h.id = p_id
    returning * into row_out;

    if row_out.id is null then
      raise exception 'Holiday not found' using errcode = 'P0002';
    end if;
  end if;

  return row_out;
end;
$$;

revoke all on function public.holiday_upsert(uuid, date, date, text, boolean, text) from public, anon;
grant execute on function public.holiday_upsert(uuid, date, date, text, boolean, text) to authenticated;

create or replace function public.holiday_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('leave.manage') then
    raise exception 'Not allowed to manage holidays' using errcode = '42501';
  end if;
  delete from public.holidays where id = p_id;
end;
$$;

revoke all on function public.holiday_delete(uuid) from public, anon;
grant execute on function public.holiday_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Seed current IST year casual balances for active employees
-- ---------------------------------------------------------------------------
insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
select
  e.id,
  extract(year from (timezone('Asia/Kolkata', now())))::integer,
  'casual',
  12,
  0
from public.employees e
where e.status = 'active'
on conflict (employee_id, year, leave_type) do nothing;

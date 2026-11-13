-- M8.3 HR employee directory (additive).
-- Do NOT apply to the owner cloud project without explicit approval.
-- Auth Edge Functions and profiles-based Users & Role remain unchanged.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description)
values
  (
    'employees.statutory.read',
    'Read restricted HR statutory fields (PAN, UAN, bank, PF/ESI identifiers).'
  ),
  (
    'employees.statutory.manage',
    'Create or update restricted HR statutory fields for an employee.'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'admin'
  and permissions.code in (
    'employees.statutory.read',
    'employees.statutory.manage'
  )
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Core HR employee
-- ---------------------------------------------------------------------------
create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  employee_code text not null,
  full_name text not null,
  designation text not null,
  designation_source text,
  department text,
  employment_type text not null default 'permanent'
    check (employment_type in ('permanent', 'contract', 'temporary', 'trainee', 'other')),
  status text not null default 'active'
    check (status in ('active', 'inactive')),
  date_of_birth date,
  gender text
    check (gender is null or gender in ('female', 'male', 'other', 'undisclosed')),
  phone text,
  email text,
  address text,
  emergency_contact_name text,
  emergency_contact_phone text,
  branch_id uuid references public.branches (id) on delete set null,
  work_location text,
  reporting_manager_employee_id uuid references public.employees (id) on delete set null,
  date_of_joining date,
  date_of_exit date,
  employment_notes text,
  photo_path text,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_by uuid,
  constraint employees_code_shape check (
    char_length(btrim(employee_code)) between 1 and 40
    and employee_code = btrim(employee_code)
  ),
  constraint employees_name_shape check (char_length(btrim(full_name)) between 1 and 120),
  constraint employees_designation_shape check (
    char_length(btrim(designation)) between 1 and 80
  ),
  constraint employees_exit_after_join check (
    date_of_exit is null
    or date_of_joining is null
    or date_of_exit >= date_of_joining
  )
);

create unique index if not exists employees_code_lower_key
  on public.employees (lower(employee_code));

create index if not exists employees_status_idx on public.employees (status);
create index if not exists employees_branch_id_idx on public.employees (branch_id);
create index if not exists employees_designation_idx on public.employees (designation);
create index if not exists employees_full_name_idx on public.employees (full_name);

comment on table public.employees is
  'M8.3 HR employee records. Optional auth_user_id links to a login; creating a row never creates Auth.';

-- ---------------------------------------------------------------------------
-- Shift history (current = latest effective_from / is_current)
-- ---------------------------------------------------------------------------
create table if not exists public.employee_shifts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  shift_label text not null default 'Standard',
  start_time time not null,
  end_time time not null,
  break_minutes integer not null default 0
    check (break_minutes >= 0 and break_minutes <= 24 * 60),
  working_days integer[] not null default array[1, 2, 3, 4, 5, 6],
  weekly_off integer
    check (weekly_off is null or weekly_off between 0 and 6),
  effective_from date not null default (timezone('utc', now()))::date,
  is_current boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  constraint employee_shifts_label_shape check (
    char_length(btrim(shift_label)) between 1 and 80
  )
  -- Overnight shifts: end_time < start_time is allowed deliberately.
);

create index if not exists employee_shifts_employee_idx
  on public.employee_shifts (employee_id, effective_from desc);

create unique index if not exists employee_shifts_one_current_idx
  on public.employee_shifts (employee_id)
  where is_current;

-- ---------------------------------------------------------------------------
-- Restricted statutory (no broad client SELECT)
-- ---------------------------------------------------------------------------
create table if not exists public.employee_statutory (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  pan text,
  uan text,
  epf_member_id text,
  esic_number text,
  bank_account_number text,
  bank_ifsc text,
  bank_name text,
  pf_applicable boolean not null default false,
  esi_applicable boolean not null default false,
  pt_applicable boolean not null default false,
  pf_enrolled_on date,
  esi_enrolled_on date,
  salary_structure_ref text,
  basic_salary_ref numeric(14, 2),
  allowances_notes text,
  deductions_notes text,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid
);

comment on table public.employee_statutory is
  'Restricted HR statutory identifiers. Client reads/writes only via gated RPCs.';

-- ---------------------------------------------------------------------------
-- Document metadata (bytes stay in private storage when configured)
-- ---------------------------------------------------------------------------
create table if not exists public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  document_type text not null,
  storage_path text not null,
  file_name text,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'verified', 'rejected', 'archived')),
  uploaded_at timestamptz not null default timezone('utc', now()),
  uploaded_by uuid,
  constraint employee_documents_type_shape check (
    char_length(btrim(document_type)) between 1 and 60
  )
);

create index if not exists employee_documents_employee_idx
  on public.employee_documents (employee_id);

-- ---------------------------------------------------------------------------
-- Append-only HR activity (never store PAN/bank in metadata)
-- ---------------------------------------------------------------------------
create table if not exists public.employee_events (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  actor_id uuid,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default timezone('utc', now()),
  constraint employee_events_action_shape check (
    char_length(btrim(action)) between 1 and 80
  )
);

create index if not exists employee_events_employee_idx
  on public.employee_events (employee_id, occurred_at desc);

revoke all on table public.employee_events from public, anon, authenticated;
grant select on table public.employee_events to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.employees enable row level security;
alter table public.employees force row level security;
alter table public.employee_shifts enable row level security;
alter table public.employee_shifts force row level security;
alter table public.employee_statutory enable row level security;
alter table public.employee_statutory force row level security;
alter table public.employee_documents enable row level security;
alter table public.employee_documents force row level security;
alter table public.employee_events enable row level security;
alter table public.employee_events force row level security;

-- Directory / non-sensitive profile
drop policy if exists employees_select_readers on public.employees;
create policy employees_select_readers
  on public.employees
  for select
  to authenticated
  using (
    (select app_private.has_permission('employees.read'))
    and (
      (select app_private.has_permission('branches.access_all'))
      or branch_id is null
      or (select app_private.can_work_at_branch(branch_id))
    )
  );

drop policy if exists employees_insert_managers on public.employees;
create policy employees_insert_managers
  on public.employees
  for insert
  to authenticated
  with check ((select app_private.has_permission('employees.manage')));

drop policy if exists employees_update_managers on public.employees;
create policy employees_update_managers
  on public.employees
  for update
  to authenticated
  using ((select app_private.has_permission('employees.manage')))
  with check ((select app_private.has_permission('employees.manage')));

-- No DELETE policy: soft-deactivate only.

drop policy if exists employee_shifts_select_readers on public.employee_shifts;
create policy employee_shifts_select_readers
  on public.employee_shifts
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.employees e
      where e.id = employee_id
        and (select app_private.has_permission('employees.read'))
        and (
          (select app_private.has_permission('branches.access_all'))
          or e.branch_id is null
          or (select app_private.can_work_at_branch(e.branch_id))
        )
    )
  );

drop policy if exists employee_shifts_write_managers on public.employee_shifts;
create policy employee_shifts_write_managers
  on public.employee_shifts
  for all
  to authenticated
  using ((select app_private.has_permission('employees.manage')))
  with check ((select app_private.has_permission('employees.manage')));

-- Statutory: no direct client access (RPC only)
revoke all on table public.employee_statutory from public, anon, authenticated;
grant select, insert, update on table public.employee_statutory to service_role;

drop policy if exists employee_documents_select_readers on public.employee_documents;
create policy employee_documents_select_readers
  on public.employee_documents
  for select
  to authenticated
  using (
    (select app_private.has_permission('employees.read'))
    or (select app_private.has_permission('employees.statutory.read'))
  );

drop policy if exists employee_documents_write_managers on public.employee_documents;
create policy employee_documents_write_managers
  on public.employee_documents
  for all
  to authenticated
  using ((select app_private.has_permission('employees.manage')))
  with check ((select app_private.has_permission('employees.manage')));

drop policy if exists employee_events_select_readers on public.employee_events;
create policy employee_events_select_readers
  on public.employee_events
  for select
  to authenticated
  using ((select app_private.has_permission('employees.read')));

-- Events inserted only from SECURITY DEFINER helpers
revoke insert, update, delete on table public.employee_events from authenticated;

-- Revoke from authenticated too: CREATE TABLE may leave default DELETE/TRUNCATE ACLs.
revoke all on table public.employees from public, anon, authenticated;
grant select, insert, update on table public.employees to authenticated;
revoke all on table public.employee_shifts from public, anon, authenticated;
grant select, insert, update, delete on table public.employee_shifts to authenticated;
revoke all on table public.employee_documents from public, anon, authenticated;
grant select, insert, update, delete on table public.employee_documents to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function app_private.write_employee_event(
  target_employee uuid,
  action_name text,
  details jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- FORCE RLS has no INSERT policy; trusted definer must bypass while grants stay revoked for clients.
  perform set_config('row_security', 'off', true);
  insert into public.employee_events (employee_id, actor_id, action, metadata)
  values (
    target_employee,
    auth.uid(),
    action_name,
    coalesce(details, '{}'::jsonb)
  );
end;
$$;

revoke all on function app_private.write_employee_event(uuid, text, jsonb)
  from public, anon, authenticated;

create or replace function public.create_employee_record(
  p_employee_code text,
  p_full_name text,
  p_designation text,
  p_designation_source text default null,
  p_department text default null,
  p_employment_type text default 'permanent',
  p_phone text default null,
  p_email text default null,
  p_address text default null,
  p_emergency_contact_name text default null,
  p_emergency_contact_phone text default null,
  p_branch_id uuid default null,
  p_work_location text default null,
  p_date_of_joining date default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_employment_notes text default null,
  p_shift_label text default 'Standard',
  p_shift_start time default time '09:00',
  p_shift_end time default time '17:00',
  p_break_minutes integer default 60,
  p_working_days integer[] default array[1, 2, 3, 4, 5, 6],
  p_weekly_off integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
  code_clean text := nullif(btrim(p_employee_code), '');
  name_clean text := nullif(btrim(p_full_name), '');
  desig_clean text := nullif(btrim(p_designation), '');
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if code_clean is null then
    raise exception 'employee code is required' using errcode = '23514';
  end if;
  if name_clean is null then
    raise exception 'full name is required' using errcode = '23514';
  end if;
  if desig_clean is null then
    raise exception 'designation is required' using errcode = '23514';
  end if;
  if p_branch_id is not null
     and not exists (
       select 1 from public.branches b where b.id = p_branch_id and b.is_active
     ) then
    raise exception 'assigned godown is invalid or inactive' using errcode = '23514';
  end if;

  insert into public.employees (
    employee_code,
    full_name,
    designation,
    designation_source,
    department,
    employment_type,
    phone,
    email,
    address,
    emergency_contact_name,
    emergency_contact_phone,
    branch_id,
    work_location,
    date_of_joining,
    date_of_birth,
    gender,
    employment_notes,
    created_by,
    updated_by
  )
  values (
    code_clean,
    name_clean,
    desig_clean,
    nullif(btrim(coalesce(p_designation_source, '')), ''),
    nullif(btrim(coalesce(p_department, '')), ''),
    coalesce(nullif(btrim(p_employment_type), ''), 'permanent'),
    nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(btrim(coalesce(p_email, '')), ''),
    nullif(btrim(coalesce(p_address, '')), ''),
    nullif(btrim(coalesce(p_emergency_contact_name, '')), ''),
    nullif(btrim(coalesce(p_emergency_contact_phone, '')), ''),
    p_branch_id,
    nullif(btrim(coalesce(p_work_location, '')), ''),
    p_date_of_joining,
    p_date_of_birth,
    nullif(btrim(coalesce(p_gender, '')), ''),
    nullif(btrim(coalesce(p_employment_notes, '')), ''),
    auth.uid(),
    auth.uid()
  )
  returning id into new_id;

  insert into public.employee_shifts (
    employee_id,
    shift_label,
    start_time,
    end_time,
    break_minutes,
    working_days,
    weekly_off,
    is_current,
    created_by
  )
  values (
    new_id,
    coalesce(nullif(btrim(p_shift_label), ''), 'Standard'),
    coalesce(p_shift_start, time '09:00'),
    coalesce(p_shift_end, time '17:00'),
    coalesce(p_break_minutes, 60),
    coalesce(p_working_days, array[1, 2, 3, 4, 5, 6]),
    p_weekly_off,
    true,
    auth.uid()
  );

  perform app_private.write_employee_event(
    new_id,
    'employee.create',
    jsonb_build_object('employee_code', code_clean, 'designation', desig_clean)
  );
  perform app_private.write_audit(
    auth.uid(),
    'employee.create',
    'employees',
    new_id,
    jsonb_build_object('employee_code', code_clean)
  );

  return new_id;
end;
$$;

revoke all on function public.create_employee_record(
  text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, date, text, text,
  text, time, time, integer, integer[], integer
) from public, anon;
grant execute on function public.create_employee_record(
  text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, date, text, text,
  text, time, time, integer, integer[], integer
) to authenticated;

create or replace function public.update_employee_record(
  p_employee_id uuid,
  p_full_name text,
  p_designation text,
  p_department text default null,
  p_employment_type text default 'permanent',
  p_phone text default null,
  p_email text default null,
  p_address text default null,
  p_emergency_contact_name text default null,
  p_emergency_contact_phone text default null,
  p_branch_id uuid default null,
  p_work_location text default null,
  p_date_of_joining date default null,
  p_date_of_exit date default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_employment_notes text default null,
  p_employee_code text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  name_clean text := nullif(btrim(p_full_name), '');
  desig_clean text := nullif(btrim(p_designation), '');
  code_clean text := nullif(btrim(coalesce(p_employee_code, '')), '');
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if name_clean is null or desig_clean is null then
    raise exception 'name and designation are required' using errcode = '23514';
  end if;

  update public.employees
  set
    full_name = name_clean,
    designation = desig_clean,
    department = nullif(btrim(coalesce(p_department, '')), ''),
    employment_type = coalesce(nullif(btrim(p_employment_type), ''), employment_type),
    phone = nullif(btrim(coalesce(p_phone, '')), ''),
    email = nullif(btrim(coalesce(p_email, '')), ''),
    address = nullif(btrim(coalesce(p_address, '')), ''),
    emergency_contact_name = nullif(btrim(coalesce(p_emergency_contact_name, '')), ''),
    emergency_contact_phone = nullif(btrim(coalesce(p_emergency_contact_phone, '')), ''),
    branch_id = p_branch_id,
    work_location = nullif(btrim(coalesce(p_work_location, '')), ''),
    date_of_joining = p_date_of_joining,
    date_of_exit = p_date_of_exit,
    date_of_birth = p_date_of_birth,
    gender = nullif(btrim(coalesce(p_gender, '')), ''),
    employment_notes = nullif(btrim(coalesce(p_employment_notes, '')), ''),
    employee_code = coalesce(code_clean, employee_code),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    'employee.update',
    jsonb_build_object('designation', desig_clean)
  );
end;
$$;

revoke all on function public.update_employee_record(
  uuid, text, text, text, text, text, text, text, text, text, uuid, text, date, date, date, text, text, text
) from public, anon;
grant execute on function public.update_employee_record(
  uuid, text, text, text, text, text, text, text, text, text, uuid, text, date, date, date, text, text, text
) to authenticated;

create or replace function public.set_hr_employee_active(
  p_employee_id uuid,
  p_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.employees
  set
    status = case when p_active then 'active' else 'inactive' end,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    case when p_active then 'employee.activate' else 'employee.deactivate' end,
    '{}'::jsonb
  );
end;
$$;

revoke all on function public.set_hr_employee_active(uuid, boolean) from public, anon;
grant execute on function public.set_hr_employee_active(uuid, boolean) to authenticated;

create or replace function public.upsert_employee_shift(
  p_employee_id uuid,
  p_shift_label text,
  p_start_time time,
  p_end_time time,
  p_break_minutes integer default 60,
  p_working_days integer[] default array[1, 2, 3, 4, 5, 6],
  p_weekly_off integer default 0,
  p_effective_from date default (timezone('utc', now()))::date
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee_id) then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  update public.employee_shifts
  set is_current = false
  where employee_id = p_employee_id
    and is_current;

  insert into public.employee_shifts (
    employee_id,
    shift_label,
    start_time,
    end_time,
    break_minutes,
    working_days,
    weekly_off,
    effective_from,
    is_current,
    created_by
  )
  values (
    p_employee_id,
    coalesce(nullif(btrim(p_shift_label), ''), 'Standard'),
    p_start_time,
    p_end_time,
    coalesce(p_break_minutes, 60),
    coalesce(p_working_days, array[1, 2, 3, 4, 5, 6]),
    p_weekly_off,
    coalesce(p_effective_from, (timezone('utc', now()))::date),
    true,
    auth.uid()
  )
  returning id into new_id;

  perform app_private.write_employee_event(
    p_employee_id,
    'employee.shift_upsert',
    jsonb_build_object(
      'shift_label', coalesce(nullif(btrim(p_shift_label), ''), 'Standard'),
      'start_time', p_start_time,
      'end_time', p_end_time
    )
  );

  return new_id;
end;
$$;

revoke all on function public.upsert_employee_shift(
  uuid, text, time, time, integer, integer[], integer, date
) from public, anon;
grant execute on function public.upsert_employee_shift(
  uuid, text, time, time, integer, integer[], integer, date
) to authenticated;

create or replace function public.get_employee_statutory(p_employee_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_data public.employee_statutory%rowtype;
begin
  if auth.uid() is null or not app_private.has_permission('employees.statutory.read') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Table has FORCE RLS and no client policies; only this gated RPC may read secrets.
  perform set_config('row_security', 'off', true);

  select * into row_data
  from public.employee_statutory
  where employee_id = p_employee_id;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'employee_id', row_data.employee_id,
    'pan', row_data.pan,
    'uan', row_data.uan,
    'epf_member_id', row_data.epf_member_id,
    'esic_number', row_data.esic_number,
    'bank_account_number', row_data.bank_account_number,
    'bank_ifsc', row_data.bank_ifsc,
    'bank_name', row_data.bank_name,
    'pf_applicable', row_data.pf_applicable,
    'esi_applicable', row_data.esi_applicable,
    'pt_applicable', row_data.pt_applicable,
    'pf_enrolled_on', row_data.pf_enrolled_on,
    'esi_enrolled_on', row_data.esi_enrolled_on,
    'salary_structure_ref', row_data.salary_structure_ref,
    'basic_salary_ref', row_data.basic_salary_ref,
    'allowances_notes', row_data.allowances_notes,
    'deductions_notes', row_data.deductions_notes,
    'updated_at', row_data.updated_at
  );
end;
$$;

revoke all on function public.get_employee_statutory(uuid) from public, anon;
grant execute on function public.get_employee_statutory(uuid) to authenticated;

create or replace function public.upsert_employee_statutory(
  p_employee_id uuid,
  p_pan text default null,
  p_uan text default null,
  p_epf_member_id text default null,
  p_esic_number text default null,
  p_bank_account_number text default null,
  p_bank_ifsc text default null,
  p_bank_name text default null,
  p_pf_applicable boolean default false,
  p_esi_applicable boolean default false,
  p_pt_applicable boolean default false,
  p_pf_enrolled_on date default null,
  p_esi_enrolled_on date default null,
  p_salary_structure_ref text default null,
  p_basic_salary_ref numeric default null,
  p_allowances_notes text default null,
  p_deductions_notes text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('employees.statutory.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee_id) then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  -- FORCE RLS + no client policies: only this gated RPC may write secrets.
  perform set_config('row_security', 'off', true);

  insert into public.employee_statutory (
    employee_id,
    pan,
    uan,
    epf_member_id,
    esic_number,
    bank_account_number,
    bank_ifsc,
    bank_name,
    pf_applicable,
    esi_applicable,
    pt_applicable,
    pf_enrolled_on,
    esi_enrolled_on,
    salary_structure_ref,
    basic_salary_ref,
    allowances_notes,
    deductions_notes,
    updated_by
  )
  values (
    p_employee_id,
    nullif(btrim(coalesce(p_pan, '')), ''),
    nullif(btrim(coalesce(p_uan, '')), ''),
    nullif(btrim(coalesce(p_epf_member_id, '')), ''),
    nullif(btrim(coalesce(p_esic_number, '')), ''),
    nullif(btrim(coalesce(p_bank_account_number, '')), ''),
    nullif(btrim(coalesce(p_bank_ifsc, '')), ''),
    nullif(btrim(coalesce(p_bank_name, '')), ''),
    coalesce(p_pf_applicable, false),
    coalesce(p_esi_applicable, false),
    coalesce(p_pt_applicable, false),
    p_pf_enrolled_on,
    p_esi_enrolled_on,
    nullif(btrim(coalesce(p_salary_structure_ref, '')), ''),
    p_basic_salary_ref,
    nullif(btrim(coalesce(p_allowances_notes, '')), ''),
    nullif(btrim(coalesce(p_deductions_notes, '')), ''),
    auth.uid()
  )
  on conflict (employee_id) do update set
    pan = excluded.pan,
    uan = excluded.uan,
    epf_member_id = excluded.epf_member_id,
    esic_number = excluded.esic_number,
    bank_account_number = excluded.bank_account_number,
    bank_ifsc = excluded.bank_ifsc,
    bank_name = excluded.bank_name,
    pf_applicable = excluded.pf_applicable,
    esi_applicable = excluded.esi_applicable,
    pt_applicable = excluded.pt_applicable,
    pf_enrolled_on = excluded.pf_enrolled_on,
    esi_enrolled_on = excluded.esi_enrolled_on,
    salary_structure_ref = excluded.salary_structure_ref,
    basic_salary_ref = excluded.basic_salary_ref,
    allowances_notes = excluded.allowances_notes,
    deductions_notes = excluded.deductions_notes,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid();

  -- Never log PAN / bank values.
  perform app_private.write_employee_event(
    p_employee_id,
    'employee.statutory_upsert',
    jsonb_build_object(
      'pf_applicable', coalesce(p_pf_applicable, false),
      'esi_applicable', coalesce(p_esi_applicable, false),
      'pt_applicable', coalesce(p_pt_applicable, false)
    )
  );
end;
$$;

revoke all on function public.upsert_employee_statutory(
  uuid, text, text, text, text, text, text, text, boolean, boolean, boolean, date, date, text, numeric, text, text
) from public, anon;
grant execute on function public.upsert_employee_statutory(
  uuid, text, text, text, text, text, text, text, boolean, boolean, boolean, date, date, text, numeric, text, text
) to authenticated;

create or replace function public.link_employee_auth_user(
  p_employee_id uuid,
  p_auth_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_auth_user_id) then
    raise exception 'login profile not found' using errcode = '42501';
  end if;
  if exists (
    select 1
    from public.employees e
    where e.auth_user_id = p_auth_user_id
      and e.id <> p_employee_id
  ) then
    raise exception 'that login is already linked to another employee' using errcode = '23505';
  end if;

  update public.employees
  set
    auth_user_id = p_auth_user_id,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    'employee.link_auth',
    jsonb_build_object('auth_user_id', p_auth_user_id)
  );
end;
$$;

revoke all on function public.link_employee_auth_user(uuid, uuid) from public, anon;
grant execute on function public.link_employee_auth_user(uuid, uuid) to authenticated;

create or replace function public.unlink_employee_auth_user(p_employee_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.employees
  set
    auth_user_id = null,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    'employee.unlink_auth',
    '{}'::jsonb
  );
end;
$$;

revoke all on function public.unlink_employee_auth_user(uuid) from public, anon;
grant execute on function public.unlink_employee_auth_user(uuid) to authenticated;

create or replace function public.import_employees_batch(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  created_ids uuid[] := array[]::uuid[];
  errors jsonb := '[]'::jsonb;
  idx integer := 0;
  new_id uuid;
  code text;
  nm text;
  desig text;
  desig_src text;
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a json array' using errcode = '23514';
  end if;

  for item in select * from jsonb_array_elements(p_rows)
  loop
    idx := idx + 1;
    begin
      code := nullif(btrim(coalesce(item ->> 'employee_code', '')), '');
      nm := nullif(btrim(coalesce(item ->> 'full_name', '')), '');
      desig := nullif(btrim(coalesce(item ->> 'designation', '')), '');
      desig_src := nullif(btrim(coalesce(item ->> 'designation_source', '')), '');
      if code is null then
        code := 'IMP-' || lpad(idx::text, 4, '0');
      end if;
      new_id := public.create_employee_record(
        code,
        nm,
        desig,
        desig_src,
        nullif(btrim(coalesce(item ->> 'department', '')), ''),
        coalesce(nullif(btrim(coalesce(item ->> 'employment_type', '')), ''), 'permanent'),
        nullif(btrim(coalesce(item ->> 'phone', '')), ''),
        nullif(btrim(coalesce(item ->> 'email', '')), ''),
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null
      );
      created_ids := array_append(created_ids, new_id);
    exception
      when others then
        errors := errors || jsonb_build_array(
          jsonb_build_object(
            'row', idx,
            'full_name', item ->> 'full_name',
            'error', SQLERRM
          )
        );
    end;
  end loop;

  return jsonb_build_object(
    'created_count', coalesce(array_length(created_ids, 1), 0),
    'created_ids', to_jsonb(created_ids),
    'errors', errors
  );
end;
$$;

revoke all on function public.import_employees_batch(jsonb) from public, anon;
grant execute on function public.import_employees_batch(jsonb) to authenticated;

-- Attendance punches from eTimeTrack Lite (eSSL) devices (additive).
-- Tables stay in public with an attendance_ prefix to match the rest of the schema.
-- Device writes go only through attendance_ingest_batch, which only service_role can run
-- (the attendance-bridge service). CRM users read through RLS.
-- Do NOT apply to the owner cloud project without explicit approval.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description)
values
  ('attendance.read', 'Read device punches and daily attendance summaries.'),
  ('attendance.manage', 'Manage attendance devices and map device user IDs to employees.')
on conflict (code) do nothing;

-- Admins get both permissions, matching the HR migration pattern
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'admin'
  and permissions.code in ('attendance.read', 'attendance.manage')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Devices (one row per biometric device, keyed by its serial number)
-- ---------------------------------------------------------------------------
create table if not exists public.attendance_devices (
  id uuid primary key default gen_random_uuid(),
  -- Serial number is what the eTimeTrack Lite Web API expects in SerialNumber
  serial_number text not null unique,
  device_name text not null,
  location text,
  is_active boolean not null default true,
  -- End of the last window confirmed ingested; the next sync starts just before it
  sync_cursor timestamptz,
  last_synced_at timestamptz,
  last_sync_error text,
  created_at timestamptz not null default timezone('utc', now()),
  constraint attendance_devices_serial_shape check (
    char_length(btrim(serial_number)) between 1 and 60
  ),
  constraint attendance_devices_name_shape check (
    char_length(btrim(device_name)) between 1 and 80
  )
);

comment on table public.attendance_devices is
  'Biometric attendance devices polled by the attendance-bridge service via eTimeTrack Lite.';

-- ---------------------------------------------------------------------------
-- Device user ID -> CRM employee
-- The device user ID is the eTimeTrack Lite employee code (for example 10106).
-- Each employee maps to at most one device user ID.
-- ---------------------------------------------------------------------------
create table if not exists public.attendance_device_users (
  device_user_id text primary key,
  employee_id uuid not null references public.employees (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint attendance_device_users_id_shape check (
    char_length(btrim(device_user_id)) between 1 and 40
  )
);

create unique index if not exists attendance_device_users_employee_key
  on public.attendance_device_users (employee_id);

-- ---------------------------------------------------------------------------
-- Raw punches. Duplicates are ignored by the natural key, so overlapping
-- sync windows are safe.
-- ---------------------------------------------------------------------------
create table if not exists public.attendance_punches (
  id uuid primary key default gen_random_uuid(),
  device_serial text not null references public.attendance_devices (serial_number) on delete restrict,
  device_user_id text not null,
  -- Filled from attendance_device_users at ingest and backfilled when a mapping is added
  employee_id uuid references public.employees (id) on delete set null,
  -- Stored with the device's offset (IST, +05:30); timestamptz keeps it unambiguous
  punched_at timestamptz not null,
  punch_state text,
  verify_mode text,
  raw jsonb not null default '{}'::jsonb,
  ingested_at timestamptz not null default timezone('utc', now()),
  constraint attendance_punches_natural_key unique (device_serial, device_user_id, punched_at)
);

create index if not exists attendance_punches_employee_time_idx
  on public.attendance_punches (employee_id, punched_at);
create index if not exists attendance_punches_time_idx
  on public.attendance_punches (punched_at);

comment on table public.attendance_punches is
  'Raw device punches. employee_id is null until the device user ID is mapped to an employee.';

-- ---------------------------------------------------------------------------
-- Ingest: the only write path for punches. Runs as service_role from the bridge.
-- Inserts the batch, ignores duplicates, and advances the device cursor in one transaction.
-- ---------------------------------------------------------------------------
create or replace function public.attendance_ingest_batch(
  p_device_serial text,
  p_punches jsonb,
  p_synced_through timestamptz
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer := 0;
begin
  -- Refuse punches for devices that were never registered
  if not exists (
    select 1 from public.attendance_devices where serial_number = p_device_serial
  ) then
    raise exception 'Unknown attendance device %', p_device_serial using errcode = '22023';
  end if;

  with incoming as (
    select
      p_device_serial as device_serial,
      btrim(item->>'device_user_id') as device_user_id,
      (item->>'punched_at')::timestamptz as punched_at,
      nullif(item->>'punch_state', '') as punch_state,
      nullif(item->>'verify_mode', '') as verify_mode,
      coalesce(item->'raw', '{}'::jsonb) as raw
    from jsonb_array_elements(coalesce(p_punches, '[]'::jsonb)) as item
  ),
  inserted as (
    insert into public.attendance_punches (
      device_serial,
      device_user_id,
      employee_id,
      punched_at,
      punch_state,
      verify_mode,
      raw
    )
    select
      i.device_serial,
      i.device_user_id,
      m.employee_id,
      i.punched_at,
      i.punch_state,
      i.verify_mode,
      i.raw
    from incoming i
    left join public.attendance_device_users m
      on m.device_user_id = i.device_user_id
    on conflict (device_serial, device_user_id, punched_at) do nothing
    returning 1
  )
  select count(*) into inserted_count from inserted;

  -- Advance the cursor only after the batch is in, so a failed run is retried
  update public.attendance_devices
  set sync_cursor = p_synced_through,
      last_synced_at = timezone('utc', now()),
      last_sync_error = null
  where serial_number = p_device_serial;

  return inserted_count;
end;
$$;

comment on function public.attendance_ingest_batch(text, jsonb, timestamptz) is
  'Bridge-only ingest of device punches. Idempotent per natural key; advances the device cursor.';

-- ---------------------------------------------------------------------------
-- Mapping: link a device user ID to an employee and backfill existing punches.
-- Gated by attendance.manage, like the other HR write paths.
-- ---------------------------------------------------------------------------
create or replace function public.attendance_map_device_user(
  p_device_user_id text,
  p_employee_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_id text := btrim(coalesce(p_device_user_id, ''));
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('attendance.manage') then
    raise exception 'Not allowed to manage attendance mapping' using errcode = '42501';
  end if;
  if clean_id = '' then
    raise exception 'Device user ID is required' using errcode = '22023';
  end if;

  -- Re-mapping the same device user ID replaces the employee it points to
  insert into public.attendance_device_users (device_user_id, employee_id)
  values (clean_id, p_employee_id)
  on conflict (device_user_id) do update
    set employee_id = excluded.employee_id,
        updated_at = timezone('utc', now());

  -- Backfill punches recorded before the mapping existed
  update public.attendance_punches
  set employee_id = p_employee_id
  where device_user_id = clean_id;
end;
$$;

comment on function public.attendance_map_device_user(text, uuid) is
  'Maps an eTimeTrack Lite device user ID to a CRM employee and backfills their punches.';

-- ---------------------------------------------------------------------------
-- Daily summary: first punch = in, last punch = out (two-punch view).
-- Dates are IST. Break and OT states are not split out here.
-- ---------------------------------------------------------------------------
create or replace view public.attendance_daily_summary
with (security_invoker = true)
as
select
  p.employee_id,
  (p.punched_at at time zone 'Asia/Kolkata')::date as work_date,
  min(p.punched_at) as first_punch_at,
  max(p.punched_at) as last_punch_at,
  count(*) as punch_count
from public.attendance_punches p
where p.employee_id is not null
group by p.employee_id, (p.punched_at at time zone 'Asia/Kolkata')::date;

comment on view public.attendance_daily_summary is
  'Per employee per IST day: first and last punch. Respects punch RLS through security_invoker.';

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.attendance_devices enable row level security;
alter table public.attendance_device_users enable row level security;
alter table public.attendance_punches enable row level security;

create policy attendance_devices_read
  on public.attendance_devices
  for select
  to authenticated
  using (app_private.has_permission('attendance.read'));

create policy attendance_devices_manage
  on public.attendance_devices
  for all
  to authenticated
  using (app_private.has_permission('attendance.manage'))
  with check (app_private.has_permission('attendance.manage'));

create policy attendance_device_users_read
  on public.attendance_device_users
  for select
  to authenticated
  using (app_private.has_permission('attendance.read'));

create policy attendance_device_users_manage
  on public.attendance_device_users
  for all
  to authenticated
  using (app_private.has_permission('attendance.manage'))
  with check (app_private.has_permission('attendance.manage'));

create policy attendance_punches_read
  on public.attendance_punches
  for select
  to authenticated
  using (app_private.has_permission('attendance.read'));

-- ---------------------------------------------------------------------------
-- Grants: nothing for anon; ingest is service_role only
-- ---------------------------------------------------------------------------
revoke all on public.attendance_devices, public.attendance_device_users,
  public.attendance_punches, public.attendance_daily_summary from anon;

grant select on public.attendance_devices, public.attendance_device_users,
  public.attendance_punches, public.attendance_daily_summary to authenticated;
grant insert, update, delete on public.attendance_devices,
  public.attendance_device_users to authenticated;

revoke all on function public.attendance_ingest_batch(text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.attendance_ingest_batch(text, jsonb, timestamptz)
  to service_role;

revoke all on function public.attendance_map_device_user(text, uuid) from public, anon;
grant execute on function public.attendance_map_device_user(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Seed the two devices reported in eTimeTrack Lite (serials from Device Logs)
-- ---------------------------------------------------------------------------
insert into public.attendance_devices (serial_number, device_name, location)
values
  ('PGG2241300252', 'GODOWN', 'Godown'),
  ('PGG2241300249', 'OFFICE', 'Office')
on conflict (serial_number) do nothing;

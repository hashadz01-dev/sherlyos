-- Manual attendance corrections: edit In/Out on the daily register and keep a ledger.
-- Updates real punch timestamps so daily summaries / staff calendar stay consistent.

-- Synthetic device for correction punches when a day has no device punches yet.
insert into public.attendance_devices (
  serial_number,
  device_name,
  location,
  is_active
)
values (
  'MANUAL',
  'Manual correction',
  'Office',
  true
)
on conflict (serial_number) do nothing;

create table if not exists public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  work_date date not null,
  previous_first_punch_at timestamptz,
  previous_last_punch_at timestamptz,
  previous_punch_count integer not null default 0,
  new_first_punch_at timestamptz not null,
  new_last_punch_at timestamptz not null,
  reason text not null,
  corrected_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default timezone('utc', now()),
  constraint attendance_corrections_reason_shape check (
    char_length(btrim(reason)) between 3 and 500
    and reason = btrim(reason)
  ),
  constraint attendance_corrections_times_check check (new_last_punch_at >= new_first_punch_at)
);

create index if not exists attendance_corrections_work_date_idx
  on public.attendance_corrections (work_date desc, created_at desc);

create index if not exists attendance_corrections_employee_idx
  on public.attendance_corrections (employee_id, work_date desc);

comment on table public.attendance_corrections is
  'Ledger of manual In/Out corrections from the daily register. Punch rows are updated to match.';

alter table public.attendance_corrections enable row level security;
alter table public.attendance_corrections force row level security;

revoke all on table public.attendance_corrections from public, anon, service_role;
grant select on table public.attendance_corrections to authenticated;

create policy attendance_corrections_select
  on public.attendance_corrections
  for select
  to authenticated
  using (app_private.has_permission('attendance.read'));

-- Apply a correction: rewrite first/last punch for the IST day, insert ledger row.
create or replace function public.attendance_correct_employee_day(
  p_employee_id uuid,
  p_work_date date,
  p_in_time time,
  p_out_time time default null,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  new_in timestamptz;
  new_out timestamptz;
  prev_first timestamptz;
  prev_last timestamptz;
  prev_count integer := 0;
  first_id uuid;
  last_id uuid;
  device_serial text;
  device_user text;
  correction_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('attendance.manage') then
    raise exception 'Not allowed to correct attendance' using errcode = '42501';
  end if;
  if p_employee_id is null or p_work_date is null or p_in_time is null then
    raise exception 'Employee, work date, and in time are required' using errcode = '23514';
  end if;
  if clean_reason is null or char_length(clean_reason) < 3 then
    raise exception 'Enter a short reason for the correction' using errcode = '23514';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee_id) then
    raise exception 'Employee not found' using errcode = '42501';
  end if;

  -- Interpret wall clocks as IST for the work date.
  new_in := (p_work_date + p_in_time) at time zone 'Asia/Kolkata';
  new_out := case
    when p_out_time is null then new_in
    else (p_work_date + p_out_time) at time zone 'Asia/Kolkata'
  end;
  if new_out < new_in then
    raise exception 'Out time must be on or after in time' using errcode = '23514';
  end if;

  select
    min(p.punched_at),
    max(p.punched_at),
    count(*)::integer
  into prev_first, prev_last, prev_count
  from public.attendance_punches p
  where p.employee_id = p_employee_id
    and (p.punched_at at time zone 'Asia/Kolkata')::date = p_work_date;

  select p.id
  into first_id
  from public.attendance_punches p
  where p.employee_id = p_employee_id
    and (p.punched_at at time zone 'Asia/Kolkata')::date = p_work_date
  order by p.punched_at asc, p.id asc
  limit 1;

  select p.id
  into last_id
  from public.attendance_punches p
  where p.employee_id = p_employee_id
    and (p.punched_at at time zone 'Asia/Kolkata')::date = p_work_date
  order by p.punched_at desc, p.id desc
  limit 1;

  -- Prefer the employee's mapped device user + a real device from that day's punches.
  select p.device_serial, p.device_user_id
  into device_serial, device_user
  from public.attendance_punches p
  where p.employee_id = p_employee_id
    and (p.punched_at at time zone 'Asia/Kolkata')::date = p_work_date
  order by p.punched_at desc
  limit 1;

  if device_user is null then
    select m.device_user_id
    into device_user
    from public.attendance_device_users m
    where m.employee_id = p_employee_id
    order by m.updated_at desc nulls last
    limit 1;
  end if;

  if device_serial is null then
    device_serial := 'MANUAL';
  end if;
  if device_user is null or btrim(device_user) = '' then
    device_user := 'emp:' || p_employee_id::text;
  end if;

  if first_id is null then
    -- No punches yet: create the In (and Out when different).
    insert into public.attendance_punches (
      device_serial, device_user_id, employee_id, punched_at, punch_state, verify_mode, raw
    )
    values (
      device_serial,
      device_user,
      p_employee_id,
      new_in,
      'correction_in',
      'manual',
      jsonb_build_object('source', 'attendance_correction')
    )
    returning id into first_id;

    if new_out > new_in then
      insert into public.attendance_punches (
        device_serial, device_user_id, employee_id, punched_at, punch_state, verify_mode, raw
      )
      values (
        device_serial,
        device_user,
        p_employee_id,
        new_out,
        'correction_out',
        'manual',
        jsonb_build_object('source', 'attendance_correction')
      )
      returning id into last_id;
    else
      last_id := first_id;
    end if;
  elsif first_id = last_id then
    -- Single punch day: move In; add Out when requested and different.
    update public.attendance_punches
    set
      punched_at = new_in,
      raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('source', 'attendance_correction')
    where id = first_id;

    if new_out > new_in then
      insert into public.attendance_punches (
        device_serial, device_user_id, employee_id, punched_at, punch_state, verify_mode, raw
      )
      values (
        device_serial,
        device_user,
        p_employee_id,
        new_out,
        'correction_out',
        'manual',
        jsonb_build_object('source', 'attendance_correction')
      )
      on conflict (device_serial, device_user_id, punched_at) do update
        set employee_id = excluded.employee_id,
            punch_state = excluded.punch_state,
            verify_mode = excluded.verify_mode,
            raw = excluded.raw
      returning id into last_id;
    else
      last_id := first_id;
    end if;
  else
    -- Two or more punches: rewrite first and last timestamps.
    update public.attendance_punches
    set
      punched_at = new_in,
      raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('source', 'attendance_correction')
    where id = first_id;

    update public.attendance_punches
    set
      punched_at = new_out,
      raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('source', 'attendance_correction')
    where id = last_id;
  end if;

  insert into public.attendance_corrections (
    employee_id,
    work_date,
    previous_first_punch_at,
    previous_last_punch_at,
    previous_punch_count,
    new_first_punch_at,
    new_last_punch_at,
    reason,
    corrected_by
  )
  values (
    p_employee_id,
    p_work_date,
    prev_first,
    prev_last,
    coalesce(prev_count, 0),
    new_in,
    new_out,
    clean_reason,
    auth.uid()
  )
  returning id into correction_id;

  perform app_private.write_audit(
    auth.uid(),
    'attendance.correct_day',
    'attendance_corrections',
    correction_id,
    jsonb_build_object(
      'employee_id', p_employee_id,
      'work_date', p_work_date,
      'new_first_punch_at', new_in,
      'new_last_punch_at', new_out
    )
  );

  return correction_id;
end;
$$;

comment on function public.attendance_correct_employee_day(uuid, date, time, time, text) is
  'Requires attendance.manage. Rewrites In/Out punches for one employee IST day and appends the corrections ledger.';

revoke all on function public.attendance_correct_employee_day(uuid, date, time, time, text)
  from public, anon;
grant execute on function public.attendance_correct_employee_day(uuid, date, time, time, text)
  to authenticated;

-- Ledger list for the Attendance corrections screen (optional day filter).
create or replace function public.attendance_list_corrections(p_work_date date default null)
returns table (
  id uuid,
  employee_id uuid,
  employee_code text,
  employee_name text,
  work_date date,
  previous_first_punch_at timestamptz,
  previous_last_punch_at timestamptz,
  previous_punch_count integer,
  new_first_punch_at timestamptz,
  new_last_punch_at timestamptz,
  reason text,
  corrected_by uuid,
  corrected_by_name text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('attendance.read') then
    raise exception 'Not allowed to read attendance corrections' using errcode = '42501';
  end if;

  return query
  select
    c.id,
    c.employee_id,
    e.employee_code,
    e.full_name as employee_name,
    c.work_date,
    c.previous_first_punch_at,
    c.previous_last_punch_at,
    c.previous_punch_count,
    c.new_first_punch_at,
    c.new_last_punch_at,
    c.reason,
    c.corrected_by,
    coalesce(p.full_name, p.email, 'Unknown') as corrected_by_name,
    c.created_at
  from public.attendance_corrections c
  join public.employees e on e.id = c.employee_id
  left join public.profiles p on p.id = c.corrected_by
  where p_work_date is null or c.work_date = p_work_date
  order by c.created_at desc, c.id desc
  limit 500;
end;
$$;

revoke all on function public.attendance_list_corrections(date) from public, anon;
grant execute on function public.attendance_list_corrections(date) to authenticated;

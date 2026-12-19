-- Own profile can filter punches by punch-in device. Device names are returned
-- here so leave-only logins can use the same dropdown as ALM Overview.

drop function if exists public.alm_get_my_profile(date, date);

create or replace function public.alm_get_my_profile(
  p_from date,
  p_to date,
  p_device_serial text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_id uuid;
  work_day date := (timezone('Asia/Kolkata', now()))::date;
  leave_year integer := extract(year from timezone('Asia/Kolkata', now()))::integer;
  emp record;
  punch record;
  shift_row record;
  balance_row public.leave_balances;
  pending_count integer := 0;
  punch_exempt boolean := false;
  login_name text;
  login_email text;
  login_role_code text;
  login_role_name text;
  login_payload jsonb;
  range_from date;
  range_to date;
  -- Must not share a name with attendance_punches.device_serial (ambiguous in SQL).
  v_device_serial text;
  punches jsonb := '[]'::jsonb;
  leave_rows jsonb := '[]'::jsonb;
  holiday_rows jsonb := '[]'::jsonb;
  device_rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  if not (
    app_private.has_permission('leave.read')
    or app_private.has_permission('attendance.read')
  ) then
    raise exception 'Not allowed to read profile' using errcode = '42501';
  end if;

  range_from := coalesce(p_from, date_trunc('month', work_day)::date);
  range_to := coalesce(p_to, (date_trunc('month', work_day) + interval '1 month - 1 day')::date);
  if range_from > range_to then
    raise exception 'Profile date range is invalid' using errcode = '22023';
  end if;
  if (range_to - range_from) > 41 then
    raise exception 'Profile date range is too wide' using errcode = '22023';
  end if;

  v_device_serial := nullif(btrim(coalesce(p_device_serial, '')), '');
  if v_device_serial = 'all' then
    v_device_serial := null;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'serial_number', d.serial_number,
        'device_name', d.device_name,
        'location', d.location
      )
      order by d.device_name
    ),
    '[]'::jsonb
  )
  into device_rows
  from public.attendance_devices d
  where d.is_active;

  select
    coalesce(nullif(btrim(profiles.full_name), ''), profiles.email, 'Signed-in user'),
    profiles.email
  into login_name, login_email
  from public.profiles
  where profiles.id = auth.uid();

  select roles.code, roles.name
  into login_role_code, login_role_name
  from public.user_roles
  join public.roles on roles.id = user_roles.role_id
  where user_roles.user_id = auth.uid()
  order by roles.name
  limit 1;

  login_payload := jsonb_build_object(
    'full_name', coalesce(login_name, 'Signed-in user'),
    'email', login_email,
    'role_code', login_role_code,
    'role_name', login_role_name
  );

  select public.leave_get_my_employee_id() into my_id;

  if my_id is null then
    return jsonb_build_object(
      'linked', false,
      'work_date', work_day,
      'from_date', range_from,
      'to_date', range_to,
      'login', login_payload,
      'employee', null,
      'attendance', null,
      'leave', null,
      'shift', null,
      'punches', '[]'::jsonb,
      'leave_applications', '[]'::jsonb,
      'holidays', '[]'::jsonb,
      'devices', device_rows
    );
  end if;

  select
    e.id,
    e.employee_code,
    e.full_name,
    e.designation,
    e.department,
    e.photo_path,
    e.status,
    e.employment_type,
    e.phone,
    e.email,
    e.address,
    e.date_of_birth,
    e.gender,
    e.work_location,
    e.date_of_joining,
    e.date_of_exit,
    e.emergency_contact_name,
    e.emergency_contact_phone,
    e.employment_notes,
    e.is_non_phone_user
  into emp
  from public.employees e
  where e.id = my_id;

  if emp.id is null then
    return jsonb_build_object(
      'linked', false,
      'work_date', work_day,
      'from_date', range_from,
      'to_date', range_to,
      'login', login_payload,
      'employee', null,
      'attendance', null,
      'leave', null,
      'shift', null,
      'punches', '[]'::jsonb,
      'leave_applications', '[]'::jsonb,
      'holidays', '[]'::jsonb,
      'devices', device_rows
    );
  end if;

  punch_exempt := lower(btrim(coalesce(emp.designation, ''))) = 'owner';

  insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
  values (my_id, leave_year, 'casual', 12, 0)
  on conflict (employee_id, year, leave_type) do nothing;

  select * into balance_row
  from public.leave_balances
  where employee_id = my_id
    and year = leave_year
    and leave_type = 'casual';

  select count(*)::integer into pending_count
  from public.leave_applications la
  where la.employee_id = my_id
    and la.status = 'pending';

  select
    s.shift_label,
    s.start_time::text as start_time,
    s.end_time::text as end_time,
    s.break_minutes,
    s.working_days,
    s.weekly_off
  into shift_row
  from public.employee_shifts s
  where s.employee_id = my_id
    and s.is_current
  limit 1;

  select
    min(p.punched_at) as first_punch_at,
    max(p.punched_at) as last_punch_at,
    count(*)::integer as punch_count
  into punch
  from public.attendance_punches p
  where p.employee_id = my_id
    and (p.punched_at at time zone 'Asia/Kolkata')::date = work_day
    and not punch_exempt
    and (v_device_serial is null or p.device_serial = v_device_serial);

  if not punch_exempt then
    select coalesce(jsonb_agg(day_row order by day_row.work_date), '[]'::jsonb)
    into punches
    from (
      select
        ((p.punched_at at time zone 'Asia/Kolkata')::date)::text as work_date,
        min(p.punched_at) as first_punch_at,
        max(p.punched_at) as last_punch_at,
        count(*)::integer as punch_count
      from public.attendance_punches p
      where p.employee_id = my_id
        and (p.punched_at at time zone 'Asia/Kolkata')::date between range_from and range_to
        and (v_device_serial is null or p.device_serial = v_device_serial)
      group by (p.punched_at at time zone 'Asia/Kolkata')::date
    ) as day_row;
  end if;

  select coalesce(jsonb_agg(to_jsonb(la) order by la.from_date), '[]'::jsonb)
  into leave_rows
  from public.leave_applications la
  where la.employee_id = my_id
    and la.from_date <= range_to
    and la.to_date >= range_from;

  select coalesce(jsonb_agg(to_jsonb(h) order by h.starts_on, h.name), '[]'::jsonb)
  into holiday_rows
  from public.holidays h
  where h.starts_on <= range_to
    and h.ends_on >= range_from;

  return jsonb_build_object(
    'linked', true,
    'work_date', work_day,
    'from_date', range_from,
    'to_date', range_to,
    'login', login_payload,
    'employee', jsonb_build_object(
      'id', emp.id,
      'employee_code', emp.employee_code,
      'full_name', emp.full_name,
      'designation', emp.designation,
      'department', emp.department,
      'photo_path', emp.photo_path,
      'status', emp.status,
      'punch_exempt', punch_exempt,
      'employment_type', emp.employment_type,
      'phone', emp.phone,
      'email', emp.email,
      'address', emp.address,
      'date_of_birth', emp.date_of_birth,
      'gender', emp.gender,
      'work_location', emp.work_location,
      'date_of_joining', emp.date_of_joining,
      'date_of_exit', emp.date_of_exit,
      'emergency_contact_name', emp.emergency_contact_name,
      'emergency_contact_phone', emp.emergency_contact_phone,
      'employment_notes', emp.employment_notes,
      'is_non_phone_user', coalesce(emp.is_non_phone_user, false)
    ),
    'attendance', case
      when punch_exempt then null
      else jsonb_build_object(
        'first_punch_at', punch.first_punch_at,
        'last_punch_at', punch.last_punch_at,
        'punch_count', coalesce(punch.punch_count, 0)
      )
    end,
    'leave', jsonb_build_object(
      'year', leave_year,
      'leave_type', 'casual',
      'entitled', coalesce(balance_row.entitled, 12),
      'used', coalesce(balance_row.used, 0),
      'pending_count', pending_count
    ),
    'shift', case
      when shift_row.start_time is null then null
      else jsonb_build_object(
        'label', shift_row.shift_label,
        'start_time', left(shift_row.start_time, 5),
        'end_time', left(shift_row.end_time, 5),
        'break_minutes', coalesce(shift_row.break_minutes, 0),
        'working_days', to_jsonb(coalesce(shift_row.working_days, array[1, 2, 3, 4, 5, 6])),
        'weekly_off', shift_row.weekly_off
      )
    end,
    'punches', punches,
    'leave_applications', leave_rows,
    'holidays', holiday_rows,
    'devices', device_rows
  );
end;
$$;

comment on function public.alm_get_my_profile(date, date, text) is
  'Own ALM profile: HR identity, today punch, leave, shift, month records, and punch-in devices. Optional device serial filters punches.';

revoke all on function public.alm_get_my_profile(date, date, text) from public, anon;
grant execute on function public.alm_get_my_profile(date, date, text) to authenticated;

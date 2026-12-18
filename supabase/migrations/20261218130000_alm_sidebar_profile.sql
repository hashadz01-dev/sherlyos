-- Sidebar profile module: linked employee can read own today punch + leave
-- without attendance.read (sales/staff roles only have leave.*).

create or replace function public.alm_get_my_sidebar_profile()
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
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  -- Anyone who can open ALM leave or attendance screens may load their own card.
  if not (
    app_private.has_permission('leave.read')
    or app_private.has_permission('attendance.read')
  ) then
    raise exception 'Not allowed to read sidebar profile' using errcode = '42501';
  end if;

  select public.leave_get_my_employee_id() into my_id;

  if my_id is null then
    return jsonb_build_object(
      'linked', false,
      'work_date', work_day,
      'employee', null,
      'attendance', null,
      'leave', null,
      'shift', null
    );
  end if;

  select
    e.id,
    e.employee_code,
    e.full_name,
    e.designation,
    e.department,
    e.photo_path,
    e.status
  into emp
  from public.employees e
  where e.id = my_id;

  if emp.id is null then
    return jsonb_build_object(
      'linked', false,
      'work_date', work_day,
      'employee', null,
      'attendance', null,
      'leave', null,
      'shift', null
    );
  end if;

  punch_exempt := lower(btrim(coalesce(emp.designation, ''))) = 'owner';

  -- Ensure casual balance exists, then read it (same rules as leave_get_balance).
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
    s.end_time::text as end_time
  into shift_row
  from public.employee_shifts s
  where s.employee_id = my_id
    and s.is_current
  limit 1;

  if not punch_exempt then
    select
      min(p.punched_at) as first_punch_at,
      max(p.punched_at) as last_punch_at,
      count(*)::integer as punch_count
    into punch
    from public.attendance_punches p
    where p.employee_id = my_id
      and (p.punched_at at time zone 'Asia/Kolkata')::date = work_day;
  end if;

  return jsonb_build_object(
    'linked', true,
    'work_date', work_day,
    'employee', jsonb_build_object(
      'id', emp.id,
      'employee_code', emp.employee_code,
      'full_name', emp.full_name,
      'designation', emp.designation,
      'department', emp.department,
      'photo_path', emp.photo_path,
      'status', emp.status,
      'punch_exempt', punch_exempt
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
        'end_time', left(shift_row.end_time, 5)
      )
    end
  );
end;
$$;

comment on function public.alm_get_my_sidebar_profile() is
  'Own employee card for the ALM sidebar: today punch, casual leave balance, shift.';

revoke all on function public.alm_get_my_sidebar_profile() from public, anon;
grant execute on function public.alm_get_my_sidebar_profile() to authenticated;

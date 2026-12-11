-- Allow remapping an employee from one eTimeTrack device user ID to another.
-- Previously the unique employee_id index blocked the insert while the old row remained.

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
  if not exists (select 1 from public.employees e where e.id = p_employee_id) then
    raise exception 'Employee not found' using errcode = '22023';
  end if;

  -- Release this employee from any other device user ID so the unique employee key allows the move.
  delete from public.attendance_device_users
  where employee_id = p_employee_id
    and device_user_id is distinct from clean_id;

  -- Clear punch links that belonged to the old device user ID(s).
  update public.attendance_punches
  set employee_id = null
  where employee_id = p_employee_id
    and device_user_id is distinct from clean_id;

  insert into public.attendance_device_users (device_user_id, employee_id)
  values (clean_id, p_employee_id)
  on conflict (device_user_id) do update
    set employee_id = excluded.employee_id,
        updated_at = timezone('utc', now());

  update public.attendance_punches
  set employee_id = p_employee_id
  where device_user_id = clean_id;
end;
$$;

comment on function public.attendance_map_device_user(text, uuid) is
  'Maps an eTimeTrack device user ID to a CRM employee, moving any prior mapping for that employee, and backfills punches.';

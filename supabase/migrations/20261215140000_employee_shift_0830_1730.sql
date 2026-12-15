-- Company standard shift is 08:30–17:30 (not 09:00–17:00).
-- Move existing default current shifts, and seed new employees with the new clocks.

update public.employee_shifts
set
  start_time = time '08:30',
  end_time = time '17:30'
where is_current
  and start_time = time '09:00'
  and end_time = time '17:00';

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
  p_shift_start time default time '08:30',
  p_shift_end time default time '17:30',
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
    coalesce(p_shift_start, time '08:30'),
    coalesce(p_shift_end, time '17:30'),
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

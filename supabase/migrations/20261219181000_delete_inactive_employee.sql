-- Permanently remove an inactive HR employee.
-- Active employees stay on Deactivate. History that must be kept blocks delete.

create or replace function public.delete_hr_employee(p_employee_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  emp public.employees;
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into emp
  from public.employees
  where id = p_employee_id
  for update;

  if emp.id is null then
    raise exception 'employee not found' using errcode = 'P0002';
  end if;
  if emp.status <> 'inactive' then
    raise exception 'Deactivate the employee before deleting the profile' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.payroll_run_lines where employee_id = emp.id)
     or exists (select 1 from public.payroll_advances where employee_id = emp.id)
     or exists (select 1 from public.attendance_corrections where employee_id = emp.id)
     or exists (select 1 from public.commission_batta_entries where employee_id = emp.id)
     or exists (select 1 from public.commission_extra_batta where employee_id = emp.id)
     or exists (select 1 from public.route_day_crew_helpers where helper_employee_id = emp.id)
  then
    raise exception 'This inactive employee still has payroll, attendance, commission, or route history and cannot be deleted'
      using errcode = 'P0001';
  end if;

  -- Attendance summaries are views over punches, so they are left alone.
  delete from public.employees where id = emp.id;
end;
$$;

comment on function public.delete_hr_employee(uuid) is
  'Deletes an inactive HR employee when no payroll, correction, commission, or route history remains.';

revoke all on function public.delete_hr_employee(uuid) from public, anon;
grant execute on function public.delete_hr_employee(uuid) to authenticated;

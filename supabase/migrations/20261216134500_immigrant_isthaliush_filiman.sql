-- Isthaliush and Filiman are immigrant workers, matching the payroll highlight list.
update public.employees
set
  is_immigrant_worker = true,
  department = 'Un-registered (Immigrant)',
  updated_at = timezone('utc', now())
where employee_code in ('EMP-0028', 'EMP-0031');

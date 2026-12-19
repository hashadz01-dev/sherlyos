-- Designation is the login role. Employee is not a user role.
-- Helper and Office staff keep leave apply, under their own role names.

insert into public.roles (code, name, description)
values
  (
    'helper',
    'Helper',
    'Godown helper login. Can apply for leave and read own balance and holidays.'
  ),
  (
    'office_staff',
    'Office staff',
    'Office staff login. Can apply for leave and read own balance and holidays.'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code in ('helper', 'office_staff')
  and permissions.code in ('leave.read', 'leave.apply')
on conflict (role_id, permission_id) do nothing;

-- Spreadsheet staff who were not yet on the directory.
insert into public.employees (
  employee_code,
  full_name,
  designation,
  department,
  employment_type,
  status
)
select seed.employee_code, seed.full_name, seed.designation, seed.department, 'permanent', 'active'
from (
  values
    ('EMP-0052', 'Shini Shajan', 'Accounts Assistant', 'Office'),
    ('EMP-0053', 'Sanjay M.S', 'Driver', 'Godown'),
    ('EMP-0054', 'Shyme T.J', 'Accountant', 'Office')
) as seed(employee_code, full_name, designation, department)
where not exists (
  select 1
  from public.employees existing
  where lower(btrim(existing.full_name)) = lower(btrim(seed.full_name))
);

insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
select employees.id, 2026, 'casual', 12, 0
from public.employees
where employees.full_name in ('Shini Shajan', 'Sanjay M.S', 'Shyme T.J')
  and not exists (
    select 1
    from public.leave_balances
    where leave_balances.employee_id = employees.id
      and leave_balances.year = 2026
      and leave_balances.leave_type = 'casual'
  );

-- Give each linked login the role that matches the HR designation.
insert into public.user_roles (user_id, role_id)
select employees.auth_user_id, roles.id
from public.employees
join public.roles
  on roles.code = case lower(btrim(employees.designation))
    when 'sales executive' then 'salesperson'
    when 'salesperson' then 'salesperson'
    when 'store keeper' then 'store_keeper'
    when 'storekeeper' then 'store_keeper'
    when 'godown manager' then 'store_keeper'
    when 'driver' then 'driver'
    when 'senior accountant' then 'accounts'
    when 'accountant' then 'accounts'
    when 'accounts assistant' then 'accounts'
    when 'accounts' then 'accounts'
    when 'assist. manager' then 'office_manager'
    when 'assistant manager' then 'office_manager'
    when 'office manager' then 'office_manager'
    when 'helper' then 'helper'
    when 'office staff' then 'office_staff'
    else null
  end
where employees.auth_user_id is not null
  and employees.status = 'active'
on conflict (user_id, role_id) do nothing;

delete from public.user_roles
using public.roles
where roles.id = user_roles.role_id
  and roles.code = 'employee';

delete from public.role_permissions
using public.roles
where roles.id = role_permissions.role_id
  and roles.code = 'employee';

delete from public.roles
where code = 'employee';

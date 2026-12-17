-- Staff job roles can apply for leave on their own.
-- Employee stays the leave-only role for titles with no operational job role.
-- Drop the stacked Employee membership when a user already has another role.

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code in (
    'accounts',
    'driver',
    'godown_manager',
    'office_manager',
    'salesperson',
    'store_keeper'
  )
  and permissions.code in ('leave.read', 'leave.apply')
on conflict do nothing;

delete from public.user_roles
where role_id = (select id from public.roles where code = 'employee')
  and user_id in (
    select user_roles.user_id
    from public.user_roles
    join public.roles on roles.id = user_roles.role_id
    where roles.code <> 'employee'
  );

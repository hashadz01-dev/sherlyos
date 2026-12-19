-- Leave field approver is not a user role.
-- Rani Maijo keeps Accounts. Field leave review stays tied to her employee row.

delete from public.user_roles
using public.roles
where roles.id = user_roles.role_id
  and roles.code = 'leave_field_approver';

delete from public.role_permissions
using public.roles
where roles.id = role_permissions.role_id
  and roles.code = 'leave_field_approver';

delete from public.roles
where code = 'leave_field_approver';

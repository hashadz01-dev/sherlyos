-- Office Manager runs delivery planning, not Purchasing & Cost or Payroll.
-- Sidebar visibility and table RLS both key off these role_permissions, so
-- revoking them hides the nav groups and blocks direct data access.

delete from public.role_permissions
where role_id = (select id from public.roles where code = 'office_manager')
  and permission_id in (
    select id
    from public.permissions
    where code like 'purchasing.%'
       or code like 'payroll.%'
  );

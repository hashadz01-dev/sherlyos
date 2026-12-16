-- Active HR staff logins: keep Admin sign-in if an Owner HR row is deactivated,
-- and turn the linked login off when a non-admin employee is deactivated.

create or replace function public.set_hr_employee_active(
  p_employee_id uuid,
  p_active boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_user uuid;
  linked_is_admin boolean := false;
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.employees
  set
    status = case when p_active then 'active' else 'inactive' end,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id
  returning auth_user_id into linked_user;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  -- Inactive HR staff cannot keep using the app. Admin logins stay on.
  if linked_user is not null then
    select exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = linked_user
        and roles.code = 'admin'
    )
    into linked_is_admin;

    if p_active or not linked_is_admin then
      update public.profiles
      set is_active = p_active
      where profiles.id = linked_user;
    end if;
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    case when p_active then 'employee.activate' else 'employee.deactivate' end,
    '{}'::jsonb
  );
end;
$$;

revoke all on function public.set_hr_employee_active(uuid, boolean) from public, anon;
grant execute on function public.set_hr_employee_active(uuid, boolean) to authenticated;

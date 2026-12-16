-- HR category: immigrant worker. Editable by employees.manage.
-- Accounts needs employees.read so they can see the directory/profile labels.

alter table public.employees
  add column if not exists is_immigrant_worker boolean not null default false;

comment on column public.employees.is_immigrant_worker is
  'HR-only flag: true when this employee is an immigrant worker. Hidden from the employee''s own login.';

grant select (is_immigrant_worker) on public.employees to authenticated;
grant insert (is_immigrant_worker) on public.employees to authenticated;
grant update (is_immigrant_worker) on public.employees to authenticated;

create or replace function public.set_employee_immigrant_worker(
  p_employee_id uuid,
  p_is_immigrant_worker boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_employee_id is null then
    raise exception 'employee is required' using errcode = '23514';
  end if;

  update public.employees
  set
    is_immigrant_worker = coalesce(p_is_immigrant_worker, false),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    'employee.immigrant_worker',
    jsonb_build_object('is_immigrant_worker', coalesce(p_is_immigrant_worker, false))
  );
end;
$$;

revoke all on function public.set_employee_immigrant_worker(uuid, boolean) from public, anon;
grant execute on function public.set_employee_immigrant_worker(uuid, boolean) to authenticated;

-- Accounts team views employee profiles and immigrant labels.
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'accounts'
  and permissions.code = 'employees.read'
on conflict do nothing;

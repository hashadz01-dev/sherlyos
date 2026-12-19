-- Leave approval chain:
-- Driver, Helper, Sales Executive, and Store Keeper leave is approved by Rani Maijo.
-- Every other designation is approved by the Admin role.
-- Approval writes used casual-leave days. Reject leaves the balance unchanged.

alter table public.leave_applications
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text not null default '';

comment on table public.leave_applications is
  'Staff leave requests. Field designations are reviewed by Rani Maijo; office designations are reviewed by Admin.';

insert into public.roles (code, name, description)
values (
  'leave_field_approver',
  'Leave field approver',
  'Approves leave for Driver, Helper, Sales Executive, and Store Keeper.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'leave_field_approver'
  and permissions.code in ('leave.read', 'leave.approve')
on conflict do nothing;

-- Rani Maijo (EMP-0010) keeps Accounts and also receives field leave approval.
insert into public.user_roles (user_id, role_id)
select e.auth_user_id, roles.id
from public.employees e
cross join public.roles
where e.employee_code = 'EMP-0010'
  and e.auth_user_id is not null
  and roles.code = 'leave_field_approver'
on conflict (user_id, role_id) do nothing;

create or replace function app_private.leave_is_field_designation(p_designation text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(coalesce(p_designation, ''))) in (
    'driver',
    'helper',
    'sales executive',
    'store keeper'
  );
$$;

create or replace function app_private.leave_field_approver()
returns public.employees
language sql
stable
security definer
set search_path = ''
as $$
  select e.*
  from public.employees e
  where e.employee_code = 'EMP-0010'
    and e.status = 'active'
  limit 1;
$$;

create or replace function app_private.leave_actor_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles
    join public.roles on roles.id = user_roles.role_id
    join public.profiles on profiles.id = user_roles.user_id
    where user_roles.user_id = auth.uid()
      and roles.code = 'admin'
      and profiles.is_active
  );
$$;

create or replace function app_private.leave_approver_payload(p_employee_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  emp public.employees;
  approver public.employees;
begin
  select * into emp from public.employees where id = p_employee_id;
  if emp.id is null then
    return null;
  end if;

  if app_private.leave_is_field_designation(emp.designation) then
    approver := app_private.leave_field_approver();
    return jsonb_build_object(
      'route', 'field',
      'name', coalesce(approver.full_name, 'Rani Maijo'),
      'employee_id', approver.id,
      'employee_code', approver.employee_code
    );
  end if;

  return jsonb_build_object(
    'route', 'admin',
    'name', 'Admin',
    'employee_id', null,
    'employee_code', null
  );
end;
$$;

create or replace function public.leave_get_employee_approver(p_employee_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target uuid := p_employee_id;
  my_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not (
    app_private.has_permission('leave.read')
    or app_private.has_permission('employees.read')
  ) then
    raise exception 'Not allowed to read the leave approver' using errcode = '42501';
  end if;

  select public.leave_get_my_employee_id() into my_id;
  if target is null then
    target := my_id;
  end if;
  if target is null then
    return null;
  end if;

  if target is distinct from my_id
    and not app_private.has_permission('employees.read')
    and not app_private.has_permission('leave.manage')
  then
    raise exception 'Not allowed to read another employee leave approver' using errcode = '42501';
  end if;

  return app_private.leave_approver_payload(target);
end;
$$;

create or replace function public.leave_can_review()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  my_id uuid;
  approver public.employees;
begin
  if auth.uid() is null then
    return false;
  end if;
  if app_private.leave_actor_is_admin() then
    return true;
  end if;
  select public.leave_get_my_employee_id() into my_id;
  approver := app_private.leave_field_approver();
  return my_id is not null and approver.id is not null and my_id = approver.id;
end;
$$;

create or replace function public.leave_list_review_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  my_id uuid;
  field_approver boolean := false;
  admin_actor boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  admin_actor := app_private.leave_actor_is_admin();
  select public.leave_get_my_employee_id() into my_id;
  field_approver := my_id is not null
    and my_id = (app_private.leave_field_approver()).id;

  if not admin_actor and not field_approver then
    raise exception 'Not allowed to review leave' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(row_json order by row_json ->> 'created_at' desc)
    from (
      select jsonb_build_object(
        'id', a.id,
        'employee_id', a.employee_id,
        'employee_name', e.full_name,
        'employee_code', e.employee_code,
        'designation', e.designation,
        'from_date', a.from_date,
        'to_date', a.to_date,
        'days', a.days,
        'reason', a.reason,
        'status', a.status,
        'created_at', a.created_at,
        'approver_name', app_private.leave_approver_payload(e.id) ->> 'name'
      ) as row_json
      from public.leave_applications a
      join public.employees e on e.id = a.employee_id
      where a.status = 'pending'
        and a.employee_id is distinct from my_id
        and (
          (field_approver and app_private.leave_is_field_designation(e.designation))
          or (admin_actor and not app_private.leave_is_field_designation(e.designation))
        )
    ) queued
  ), '[]'::jsonb);
end;
$$;

create or replace function public.leave_decide(
  p_application_id uuid,
  p_decision text,
  p_note text default ''
)
returns public.leave_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  application public.leave_applications;
  emp public.employees;
  my_id uuid;
  field_approver boolean := false;
  admin_actor boolean := false;
  decision text := lower(btrim(coalesce(p_decision, '')));
  balance public.leave_balances;
  leave_year integer;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected' using errcode = '22023';
  end if;

  select * into application
  from public.leave_applications
  where id = p_application_id
  for update;

  if application.id is null then
    raise exception 'Leave application not found' using errcode = 'P0002';
  end if;
  if application.status <> 'pending' then
    raise exception 'Only pending leave can be reviewed' using errcode = 'P0001';
  end if;

  select * into emp from public.employees where id = application.employee_id;
  select public.leave_get_my_employee_id() into my_id;
  if my_id is not null and my_id = application.employee_id then
    raise exception 'You cannot review your own leave' using errcode = '42501';
  end if;

  admin_actor := app_private.leave_actor_is_admin();
  field_approver := my_id is not null
    and my_id = (app_private.leave_field_approver()).id;

  if app_private.leave_is_field_designation(emp.designation) then
    if not field_approver then
      raise exception 'This leave is approved by Rani Maijo' using errcode = '42501';
    end if;
  elsif not admin_actor then
    raise exception 'This leave is approved by Admin' using errcode = '42501';
  end if;

  if decision = 'approved' then
    leave_year := extract(year from application.from_date)::integer;
    insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
    values (application.employee_id, leave_year, 'casual', 12, 0)
    on conflict (employee_id, year, leave_type) do nothing;

    select * into balance
    from public.leave_balances
    where employee_id = application.employee_id
      and year = leave_year
      and leave_type = 'casual'
    for update;

    if balance.used + application.days > balance.entitled then
      raise exception 'Not enough casual leave remaining' using errcode = 'P0001';
    end if;

    update public.leave_balances
    set
      used = used + application.days,
      updated_at = timezone('utc', now())
    where id = balance.id;
  end if;

  update public.leave_applications
  set
    status = decision,
    reviewed_by = auth.uid(),
    reviewed_at = timezone('utc', now()),
    review_note = coalesce(btrim(p_note), ''),
    updated_at = timezone('utc', now())
  where id = application.id
  returning * into application;

  return application;
end;
$$;

revoke all on function app_private.leave_is_field_designation(text)
  from public, anon, authenticated, service_role;
revoke all on function app_private.leave_field_approver()
  from public, anon, authenticated, service_role;
revoke all on function app_private.leave_actor_is_admin()
  from public, anon, authenticated, service_role;
revoke all on function app_private.leave_approver_payload(uuid)
  from public, anon, authenticated, service_role;

revoke all on function public.leave_get_employee_approver(uuid) from public, anon;
grant execute on function public.leave_get_employee_approver(uuid) to authenticated;

revoke all on function public.leave_can_review() from public, anon;
grant execute on function public.leave_can_review() to authenticated;

revoke all on function public.leave_list_review_queue() from public, anon;
grant execute on function public.leave_list_review_queue() to authenticated;

revoke all on function public.leave_decide(uuid, text, text) from public, anon;
grant execute on function public.leave_decide(uuid, text, text) to authenticated;

-- Help desk: every signed-in role can send a change or recommendation.
-- The Developer role keeps every Admin permission and is the only role that
-- can read and update the full inbox.

insert into public.roles (code, name, description)
values (
  'developer',
  'Developer',
  'Has every Admin feature and reviews help-desk changes and recommendations from every role.'
)
on conflict (code) do update
set
  name = excluded.name,
  description = excluded.description;

insert into public.permissions (code, description)
values (
  'helpdesk.manage',
  'Read every help-desk request and update its status or developer note.'
)
on conflict (code) do update
set description = excluded.description;

-- Developer starts with the same grants Admin has today.
insert into public.role_permissions (role_id, permission_id)
select developer.id, role_permissions.permission_id
from public.roles as developer
join public.roles as admin on admin.code = 'admin'
join public.role_permissions on role_permissions.role_id = admin.id
where developer.code = 'developer'
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'helpdesk.manage'
where roles.code = 'developer'
on conflict do nothing;

-- Later Admin grants stay on Developer. helpdesk.manage stays Developer-only.
create or replace function app_private.sync_developer_role_permissions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_id uuid;
  developer_id uuid;
  manage_id uuid;
begin
  select roles.id into admin_id from public.roles where roles.code = 'admin';
  select roles.id into developer_id from public.roles where roles.code = 'developer';
  select permissions.id into manage_id
  from public.permissions
  where permissions.code = 'helpdesk.manage';

  if admin_id is null or developer_id is null then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' and new.role_id = admin_id then
    insert into public.role_permissions (role_id, permission_id)
    values (developer_id, new.permission_id)
    on conflict do nothing;
  elsif tg_op = 'DELETE' and old.role_id = admin_id then
    delete from public.role_permissions
    where role_permissions.role_id = developer_id
      and role_permissions.permission_id = old.permission_id
      and (manage_id is null or role_permissions.permission_id <> manage_id);
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists sync_developer_role_permissions on public.role_permissions;
create trigger sync_developer_role_permissions
after insert or delete on public.role_permissions
for each row
execute function app_private.sync_developer_role_permissions();

-- Leave and payroll still gate some actions on the Admin role code.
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
      and roles.code in ('admin', 'developer')
      and profiles.is_active
  );
$$;

create or replace function app_private.payroll_actor_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and r.code in ('admin', 'developer')
  );
$$;

-- Deactivating an HR record must not lock out the Developer login, same as Admin.
create or replace function public.set_hr_employee_active(p_employee_id uuid, p_active boolean)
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

  -- Inactive HR staff cannot keep using the app. Admin and Developer logins stay on.
  if linked_user is not null then
    select exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = linked_user
        and roles.code in ('admin', 'developer')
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

create table if not exists public.helpdesk_requests (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete restrict,
  sender_name text not null,
  sender_email text,
  sender_roles text[] not null default '{}',
  kind text not null,
  subject text not null,
  body text not null,
  status text not null default 'open',
  developer_note text,
  updated_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint helpdesk_requests_kind_check check (kind in ('change', 'recommendation')),
  constraint helpdesk_requests_status_check check (status in ('open', 'in_progress', 'done')),
  constraint helpdesk_requests_subject_len check (char_length(btrim(subject)) between 3 and 160),
  constraint helpdesk_requests_body_len check (char_length(btrim(body)) between 8 and 4000),
  constraint helpdesk_requests_note_len check (
    developer_note is null or char_length(developer_note) <= 2000
  )
);

create index if not exists helpdesk_requests_created_idx
  on public.helpdesk_requests (created_at desc);
create index if not exists helpdesk_requests_sender_idx
  on public.helpdesk_requests (created_by, created_at desc);
create index if not exists helpdesk_requests_open_idx
  on public.helpdesk_requests (status)
  where status in ('open', 'in_progress');

alter table public.helpdesk_requests enable row level security;
revoke all on table public.helpdesk_requests from public, anon, authenticated;

comment on table public.helpdesk_requests is
  'Changes and recommendations sent from any signed-in role to the Developer role. Direct table access is closed; RPCs own reads and writes.';

create or replace function app_private.require_active_helpdesk_actor()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into actor
  from public.profiles
  where profiles.id = auth.uid()
    and profiles.is_active;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return actor;
end;
$$;

create or replace function app_private.helpdesk_request_json(request public.helpdesk_requests)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', request.id,
    'created_by', request.created_by,
    'sender_name', request.sender_name,
    'sender_email', request.sender_email,
    'sender_roles', to_jsonb(request.sender_roles),
    'kind', request.kind,
    'subject', request.subject,
    'body', request.body,
    'status', request.status,
    'developer_note', request.developer_note,
    'created_at', request.created_at,
    'updated_at', request.updated_at
  );
$$;

create or replace function public.submit_helpdesk_request(
  request_kind text,
  request_subject text,
  request_body text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor public.profiles;
  role_codes text[];
  saved public.helpdesk_requests;
begin
  actor := app_private.require_active_helpdesk_actor();

  if request_kind is null or request_kind not in ('change', 'recommendation') then
    raise exception 'choose change or recommendation' using errcode = '23514';
  end if;
  if request_subject is null or char_length(btrim(request_subject)) not between 3 and 160 then
    raise exception 'enter a subject between 3 and 160 characters' using errcode = '23514';
  end if;
  if request_body is null or char_length(btrim(request_body)) not between 8 and 4000 then
    raise exception 'enter the details between 8 and 4000 characters' using errcode = '23514';
  end if;

  select coalesce(array_agg(roles.code order by roles.code), '{}')
  into role_codes
  from public.user_roles
  join public.roles on roles.id = user_roles.role_id
  where user_roles.user_id = actor.id;

  insert into public.helpdesk_requests (
    created_by,
    sender_name,
    sender_email,
    sender_roles,
    kind,
    subject,
    body
  )
  values (
    actor.id,
    actor.full_name,
    actor.email,
    role_codes,
    request_kind,
    btrim(request_subject),
    btrim(request_body)
  )
  returning * into saved;

  return app_private.helpdesk_request_json(saved);
end;
$$;

create or replace function public.list_my_helpdesk_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor public.profiles;
begin
  actor := app_private.require_active_helpdesk_actor();

  return coalesce(
    (
      select jsonb_agg(app_private.helpdesk_request_json(helpdesk_requests) order by helpdesk_requests.created_at desc)
      from public.helpdesk_requests
      where helpdesk_requests.created_by = actor.id
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.list_helpdesk_inbox()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_active_helpdesk_actor();
  if not app_private.has_permission('helpdesk.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(app_private.helpdesk_request_json(helpdesk_requests) order by helpdesk_requests.created_at desc)
      from public.helpdesk_requests
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.count_open_helpdesk_requests()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  open_count integer;
begin
  perform app_private.require_active_helpdesk_actor();
  if not app_private.has_permission('helpdesk.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select count(*)::integer
  into open_count
  from public.helpdesk_requests
  where helpdesk_requests.status in ('open', 'in_progress');

  return open_count;
end;
$$;

create or replace function public.update_helpdesk_request(
  request_id uuid,
  request_status text,
  request_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor public.profiles;
  saved public.helpdesk_requests;
  note text;
begin
  actor := app_private.require_active_helpdesk_actor();
  if not app_private.has_permission('helpdesk.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if request_status is null or request_status not in ('open', 'in_progress', 'done') then
    raise exception 'choose open, in progress, or done' using errcode = '23514';
  end if;

  note := nullif(btrim(coalesce(request_note, '')), '');
  if note is not null and char_length(note) > 2000 then
    raise exception 'keep the developer note within 2000 characters' using errcode = '23514';
  end if;

  update public.helpdesk_requests
  set
    status = request_status,
    developer_note = note,
    updated_by = actor.id,
    updated_at = pg_catalog.clock_timestamp()
  where helpdesk_requests.id = request_id
  returning * into saved;

  if not found then
    raise exception 'help desk request not found' using errcode = '23514';
  end if;

  return app_private.helpdesk_request_json(saved);
end;
$$;

revoke all on function app_private.sync_developer_role_permissions() from public, anon, authenticated;
revoke all on function app_private.require_active_helpdesk_actor() from public, anon, authenticated;
revoke all on function app_private.helpdesk_request_json(public.helpdesk_requests) from public, anon, authenticated;

revoke all on function public.submit_helpdesk_request(text, text, text) from public, anon, service_role;
revoke all on function public.list_my_helpdesk_requests() from public, anon, service_role;
revoke all on function public.list_helpdesk_inbox() from public, anon, service_role;
revoke all on function public.count_open_helpdesk_requests() from public, anon, service_role;
revoke all on function public.update_helpdesk_request(uuid, text, text) from public, anon, service_role;

grant execute on function public.submit_helpdesk_request(text, text, text) to authenticated;
grant execute on function public.list_my_helpdesk_requests() to authenticated;
grant execute on function public.list_helpdesk_inbox() to authenticated;
grant execute on function public.count_open_helpdesk_requests() to authenticated;
grant execute on function public.update_helpdesk_request(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';

-- Users & role directory: edit contact fields and prepare permanent deletion.
-- Does not flip operational flags. Does not invent Auth sessions.

-- ---------------------------------------------------------------------------
-- 1. Update name / phone / email on another employee (profiles only)
-- ---------------------------------------------------------------------------

create or replace function public.update_employee_directory_profile(
  target_user uuid,
  next_full_name text,
  next_phone text,
  next_email text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_name text := btrim(coalesce(next_full_name, ''));
  cleaned_phone text := btrim(coalesce(next_phone, ''));
  cleaned_email text := lower(btrim(coalesce(next_email, '')));
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_user = auth.uid() then
    raise exception 'you cannot administer your own profile' using errcode = '42501';
  end if;

  if char_length(cleaned_name) < 1 or char_length(cleaned_name) > 160 then
    raise exception 'enter the employee name' using errcode = '23514';
  end if;

  if char_length(cleaned_phone) < 7
    or char_length(cleaned_phone) > 24
    or cleaned_phone is distinct from btrim(cleaned_phone)
  then
    raise exception 'enter a phone number' using errcode = '23514';
  end if;

  if cleaned_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'enter a valid email address' using errcode = '23514';
  end if;

  update public.profiles
  set
    full_name = cleaned_name,
    phone_number = cleaned_phone,
    email = cleaned_email
  where profiles.id = target_user;

  if not found then
    raise exception 'employee profile not found' using errcode = '42501';
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'update_employee_directory_profile',
    'profiles',
    target_user,
    jsonb_build_object('email', cleaned_email)
  );
end;
$$;

comment on function public.update_employee_directory_profile(uuid, text, text, text) is
  'Admin updates another employee name, phone, and email on profiles. Auth email sync is handled by the update-employee Edge Function.';

revoke all on function public.update_employee_directory_profile(uuid, text, text, text)
  from public, anon, service_role;
grant execute on function public.update_employee_directory_profile(uuid, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Replace all roles with a single assignable role
-- ---------------------------------------------------------------------------

create or replace function public.replace_user_role(
  target_user uuid,
  role_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned text := lower(btrim(coalesce(role_code, '')));
  selected_role uuid;
  prior record;
begin
  if auth.uid() is null or not app_private.has_permission('roles.assign') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_user = auth.uid() then
    raise exception 'you cannot change your own roles' using errcode = '42501';
  end if;

  if cleaned in ('damage_verifier', 'statutory_verifier') or cleaned !~ '^[a-z0-9_]+$' then
    raise exception 'unknown role' using errcode = '42501';
  end if;

  select roles.id
  into selected_role
  from public.roles
  where roles.code = cleaned;

  if selected_role is null then
    raise exception 'unknown role' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where profiles.id = target_user) then
    raise exception 'employee profile not found' using errcode = '42501';
  end if;

  -- Drop every current membership, then grant the chosen role once.
  for prior in
    select user_roles.role_id, roles.code
    from public.user_roles
    join public.roles on roles.id = user_roles.role_id
    where user_roles.user_id = target_user
  loop
    delete from public.user_roles
    where user_roles.user_id = target_user
      and user_roles.role_id = prior.role_id;

    perform app_private.write_audit(
      auth.uid(),
      'revoke_user_role',
      'user_roles',
      target_user,
      jsonb_build_object('role', prior.code)
    );
  end loop;

  insert into public.user_roles (user_id, role_id)
  values (target_user, selected_role)
  on conflict do nothing;

  perform app_private.write_audit(
    auth.uid(),
    'assign_user_role',
    'user_roles',
    target_user,
    jsonb_build_object('role', cleaned)
  );
end;
$$;

comment on function public.replace_user_role(uuid, text) is
  'Revoke every role on the target user, then assign exactly one catalog role. Hidden verifier roles stay unassignable.';

revoke all on function public.replace_user_role(uuid, text)
  from public, anon, service_role;
grant execute on function public.replace_user_role(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Clear assignment rows before Auth hard-delete
-- ---------------------------------------------------------------------------

create or replace function public.prepare_employee_deletion(target_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_role uuid;
  remaining_admins integer;
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_user = auth.uid() then
    raise exception 'you cannot delete your own account' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where profiles.id = target_user) then
    raise exception 'employee profile not found' using errcode = '42501';
  end if;

  select roles.id into admin_role from public.roles where roles.code = 'admin';

  -- Keep at least one Admin able to sign in.
  if admin_role is not null
    and exists (
      select 1
      from public.user_roles
      where user_roles.user_id = target_user
        and user_roles.role_id = admin_role
    )
  then
    select count(*)::integer
    into remaining_admins
    from public.user_roles
    join public.profiles on profiles.id = user_roles.user_id
    where user_roles.role_id = admin_role
      and user_roles.user_id is distinct from target_user
      and profiles.is_active;

    if remaining_admins < 1 then
      raise exception 'cannot delete the last active admin'
        using errcode = '23514';
    end if;
  end if;

  -- Shop assignments use ON DELETE RESTRICT; clear active and historical rows.
  delete from public.shop_salesperson_assignments
  where shop_salesperson_assignments.salesperson_id = target_user;

  delete from public.user_branch_assignments
  where user_branch_assignments.user_id = target_user;

  delete from public.user_roles
  where user_roles.user_id = target_user;

  perform app_private.write_audit(
    auth.uid(),
    'prepare_employee_deletion',
    'profiles',
    target_user,
    '{}'::jsonb
  );
end;
$$;

comment on function public.prepare_employee_deletion(uuid) is
  'Clears role, godown, and shop assignments before Auth deleteUser. Fails closed for self-delete and last active admin.';

revoke all on function public.prepare_employee_deletion(uuid)
  from public, anon, service_role;
grant execute on function public.prepare_employee_deletion(uuid)
  to authenticated;

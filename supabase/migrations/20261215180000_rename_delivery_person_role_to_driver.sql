-- Swap auth role delivery_person → driver for order-to-delivery ops.
-- Domain columns (delivery_person_id on notes/runs) stay; only the user role changes.

-- 1) Catalog rename
update public.roles
set
  code = 'driver',
  name = 'Driver'
where code = 'delivery_person';

update public.permissions
set
  code = 'driver.godowns.all',
  description =
    'Work across every active godown for authorized Driver actions. Does not grant damage.record, Admin, employee administration, or warehouse stock mutations.'
where code = 'delivery_person.godowns.all';

-- 2) Eligibility helper used by list_delivery_persons / scheduling
create or replace function app_private.is_eligible_delivery_person(target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    target_user is not null
    and exists (
      select 1 from public.profiles
      where profiles.id = target_user and profiles.is_active
    )
    and exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = target_user and roles.code = 'driver'
    );
$$;

comment on function app_private.is_eligible_delivery_person(uuid) is
  'True when the user is an active Driver (formerly delivery_person). Name kept for call-site stability.';

-- 3) Company-wide godown scope
create or replace function app_private.can_work_at_branch(target_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select app_private.has_permission('branches.access_all'))
    or (
      (
        (select app_private.has_permission('accounts.godowns.all'))
        or (select app_private.has_permission('godown_manager.godowns.all'))
        or (select app_private.has_permission('store_keeper.godowns.all'))
        or (select app_private.has_permission('driver.godowns.all'))
        or (select app_private.has_permission('office_manager.godowns.all'))
      )
      and exists (
        select 1
        from public.branches
        where branches.id = target_branch
          and branches.is_active
      )
    )
    or exists (
      select 1
      from public.user_branch_assignments
      join public.branches on branches.id = user_branch_assignments.branch_id
      where user_branch_assignments.user_id = (select auth.uid())
        and user_branch_assignments.branch_id = target_branch
        and branches.is_active
    );
$$;

comment on function app_private.can_work_at_branch(uuid) is
  'Site scope only. Admin access_all includes inactive godowns. Accounts, Godown Manager, Store Keeper, Driver, and Office Manager godowns.all are every active godown. Callers must still assert the action permission.';

create or replace function app_private.can_complete_consumed_delivery_at_branch(target_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    app_private.has_permission('branches.access_all')
    or (
      app_private.has_permission('driver.godowns.all')
      and exists (
        select 1
        from public.branches
        where branches.id = target_branch
          and branches.is_active
      )
    )
    or exists (
      select 1
      from public.user_branch_assignments
      where user_branch_assignments.user_id = auth.uid()
        and user_branch_assignments.branch_id = target_branch
    );
$$;

comment on function app_private.can_complete_consumed_delivery_at_branch(uuid) is
  'Consumed-delivery site scope. Admin access_all, Driver godowns.all on active godowns, or an explicit branch assignment. Action permissions remain separate.';

-- 4) Dispatch assignee picker
create or replace function public.list_dispatch_assignees(target_branch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_dispatch_assigner(target_branch);

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', profiles.id,
      'full_name', profiles.full_name
    ) order by profiles.full_name, profiles.id)
    from public.profiles
    where profiles.is_active
      and exists (
        select 1
        from public.user_roles
        join public.roles on roles.id = user_roles.role_id
        where user_roles.user_id = profiles.id
          and roles.code = 'driver'
      )
      and (
        exists (
          select 1
          from public.user_branch_assignments
          where user_branch_assignments.user_id = profiles.id
            and user_branch_assignments.branch_id = target_branch
        )
        or exists (
          select 1
          from public.user_roles
          join public.role_permissions
            on role_permissions.role_id = user_roles.role_id
          join public.permissions
            on permissions.id = role_permissions.permission_id
          where user_roles.user_id = profiles.id
            and permissions.code in ('branches.access_all', 'driver.godowns.all')
        )
      )
  ), '[]'::jsonb);
end;
$$;

-- 5) Dispatch assign RPC still hard-codes the old role / permission codes
do $patch$
declare
  def text;
begin
  select pg_get_functiondef(p.oid)
  into def
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'assign_dispatch_delivery'
  limit 1;

  if def is null then
    raise exception 'assign_dispatch_delivery not found';
  end if;

  -- roles.code = 'delivery_person' and delivery_person.godowns.all → driver
  def := replace(def, 'delivery_person', 'driver');
  execute def;
end;
$patch$;

-- 6) Convert the Delivery Person UAT login into the Driver test account
update auth.users
set
  email = 'testdriver@gmail.com',
  raw_user_meta_data =
    coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object(
      'full_name', 'Test Driver',
      'phone_number', coalesce(raw_user_meta_data->>'phone_number', '9999990001')
    ),
  updated_at = timezone('utc', now())
where email = 'testdeliveryperson@gmail.com';

update auth.identities
set
  identity_data =
    coalesce(identity_data, '{}'::jsonb)
    || jsonb_build_object('email', 'testdriver@gmail.com', 'email_verified', true),
  provider_id = 'testdriver@gmail.com',
  updated_at = timezone('utc', now())
where provider = 'email'
  and user_id = (
    select id from auth.users where email = 'testdriver@gmail.com' limit 1
  );

update public.profiles
set
  email = 'testdriver@gmail.com',
  full_name = 'Test Driver',
  updated_at = timezone('utc', now())
where email = 'testdeliveryperson@gmail.com'
   or id = (select id from auth.users where email = 'testdriver@gmail.com' limit 1);

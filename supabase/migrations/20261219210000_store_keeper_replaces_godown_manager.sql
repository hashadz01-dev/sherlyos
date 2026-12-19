-- Store Keeper takes every Godown Manager duty. The Godown Manager role is removed.
-- Company-wide godown access stays on store_keeper.godowns.all, which Store Keepers already hold.

-- 1) Give Store Keeper the operational grants that belonged to Godown Manager.
-- godown_manager.godowns.all is not copied: Store Keeper already has store_keeper.godowns.all.
insert into public.role_permissions (role_id, permission_id)
select store_keeper.id, role_permissions.permission_id
from public.roles as store_keeper
join public.roles as godown_manager
  on godown_manager.code = 'godown_manager'
join public.role_permissions
  on role_permissions.role_id = godown_manager.id
join public.permissions
  on permissions.id = role_permissions.permission_id
where store_keeper.code = 'store_keeper'
  and permissions.code <> 'godown_manager.godowns.all'
on conflict (role_id, permission_id) do nothing;

-- 2) Anyone who held Godown Manager becomes a Store Keeper, then the old assignment is removed.
insert into public.user_roles (user_id, role_id, assigned_by)
select user_roles.user_id, store_keeper.id, user_roles.assigned_by
from public.user_roles
join public.roles as godown_manager
  on godown_manager.id = user_roles.role_id
 and godown_manager.code = 'godown_manager'
join public.roles as store_keeper
  on store_keeper.code = 'store_keeper'
on conflict (user_id, role_id) do nothing;

delete from public.user_roles
using public.roles
where roles.id = user_roles.role_id
  and roles.code = 'godown_manager';

update public.pc_tickets
set requester_role_code = 'store_keeper'
where requester_role_code = 'godown_manager';

-- 3) Packing assignees are Store Keepers. The old rule excluded anyone who also held Godown Manager.
create or replace function app_private.is_eligible_packing_assignee(target_user uuid, target_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    target_user is not null
    and target_branch is not null
    and exists (
      select 1 from public.profiles
      where profiles.id = target_user and profiles.is_active
    )
    and exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = target_user
        and roles.code = 'store_keeper'
    )
    and (
      exists (
        select 1 from public.user_branch_assignments
        where user_branch_assignments.user_id = target_user
          and user_branch_assignments.branch_id = target_branch
      )
      or exists (
        select 1
        from public.user_roles
        join public.role_permissions
          on role_permissions.role_id = user_roles.role_id
        join public.permissions
          on permissions.id = role_permissions.permission_id
        where user_roles.user_id = target_user
          and permissions.code = 'store_keeper.godowns.all'
      )
    );
$$;

comment on function app_private.is_eligible_packing_assignee(uuid, uuid) is
  'Active Store Keeper who can work the godown, by assignment or store_keeper.godowns.all.';

-- 4) Rewrite live role checks and operator messages. Packing eligibility is already rewritten.
do $patch$
declare
  rec record;
  def text;
begin
  for rec in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private')
      and p.prokind = 'f'
      and p.proname <> 'is_eligible_packing_assignee'
      and (
        pg_get_functiondef(p.oid) ~* 'godown[_ ]manager'
        or pg_get_functiondef(p.oid) like '%Godown Manager%'
      )
  loop
    def := pg_get_functiondef(rec.oid);
    -- Keep the permission token intact until the company-wide check is rewritten below.
    def := replace(def, 'godown_manager.godowns.all', '__SK_GODOWNS__');
    def := replace(def, '''godown_manager''', '''store_keeper''');
    def := replace(def, 'Godown Managers', 'Store Keepers');
    def := replace(def, 'Godown Manager', 'Store Keeper');
    def := replace(def, 'godown managers', 'store keepers');
    def := replace(def, 'godown manager', 'store keeper');
    def := replace(def, '__SK_GODOWNS__', 'godown_manager.godowns.all');
    execute def;
  end loop;
end;
$patch$;

-- 5) Company-wide godown scope no longer names the removed role.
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
  'Site scope only. Admin access_all includes inactive godowns. Accounts, Store Keeper, Driver, and Office Manager godowns.all are every active godown. Callers must still assert the action permission.';

-- Keep the live branches policy, including its existing driver permission spelling, and drop only the removed role grant.
drop policy if exists branches_select_assigned_or_all on public.branches;
create policy branches_select_assigned_or_all
on public.branches
for select
to authenticated
using (
  (select app_private.has_permission('branches.access_all'))
  or (select app_private.has_permission('employees.read'))
  or (
    (
      (select app_private.has_permission('accounts.godowns.all'))
      or (select app_private.has_permission('store_keeper.godowns.all'))
      or (select app_private.has_permission('delivery_person.godowns.all'))
      or (select app_private.has_permission('office_manager.godowns.all'))
    )
    and is_active
  )
  or exists (
    select 1
    from public.user_branch_assignments
    where user_branch_assignments.user_id = (select auth.uid())
      and user_branch_assignments.branch_id = branches.id
  )
);

-- 6) Operator comments that still name the old role.
do $comments$
declare
  rec record;
  note text;
begin
  for rec in
    select p.oid, obj_description(p.oid, 'pg_proc') as note
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private')
      and (
        obj_description(p.oid, 'pg_proc') ilike '%godown manager%'
        or obj_description(p.oid, 'pg_proc') ilike '%godown_manager%'
      )
  loop
    note := rec.note;
    note := replace(note, 'Godown Managers', 'Store Keepers');
    note := replace(note, 'Godown Manager', 'Store Keeper');
    note := replace(note, 'godown managers', 'store keepers');
    note := replace(note, 'godown manager', 'store keeper');
    note := replace(note, 'godown_manager.godowns.all', 'store_keeper.godowns.all');
    note := replace(note, 'godown_manager', 'store_keeper');
    execute format('comment on function %s is %L', rec.oid::regprocedure, note);
  end loop;
end;
$comments$;

-- 7) Remove the role and the permission that only that role held.
delete from public.role_permissions
using public.roles
where roles.id = role_permissions.role_id
  and roles.code = 'godown_manager';

delete from public.roles
where code = 'godown_manager';

delete from public.role_permissions
using public.permissions
where permissions.id = role_permissions.permission_id
  and permissions.code = 'godown_manager.godowns.all';

delete from public.permissions
where code = 'godown_manager.godowns.all';

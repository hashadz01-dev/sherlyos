-- Drivers hold driver.godowns.all after the role rename.
-- The branches read policy still checked the retired delivery_person.godowns.all
-- code, so a transit damage report could not list any godown.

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
      or (select app_private.has_permission('driver.godowns.all'))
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

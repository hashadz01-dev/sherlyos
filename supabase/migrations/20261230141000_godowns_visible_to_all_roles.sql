-- Every signed-in role can open the Godowns sidebar and read the warehouse map.
-- Creating, activating, and editing locations stay on the existing manage permissions.
-- Stock quantities stay behind the stock readers; this only opens the site list and layout.

drop policy if exists branches_select_assigned_or_all on public.branches;
create policy branches_select_assigned_or_all
on public.branches
for select
to authenticated
using (
  (select app_private.has_permission('branches.access_all'))
  or (select app_private.has_permission('employees.read'))
  -- Active godowns are visible to every signed-in role so the Godowns map can open.
  or is_active
  or exists (
    select 1
    from public.user_branch_assignments
    where user_branch_assignments.user_id = (select auth.uid())
      and user_branch_assignments.branch_id = branches.id
  )
);

-- Zone and crate reads follow the godown the caller can already see.
-- locations.read still gates the Locations master editor.
drop policy if exists zones_select_readers on public.zones;
create policy zones_select_readers
on public.zones
for select
to authenticated
using (
  exists (
    select 1
    from public.branches
    where branches.id = zones.branch_id
  )
);

drop policy if exists crates_select_readers on public.crates;
create policy crates_select_readers
on public.crates
for select
to authenticated
using (
  exists (
    select 1
    from public.zones
    where zones.id = crates.zone_id
  )
);

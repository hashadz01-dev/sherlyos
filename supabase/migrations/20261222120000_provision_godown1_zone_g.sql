-- Zone G on the milk godown floor plan. Storage only, eight empty crates.
-- Other godowns, existing zones, and stock rows are left unchanged.

insert into public.zones (branch_id, code, name, location_role)
select branches.id, 'G', 'Zone G', 'storage'
from public.branches
where branches.code = 'gd_1'
  and not exists (
    select 1
    from public.zones existing
    where existing.branch_id = branches.id
      and lower(existing.code) = 'g'
  );

insert into public.crates (zone_id, code, name, location_role, capacity_cases)
select
  zones.id,
  'G-' || lpad(slot.n::text, 2, '0'),
  'Crate ' || lpad(slot.n::text, 2, '0'),
  'storage',
  50
from public.zones
join public.branches on branches.id = zones.branch_id
cross join (
  values (1), (2), (3), (4), (5), (6), (7), (8)
) as slot(n)
where branches.code = 'gd_1'
  and lower(zones.code) = 'g'
  and zones.location_role = 'storage'
  and not exists (
    select 1
    from public.crates existing
    where existing.zone_id = zones.id
      and lower(existing.code) = lower('G-' || lpad(slot.n::text, 2, '0'))
  );

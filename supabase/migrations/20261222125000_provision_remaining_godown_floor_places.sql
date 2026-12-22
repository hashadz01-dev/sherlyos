-- Give Godown 2-7 the same floor places as Godown 1: Zone G, rack R,
-- and crates 05-08 on A, B, C, E and F. Zone D stays at four crates.
-- Existing stock stays on crates 01-04. Damage intake still uses F-01..F-04.

insert into public.zones (branch_id, code, name, location_role)
select branches.id, 'G', 'Zone G', 'storage'
from public.branches
where branches.code in ('gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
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
cross join (values (1), (2), (3), (4), (5), (6), (7), (8)) as slot(n)
where branches.code in ('gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
  and lower(zones.code) = 'g'
  and zones.location_role = 'storage'
  and not exists (
    select 1
    from public.crates existing
    where existing.zone_id = zones.id
      and lower(existing.code) = lower('G-' || lpad(slot.n::text, 2, '0'))
  );

insert into public.crates (zone_id, code, name, location_role, capacity_cases)
select
  zones.id,
  zones.code || '-' || lpad(slot.n::text, 2, '0'),
  'Crate ' || lpad(slot.n::text, 2, '0'),
  'storage',
  50
from public.zones
join public.branches on branches.id = zones.branch_id
cross join (values (5), (6), (7), (8)) as slot(n)
where branches.code in ('gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
  and lower(zones.code) in ('a', 'b', 'c', 'e')
  and zones.location_role = 'storage'
  and zones.is_active
  and not exists (
    select 1
    from public.crates existing
    where existing.zone_id = zones.id
      and lower(existing.code) = lower(zones.code || '-' || lpad(slot.n::text, 2, '0'))
  );

do $provision$
begin
  perform app_private.enable_trusted_guc('app.quarantine_location_write');

  insert into public.crates (
    zone_id, code, name, description, location_role, capacity_cases
  )
  select
    zones.id,
    'F-' || lpad(slot.n::text, 2, '0'),
    'Crate ' || lpad(slot.n::text, 2, '0'),
    'Operational quarantine crate. Not available for normal picking.',
    'quarantine',
    50
  from public.zones
  join public.branches on branches.id = zones.branch_id
  cross join (values (5), (6), (7), (8)) as slot(n)
  where branches.code in ('gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
    and lower(zones.code) = 'f'
    and zones.location_role = 'quarantine'
    and zones.is_active
    and not exists (
      select 1
      from public.crates existing
      where existing.zone_id = zones.id
        and lower(existing.code) = lower('F-' || lpad(slot.n::text, 2, '0'))
    );
end;
$provision$;

insert into public.zones (branch_id, code, name, location_role)
select branches.id, 'R', 'Rack', 'storage'
from public.branches
where branches.code in ('gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
  and not exists (
    select 1
    from public.zones existing
    where existing.branch_id = branches.id
      and lower(existing.code) = 'r'
  );

insert into public.crates (zone_id, code, name, location_role, capacity_cases)
select
  zones.id,
  'R-' || shelf.bay || shelf.level::text,
  'Shelf ' || shelf.bay || shelf.level::text,
  'storage',
  50
from public.zones
join public.branches on branches.id = zones.branch_id
cross join (
  values
    ('A', 1), ('A', 2), ('A', 3), ('A', 4),
    ('B', 1), ('B', 2), ('B', 3), ('B', 4),
    ('C', 1), ('C', 2), ('C', 3), ('C', 4),
    ('D', 1), ('D', 2), ('D', 3), ('D', 4)
) as shelf(bay, level)
where branches.code in ('gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
  and lower(zones.code) = 'r'
  and zones.location_role = 'storage'
  and not exists (
    select 1
    from public.crates existing
    where existing.zone_id = zones.id
      and lower(existing.code) = lower('R-' || shelf.bay || shelf.level::text)
  );

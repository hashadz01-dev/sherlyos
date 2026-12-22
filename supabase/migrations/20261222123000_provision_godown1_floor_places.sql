-- Finish the Godown 1 floor plan: crates 05-08 on A, B, C, E and F, plus rack R.
-- Zone D stays at four crates. Zone G already has eight. Stock rows are untouched.
-- Damage intake still uses F-01..F-04. The extra F crates are floor places only.

-- F-05..F-08 are quarantine crates on the milk-godown plan, so the old F-01..F-04
-- allowlist has to include them before those rows can be inserted.
alter table public.crates
  drop constraint if exists crates_quarantine_code_allowlist;
alter table public.crates
  add constraint crates_quarantine_code_allowlist
  check (
    location_role <> 'quarantine'
    or lower(code) in (
      'f-01', 'f-02', 'f-03', 'f-04',
      'f-05', 'f-06', 'f-07', 'f-08',
      'qrn-01'
    )
  );

create or replace function app_private.guard_quarantine_crate_parent()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  parent_code text;
  parent_role text;
begin
  if new.location_role is distinct from 'quarantine' then
    return new;
  end if;

  select lower(zones.code), zones.location_role
  into parent_code, parent_role
  from public.zones
  where zones.id = new.zone_id;

  if parent_role is distinct from 'quarantine' then
    raise exception 'a quarantine crate requires a quarantine zone'
      using errcode = '23514';
  end if;

  if lower(new.code) = 'qrn-01' and parent_code is distinct from 'qrn' then
    raise exception 'QRN-01 can belong only to the legacy QRN zone'
      using errcode = '23514';
  end if;

  if lower(new.code) in (
    'f-01', 'f-02', 'f-03', 'f-04',
    'f-05', 'f-06', 'f-07', 'f-08'
  )
    and parent_code is distinct from 'f'
  then
    raise exception 'F crates can belong only to Zone F'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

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
where branches.code = 'gd_1'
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
  where branches.code = 'gd_1'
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
where branches.code = 'gd_1'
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
where branches.code = 'gd_1'
  and lower(zones.code) = 'r'
  and zones.location_role = 'storage'
  and not exists (
    select 1
    from public.crates existing
    where existing.zone_id = zones.id
      and lower(existing.code) = lower('R-' || shelf.bay || shelf.level::text)
  );

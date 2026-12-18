-- Vehicle payload capacity guards. Rolls back.
-- Run only against an isolated local database after the payload migration is applied.
-- Does not touch stock writers, dispatch quantities, or inventory.

begin;

do $$
declare
  vehicle_count integer;
  dummy_left integer;
  init_rows integer;
  combined numeric;
  result jsonb;
begin
  select count(*) into vehicle_count from public.vehicles;
  if vehicle_count < 11 then
    raise exception 'expected at least the 11 fleet vehicles, found %', vehicle_count;
  end if;

  select count(*) into dummy_left
  from public.vehicles
  where registration_normalized in (
    'kl43p0012','kl43f948','kl43k3458','kl43r5470','kl43r6725',
    'kl43n3241','kl43q1561','kl43t5764','kl43r1543','kl43p7981','kl43s7528'
  )
  and capacity_kg = 500
  and capacity_status is distinct from 'verified';

  -- After initialization these dummy 500 kg rows should be gone unless a later manual edit restored 500.
  if dummy_left > 0 then
    raise notice 'dummy 500 kg still present on % fleet rows (manual 500 is allowed)', dummy_left;
  end if;

  select count(*) into init_rows
  from public.vehicles
  where capacity_init_key = 'sherlys-fleet-payload-2026-12-18';

  select coalesce(sum(capacity_kg), 0) into combined
  from public.vehicles
  where registration_normalized in (
    'kl43p0012','kl43f948','kl43k3458','kl43r5470','kl43r6725',
    'kl43n3241','kl43q1561','kl43t5764','kl43r1543','kl43p7981','kl43s7528'
  );

  -- Rerun must be idempotent and must not create vehicles.
  result := public.initialize_sherlys_fleet_payloads();
  if (result ->> 'applied_count')::integer <> 0 then
    raise exception 'initializer rerun applied % rows', result ->> 'applied_count';
  end if;

  if (select count(*) from public.vehicles) <> vehicle_count then
    raise exception 'initializer created or deleted vehicles';
  end if;

  raise notice 'fleet vehicles %, initialized %, combined kg %', vehicle_count, init_rows, combined;
end;
$$;

rollback;

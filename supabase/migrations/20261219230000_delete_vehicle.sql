-- Vehicle Master can remove a fleet row that has no delivery history.
-- Capacity edits stay on the vehicle until that row is deleted.
-- Dispatch and route assignments still block the delete so old runs stay readable.

create or replace function app_private.guard_vehicle_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Direct table deletes stay revoked. public.delete_vehicle is the only delete path.
  return coalesce(new, old);
end;
$$;

create or replace function public.delete_vehicle(target_vehicle uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.vehicles%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected
  from public.vehicles
  where vehicles.id = target_vehicle
  for update;

  if not found then
    raise exception 'vehicle not found' using errcode = 'P0002';
  end if;

  perform app_private.assert_vehicle_manager(selected.branch_id);

  if exists (
    select 1
    from public.stock_dispatch_requests
    where stock_dispatch_requests.vehicle_id = selected.id
  ) or exists (
    select 1
    from public.stock_dispatch_assignments
    where stock_dispatch_assignments.vehicle_id = selected.id
  ) then
    raise exception 'This vehicle is used on deliveries and cannot be deleted'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.route_day_crew
    where route_day_crew.vehicle_id = selected.id
  ) then
    raise exception 'This vehicle is assigned on a delivery plan and cannot be deleted'
      using errcode = 'P0001';
  end if;

  delete from public.vehicle_capacity_events
  where vehicle_capacity_events.vehicle_id = selected.id;

  delete from public.vehicles
  where vehicles.id = selected.id;

  perform app_private.write_audit(
    auth.uid(),
    'delete_vehicle',
    'vehicles',
    selected.id,
    pg_catalog.jsonb_build_object(
      'registration_number', selected.registration_number,
      'display_name', selected.display_name
    )
  );
end;
$$;

revoke all on function public.delete_vehicle(uuid) from public, anon;
grant execute on function public.delete_vehicle(uuid) to authenticated;

comment on function public.delete_vehicle(uuid) is
  'Removes a vehicle that has no dispatch or route-plan history. Capacity events for that vehicle are removed with it.';

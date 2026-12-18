-- Fix live vehicle save. UPDATE assigned vehicle_type from the same-named
-- parameter, which PostgreSQL rejects as ambiguous. This keeps the current
-- RPC signatures so capacity edits can persist before the payload migration.

create or replace function public.update_vehicle(
  target_vehicle uuid,
  registration_number text,
  vehicle_type text,
  display_name text,
  capacity_cases integer,
  operational_notes text,
  capacity_kg numeric default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.vehicles%rowtype;
  cleaned_registration text := btrim(coalesce(registration_number, ''));
  normalized text;
  cleaned_type text;
  next_cases integer := capacity_cases;
  next_kg numeric := capacity_kg;
begin
  select * into selected from public.vehicles where vehicles.id = target_vehicle;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_vehicle_manager(selected.branch_id);
  if next_kg is not null and next_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);
  cleaned_type := app_private.clean_vehicle_type(update_vehicle.vehicle_type);

  update public.vehicles
  set
    registration_number = cleaned_registration,
    registration_normalized = normalized,
    vehicle_type = cleaned_type,
    display_name = app_private.clean_required_name(display_name),
    capacity_cases = next_cases,
    capacity_kg = next_kg,
    notes = app_private.clean_optional_text(operational_notes, 500),
    updated_by = auth.uid()
  where vehicles.id = target_vehicle;

  perform app_private.write_audit(
    auth.uid(), 'update_vehicle', 'vehicles', target_vehicle,
    pg_catalog.jsonb_build_object(
      'registration_normalized', normalized,
      'capacity_kg', next_kg
    )
  );
exception
  when unique_violation then
    raise exception 'an active vehicle with this registration already exists'
      using errcode = '23505';
end;
$$;

revoke all on function public.update_vehicle(uuid, text, text, text, integer, text, numeric)
  from public, anon;
grant execute on function public.update_vehicle(uuid, text, text, text, integer, text, numeric)
  to authenticated;

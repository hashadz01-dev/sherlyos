-- Dummy payload limits by vehicle model/type. Replace with real rated capacity later.
-- Existing null capacity_kg rows are backfilled; create_vehicle fills a default when omitted.

create or replace function app_private.dummy_vehicle_capacity_kg(p_vehicle_type text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case lower(btrim(coalesce(p_vehicle_type, '')))
    when 'truck' then 3000::numeric
    when 'van' then 800::numeric
    when 'two_wheeler' then 50::numeric
    when 'other' then 500::numeric
    else 500::numeric
  end;
$$;

revoke all on function app_private.dummy_vehicle_capacity_kg(text)
  from public, anon, authenticated, service_role;

comment on function app_private.dummy_vehicle_capacity_kg(text) is
  'Placeholder kg limits by vehicle type until real payload ratings are entered.';

-- Backfill only rows that still have no capacity set.
update public.vehicles
set capacity_kg = app_private.dummy_vehicle_capacity_kg(vehicle_type)
where capacity_kg is null;

create or replace function public.create_vehicle(
  target_branch uuid,
  registration_number text,
  vehicle_type text,
  display_name text,
  capacity_cases integer,
  operational_notes text,
  capacity_kg numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
  cleaned_registration text := btrim(coalesce(registration_number, ''));
  normalized text;
  cleaned_type text;
  resolved_kg numeric;
begin
  perform app_private.assert_vehicle_manager(target_branch);
  if target_branch is not null and not exists (
    select 1 from public.branches
    where branches.id = target_branch and branches.is_active
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if capacity_kg is not null and capacity_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;

  cleaned_type := app_private.clean_vehicle_type(vehicle_type);
  -- Dummy default by model/type when the form leaves capacity blank.
  resolved_kg := coalesce(capacity_kg, app_private.dummy_vehicle_capacity_kg(cleaned_type));
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);

  insert into public.vehicles (
    branch_id, registration_number, registration_normalized, vehicle_type,
    display_name, capacity_cases, capacity_kg, notes, created_by, updated_by
  )
  values (
    target_branch,
    cleaned_registration,
    normalized,
    cleaned_type,
    app_private.clean_required_name(display_name),
    capacity_cases,
    resolved_kg,
    app_private.clean_optional_text(operational_notes, 500),
    auth.uid(),
    auth.uid()
  )
  returning id into created_id;

  perform app_private.write_audit(
    auth.uid(), 'create_vehicle', 'vehicles', created_id,
    pg_catalog.jsonb_build_object(
      'branch_id', target_branch,
      'registration_normalized', normalized,
      'capacity_kg', resolved_kg,
      'capacity_kg_source', case
        when capacity_kg is null then 'dummy_by_type'
        else 'explicit'
      end
    )
  );

  return created_id;
exception
  when unique_violation then
    raise exception 'an active vehicle with this registration already exists'
      using errcode = '23505';
end;
$$;

revoke all on function public.create_vehicle(uuid, text, text, text, integer, text, numeric)
  from public, anon;
grant execute on function public.create_vehicle(uuid, text, text, text, integer, text, numeric)
  to authenticated;

notify pgrst, 'reload schema';

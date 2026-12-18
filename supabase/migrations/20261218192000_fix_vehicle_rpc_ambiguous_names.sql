-- Vehicle save still failed after the payload migration: PL/pgSQL treated
-- parameter names such as display_name / capacity_kg as both variables and
-- vehicles columns. Copy inputs into locals, then use only those locals in SQL.

create or replace function public.create_vehicle(
  target_branch uuid,
  registration_number text,
  vehicle_type text,
  display_name text,
  capacity_cases integer,
  operational_notes text,
  capacity_kg numeric default null,
  capacity_status text default 'provisional',
  capacity_verification_basis text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
  cleaned_registration text := btrim(coalesce(create_vehicle.registration_number, ''));
  normalized text;
  cleaned_type text;
  cleaned_status text;
  cleaned_basis text;
  -- Locals keep INSERT / audit SQL from colliding with vehicles columns.
  next_display_name text := create_vehicle.display_name;
  next_cases integer := create_vehicle.capacity_cases;
  next_kg numeric := create_vehicle.capacity_kg;
  next_notes text := create_vehicle.operational_notes;
  requested_status text := create_vehicle.capacity_status;
  requested_basis text := create_vehicle.capacity_verification_basis;
begin
  perform app_private.assert_vehicle_manager(target_branch);
  if target_branch is not null and not exists (
    select 1 from public.branches
    where branches.id = target_branch and branches.is_active
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if next_kg is not null and next_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;
  if next_kg is not null and next_kg > 100000 then
    raise exception 'vehicle capacity kg is too large' using errcode = '23514';
  end if;

  cleaned_type := app_private.clean_vehicle_type(create_vehicle.vehicle_type);
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);
  cleaned_basis := app_private.clean_optional_text(requested_basis, 500);

  if next_kg is null then
    cleaned_status := null;
    cleaned_basis := null;
  else
    cleaned_status := lower(btrim(coalesce(requested_status, 'provisional')));
    if cleaned_status not in ('provisional', 'verified') then
      raise exception 'capacity status is invalid' using errcode = '23514';
    end if;
    if cleaned_status = 'verified' then
      if cleaned_basis is null then
        raise exception 'verified capacity requires a verification basis' using errcode = '23514';
      end if;
    else
      cleaned_basis := null;
    end if;
  end if;

  insert into public.vehicles (
    branch_id, registration_number, registration_normalized, vehicle_type,
    display_name, capacity_cases, capacity_kg, notes, created_by, updated_by,
    capacity_status, capacity_verification_basis, capacity_verified_at, capacity_verified_by
  )
  values (
    target_branch,
    cleaned_registration,
    normalized,
    cleaned_type,
    app_private.clean_required_name(next_display_name),
    next_cases,
    next_kg,
    app_private.clean_optional_text(next_notes, 500),
    auth.uid(),
    auth.uid(),
    cleaned_status,
    cleaned_basis,
    case when cleaned_status = 'verified' then pg_catalog.clock_timestamp() else null end,
    case when cleaned_status = 'verified' then auth.uid() else null end
  )
  returning id into created_id;

  perform app_private.write_vehicle_capacity_event(
    created_id, null, next_kg, null, next_cases, null, cleaned_status, cleaned_basis
  );

  perform app_private.write_audit(
    auth.uid(), 'create_vehicle', 'vehicles', created_id,
    pg_catalog.jsonb_build_object(
      'branch_id', target_branch,
      'registration_normalized', normalized,
      'capacity_kg', next_kg,
      'capacity_status', cleaned_status,
      'capacity_kg_source', case
        when next_kg is null then 'unconfigured'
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

create or replace function public.update_vehicle(
  target_vehicle uuid,
  registration_number text,
  vehicle_type text,
  display_name text,
  capacity_cases integer,
  operational_notes text,
  capacity_kg numeric default null,
  capacity_status text default null,
  capacity_verification_basis text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.vehicles%rowtype;
  cleaned_registration text := btrim(coalesce(update_vehicle.registration_number, ''));
  normalized text;
  cleaned_type text;
  cleaned_status text;
  cleaned_basis text;
  next_verified_at timestamptz;
  next_verified_by uuid;
  capacity_changed boolean;
  -- Locals keep UPDATE / audit SQL from colliding with vehicles columns.
  next_display_name text := update_vehicle.display_name;
  next_cases integer := update_vehicle.capacity_cases;
  next_kg numeric := update_vehicle.capacity_kg;
  next_notes text := update_vehicle.operational_notes;
  requested_status text := update_vehicle.capacity_status;
  requested_basis text := update_vehicle.capacity_verification_basis;
begin
  select * into selected from public.vehicles where vehicles.id = target_vehicle;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_vehicle_manager(selected.branch_id);
  if next_kg is not null and next_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;
  if next_kg is not null and next_kg > 100000 then
    raise exception 'vehicle capacity kg is too large' using errcode = '23514';
  end if;
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);
  cleaned_type := app_private.clean_vehicle_type(update_vehicle.vehicle_type);
  cleaned_basis := app_private.clean_optional_text(requested_basis, 500);

  capacity_changed := selected.capacity_kg is distinct from next_kg
    or selected.capacity_cases is distinct from next_cases;

  if next_kg is null then
    cleaned_status := null;
    cleaned_basis := null;
    next_verified_at := null;
    next_verified_by := null;
  else
    cleaned_status := lower(btrim(coalesce(requested_status, selected.capacity_status, 'provisional')));
    if cleaned_status not in ('provisional', 'verified') then
      raise exception 'capacity status is invalid' using errcode = '23514';
    end if;

    -- Changing a verified payload invalidates verification until it is confirmed again.
    if selected.capacity_status = 'verified' and capacity_changed then
      cleaned_status := 'provisional';
      cleaned_basis := null;
      next_verified_at := null;
      next_verified_by := null;
    elsif cleaned_status = 'verified' then
      if cleaned_basis is null then
        cleaned_basis := selected.capacity_verification_basis;
      end if;
      if cleaned_basis is null then
        raise exception 'verified capacity requires a verification basis' using errcode = '23514';
      end if;
      next_verified_at := coalesce(selected.capacity_verified_at, pg_catalog.clock_timestamp());
      next_verified_by := coalesce(selected.capacity_verified_by, auth.uid());
      -- Re-stamp when confirming verification on this save.
      if selected.capacity_status is distinct from 'verified' then
        next_verified_at := pg_catalog.clock_timestamp();
        next_verified_by := auth.uid();
      end if;
    else
      cleaned_status := 'provisional';
      cleaned_basis := null;
      next_verified_at := null;
      next_verified_by := null;
    end if;
  end if;

  update public.vehicles
  set
    registration_number = cleaned_registration,
    registration_normalized = normalized,
    vehicle_type = cleaned_type,
    display_name = app_private.clean_required_name(next_display_name),
    capacity_cases = next_cases,
    capacity_kg = next_kg,
    notes = app_private.clean_optional_text(next_notes, 500),
    capacity_status = cleaned_status,
    capacity_verification_basis = cleaned_basis,
    capacity_verified_at = next_verified_at,
    capacity_verified_by = next_verified_by,
    updated_by = auth.uid()
  where vehicles.id = target_vehicle;

  perform app_private.write_vehicle_capacity_event(
    target_vehicle,
    selected.capacity_kg,
    next_kg,
    selected.capacity_cases,
    next_cases,
    selected.capacity_status,
    cleaned_status,
    cleaned_basis
  );

  perform app_private.write_audit(
    auth.uid(), 'update_vehicle', 'vehicles', target_vehicle,
    pg_catalog.jsonb_build_object(
      'registration_normalized', normalized,
      'previous_capacity_kg', selected.capacity_kg,
      'capacity_kg', next_kg,
      'previous_capacity_status', selected.capacity_status,
      'capacity_status', cleaned_status
    )
  );
exception
  when unique_violation then
    raise exception 'an active vehicle with this registration already exists'
      using errcode = '23505';
end;
$$;

revoke all on function public.create_vehicle(uuid, text, text, text, integer, text, numeric, text, text)
  from public, anon;
revoke all on function public.update_vehicle(uuid, text, text, text, integer, text, numeric, text, text)
  from public, anon;
grant execute on function public.create_vehicle(uuid, text, text, text, integer, text, numeric, text, text)
  to authenticated;
grant execute on function public.update_vehicle(uuid, text, text, text, integer, text, numeric, text, text)
  to authenticated;

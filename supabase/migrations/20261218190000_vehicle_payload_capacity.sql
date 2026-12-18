-- Individual provisional payload capacities for the shared delivery fleet.
-- Removes type-based dummy kg defaults. Does not change stock writers, dispatch
-- quantities, historical records, or inventory. Prepared for owner-approved apply.
-- Do not apply to the owner/cloud database without explicit approval.

-- ---------------------------------------------------------------------------
-- Capacity status + verification metadata on the existing vehicles table.
-- capacity_kg remains the single payload field.
-- ---------------------------------------------------------------------------

alter table public.vehicles
  add column if not exists capacity_status text,
  add column if not exists capacity_verification_basis text,
  add column if not exists capacity_verified_at timestamptz,
  add column if not exists capacity_verified_by uuid references public.profiles (id) on delete restrict,
  add column if not exists capacity_init_key text;

-- Existing kg values without a status are provisional planning figures.
update public.vehicles
set capacity_status = 'provisional'
where capacity_status is null
  and capacity_kg is not null;

alter table public.vehicles
  drop constraint if exists vehicles_capacity_status_check;
alter table public.vehicles
  add constraint vehicles_capacity_status_check check (
    capacity_status is null
    or capacity_status in ('provisional', 'verified')
  );

alter table public.vehicles
  drop constraint if exists vehicles_verified_capacity_shape;
alter table public.vehicles
  add constraint vehicles_verified_capacity_shape check (
    capacity_status is distinct from 'verified'
    or (
      capacity_kg is not null
      and capacity_kg > 0
      and capacity_verification_basis is not null
      and char_length(btrim(capacity_verification_basis)) between 3 and 500
      and capacity_verified_at is not null
      and capacity_verified_by is not null
    )
  );

alter table public.vehicles
  drop constraint if exists vehicles_capacity_basis_length;
alter table public.vehicles
  add constraint vehicles_capacity_basis_length check (
    capacity_verification_basis is null
    or (
      char_length(btrim(capacity_verification_basis)) between 3 and 500
      and capacity_verification_basis = btrim(capacity_verification_basis)
    )
  );

comment on column public.vehicles.capacity_kg is
  'Configured maximum payload in kilograms. Null means capacity is not configured. Provisional values are planning estimates only.';
comment on column public.vehicles.capacity_status is
  'provisional = planning only; verified = operational use after authorized confirmation. Null when capacity_kg is unset.';
comment on column public.vehicles.capacity_init_key is
  'Set when the fleet payload initializer last wrote this row. Later manual edits keep the key so a rerun does not overwrite them.';

-- Expand commercial goods-carrier types. Keep truck/van/two_wheeler/other for existing rows.
alter table public.vehicles
  drop constraint if exists vehicles_type_check;
alter table public.vehicles
  add constraint vehicles_type_check check (
    vehicle_type in (
      'pickup',
      'light_commercial',
      'medium_commercial',
      'heavy_commercial',
      'truck',
      'van',
      'two_wheeler',
      'other'
    )
  );

create or replace function app_private.clean_vehicle_type(raw_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := lower(btrim(coalesce(raw_value, '')));
begin
  if cleaned not in (
    'pickup',
    'light_commercial',
    'medium_commercial',
    'heavy_commercial',
    'truck',
    'van',
    'two_wheeler',
    'other'
  ) then
    raise exception 'vehicle type is invalid' using errcode = '23514';
  end if;
  return cleaned;
end;
$$;

-- Dummy defaults are retired. Callers that still reference the helper get null, never 500.
create or replace function app_private.dummy_vehicle_capacity_kg(p_vehicle_type text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select null::numeric;
$$;

comment on function app_private.dummy_vehicle_capacity_kg(text) is
  'Retired. Vehicle payload is entered per vehicle and is no longer inferred from type.';

-- ---------------------------------------------------------------------------
-- Capacity change ledger (previous/new kg, actor, status, timestamp).
-- ---------------------------------------------------------------------------

create table if not exists public.vehicle_capacity_events (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  previous_capacity_kg numeric(12, 3),
  new_capacity_kg numeric(12, 3),
  previous_capacity_cases integer,
  new_capacity_cases integer,
  previous_status text,
  new_status text,
  verification_basis text,
  actor_id uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint vehicle_capacity_events_status_check check (
    (previous_status is null or previous_status in ('provisional', 'verified'))
    and (new_status is null or new_status in ('provisional', 'verified'))
  )
);

create index if not exists vehicle_capacity_events_vehicle_idx
  on public.vehicle_capacity_events (vehicle_id, created_at desc);

alter table public.vehicle_capacity_events enable row level security;
alter table public.vehicle_capacity_events force row level security;

drop policy if exists vehicle_capacity_events_select_readers on public.vehicle_capacity_events;
create policy vehicle_capacity_events_select_readers
  on public.vehicle_capacity_events
  for select
  to authenticated
  using ((select app_private.has_permission('vehicles.view')));

revoke all on table public.vehicle_capacity_events from public, anon, authenticated, service_role;
grant select on table public.vehicle_capacity_events to authenticated;

create or replace function app_private.write_vehicle_capacity_event(
  target_vehicle uuid,
  previous_kg numeric,
  new_kg numeric,
  previous_cases integer,
  new_cases integer,
  previous_status text,
  new_status text,
  basis text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Skip no-op rows so list/save of unrelated fields does not flood the ledger.
  if previous_kg is not distinct from new_kg
    and previous_cases is not distinct from new_cases
    and previous_status is not distinct from new_status
  then
    return;
  end if;

  insert into public.vehicle_capacity_events (
    vehicle_id,
    previous_capacity_kg,
    new_capacity_kg,
    previous_capacity_cases,
    new_capacity_cases,
    previous_status,
    new_status,
    verification_basis,
    actor_id
  )
  values (
    target_vehicle,
    previous_kg,
    new_kg,
    previous_cases,
    new_cases,
    previous_status,
    new_status,
    basis,
    auth.uid()
  );
end;
$$;

revoke all on function app_private.write_vehicle_capacity_event(
  uuid, numeric, numeric, integer, integer, text, text, text
) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- create / update: no silent 500 kg. Type changes never rewrite capacity.
-- ---------------------------------------------------------------------------

drop function if exists public.create_vehicle(uuid, text, text, text, integer, text, numeric);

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
  cleaned_registration text := btrim(coalesce(registration_number, ''));
  normalized text;
  cleaned_type text;
  cleaned_status text;
  cleaned_basis text;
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
  if capacity_kg is not null and capacity_kg > 100000 then
    raise exception 'vehicle capacity kg is too large' using errcode = '23514';
  end if;

  cleaned_type := app_private.clean_vehicle_type(vehicle_type);
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);
  cleaned_basis := app_private.clean_optional_text(capacity_verification_basis, 500);

  if capacity_kg is null then
    cleaned_status := null;
    cleaned_basis := null;
  else
    cleaned_status := lower(btrim(coalesce(capacity_status, 'provisional')));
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
    app_private.clean_required_name(display_name),
    capacity_cases,
    capacity_kg,
    app_private.clean_optional_text(operational_notes, 500),
    auth.uid(),
    auth.uid(),
    cleaned_status,
    cleaned_basis,
    case when cleaned_status = 'verified' then pg_catalog.clock_timestamp() else null end,
    case when cleaned_status = 'verified' then auth.uid() else null end
  )
  returning id into created_id;

  perform app_private.write_vehicle_capacity_event(
    created_id, null, capacity_kg, null, capacity_cases, null, cleaned_status, cleaned_basis
  );

  perform app_private.write_audit(
    auth.uid(), 'create_vehicle', 'vehicles', created_id,
    pg_catalog.jsonb_build_object(
      'branch_id', target_branch,
      'registration_normalized', normalized,
      'capacity_kg', capacity_kg,
      'capacity_status', cleaned_status,
      'capacity_kg_source', case
        when capacity_kg is null then 'unconfigured'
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

drop function if exists public.update_vehicle(uuid, text, text, text, integer, text, numeric);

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
  cleaned_registration text := btrim(coalesce(registration_number, ''));
  normalized text;
  cleaned_type text;
  cleaned_status text;
  cleaned_basis text;
  next_verified_at timestamptz;
  next_verified_by uuid;
  capacity_changed boolean;
  next_cases integer := capacity_cases;
  next_kg numeric := capacity_kg;
begin
  select * into selected from public.vehicles where vehicles.id = target_vehicle;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_vehicle_manager(selected.branch_id);
  if capacity_kg is not null and capacity_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;
  if capacity_kg is not null and capacity_kg > 100000 then
    raise exception 'vehicle capacity kg is too large' using errcode = '23514';
  end if;
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);
  -- Qualify parameters so UPDATE does not collide with vehicles.vehicle_type / capacity_kg.
  cleaned_type := app_private.clean_vehicle_type(update_vehicle.vehicle_type);
  cleaned_basis := app_private.clean_optional_text(capacity_verification_basis, 500);

  capacity_changed := selected.capacity_kg is distinct from next_kg
    or selected.capacity_cases is distinct from next_cases;

  if capacity_kg is null then
    cleaned_status := null;
    cleaned_basis := null;
    next_verified_at := null;
    next_verified_by := null;
  else
    cleaned_status := lower(btrim(coalesce(capacity_status, selected.capacity_status, 'provisional')));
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
    display_name = app_private.clean_required_name(display_name),
    capacity_cases = next_cases,
    capacity_kg = next_kg,
    notes = app_private.clean_optional_text(operational_notes, 500),
    capacity_status = cleaned_status,
    capacity_verification_basis = cleaned_basis,
    capacity_verified_at = next_verified_at,
    capacity_verified_by = next_verified_by,
    updated_by = auth.uid()
  where vehicles.id = target_vehicle;

  perform app_private.write_vehicle_capacity_event(
    target_vehicle,
    selected.capacity_kg,
    capacity_kg,
    selected.capacity_cases,
    capacity_cases,
    selected.capacity_status,
    cleaned_status,
    cleaned_basis
  );

  perform app_private.write_audit(
    auth.uid(), 'update_vehicle', 'vehicles', target_vehicle,
    pg_catalog.jsonb_build_object(
      'registration_normalized', normalized,
      'previous_capacity_kg', selected.capacity_kg,
      'capacity_kg', capacity_kg,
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

-- ---------------------------------------------------------------------------
-- Master list + capacity history for the Vehicles screen.
-- ---------------------------------------------------------------------------

create or replace function public.list_vehicle_master()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (select app_private.has_permission('vehicles.view'))
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', vehicles.id,
      'branch_id', vehicles.branch_id,
      'registration_number', vehicles.registration_number,
      'vehicle_type', vehicles.vehicle_type,
      'display_name', vehicles.display_name,
      'capacity_cases', vehicles.capacity_cases,
      'capacity_kg', vehicles.capacity_kg,
      'capacity_status', vehicles.capacity_status,
      'capacity_verification_basis', vehicles.capacity_verification_basis,
      'capacity_verified_at', vehicles.capacity_verified_at,
      'notes', vehicles.notes,
      'is_active', vehicles.is_active,
      'updated_at', vehicles.updated_at,
      'updated_by', vehicles.updated_by,
      'updated_by_name', updater.full_name,
      'in_use', exists (
        select 1
        from public.stock_dispatch_requests
        where stock_dispatch_requests.vehicle_id = vehicles.id
          and stock_dispatch_requests.status in ('dispatched', 'in_transit')
      )
    ) order by vehicles.display_name, vehicles.registration_number, vehicles.id)
    from public.vehicles
    left join public.profiles updater on updater.id = vehicles.updated_by
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_vehicle_capacity_history(target_vehicle uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (select app_private.has_permission('vehicles.view'))
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', events.id,
      'previous_capacity_kg', events.previous_capacity_kg,
      'new_capacity_kg', events.new_capacity_kg,
      'previous_status', events.previous_status,
      'new_status', events.new_status,
      'verification_basis', events.verification_basis,
      'actor_id', events.actor_id,
      'actor_name', actor.full_name,
      'created_at', events.created_at
    ) order by events.created_at desc, events.id desc)
    from public.vehicle_capacity_events events
    left join public.profiles actor on actor.id = events.actor_id
    where events.vehicle_id = target_vehicle
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_vehicle_master() from public, anon;
revoke all on function public.list_vehicle_capacity_history(uuid) from public, anon;
grant execute on function public.list_vehicle_master() to authenticated;
grant execute on function public.list_vehicle_capacity_history(uuid) to authenticated;

-- Planning / assignment lists read the live master, including status.
create or replace function public.list_plan_vehicles()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      app_private.can_plan_delivery_crew()
      or (select app_private.has_permission('vehicles.view'))
      or (select app_private.has_permission('operations.monitor'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', vehicles.id,
      'display_name', vehicles.display_name,
      'registration_number', vehicles.registration_number,
      'vehicle_type', vehicles.vehicle_type,
      'capacity_cases', vehicles.capacity_cases,
      'capacity_kg', vehicles.capacity_kg,
      'capacity_status', vehicles.capacity_status,
      'in_use', exists (
        select 1
        from public.stock_dispatch_requests
        where stock_dispatch_requests.vehicle_id = vehicles.id
          and stock_dispatch_requests.status in ('dispatched', 'in_transit')
      )
    ) order by vehicles.display_name, vehicles.registration_number, vehicles.id)
    from public.vehicles
    where vehicles.is_active
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_assignable_vehicles(target_branch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_dispatch_assigner(target_branch);

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', vehicles.id,
      'display_name', vehicles.display_name,
      'registration_number', vehicles.registration_number,
      'vehicle_type', vehicles.vehicle_type,
      'capacity_cases', vehicles.capacity_cases,
      'capacity_kg', vehicles.capacity_kg,
      'capacity_status', vehicles.capacity_status,
      'in_use', exists (
        select 1
        from public.stock_dispatch_requests
        where stock_dispatch_requests.vehicle_id = vehicles.id
          and stock_dispatch_requests.status in ('dispatched', 'in_transit')
      )
    ) order by vehicles.display_name, vehicles.registration_number, vehicles.id)
    from public.vehicles
    where vehicles.is_active
  ), '[]'::jsonb);
end;
$$;

-- Crew overlay keeps capacity from Vehicle Master (authoritative current kg).
create or replace function public.list_route_day_crew(target_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      app_private.can_plan_delivery_crew()
      or (select app_private.has_permission('operations.monitor'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_date is null then
    raise exception 'delivery date is required' using errcode = '23514';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(crew_row order by crew_row ->> 'route_id')
    from (
      select pg_catalog.jsonb_build_object(
        'route_id', route_day_crew.route_id,
        'vehicle_id', route_day_crew.vehicle_id,
        'vehicle_label', case
          when vehicles.id is null then null
          else vehicles.display_name || ' · ' || vehicles.registration_number
        end,
        'capacity_kg', vehicles.capacity_kg,
        'capacity_status', vehicles.capacity_status,
        'driver_id', route_day_crew.driver_id,
        'driver_name', driver.full_name,
        'helpers', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'id', employees.id,
              'full_name', employees.full_name
            )
            order by route_day_crew_helpers.sort_order, employees.full_name
          )
          from public.route_day_crew_helpers
          join public.employees
            on employees.id = route_day_crew_helpers.helper_employee_id
          where route_day_crew_helpers.delivery_date = route_day_crew.delivery_date
            and route_day_crew_helpers.route_id = route_day_crew.route_id
        ), '[]'::jsonb)
      ) as crew_row
      from public.route_day_crew
      left join public.vehicles on vehicles.id = route_day_crew.vehicle_id
      left join public.profiles as driver on driver.id = route_day_crew.driver_id
      where route_day_crew.delivery_date = target_date
    ) listed
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Idempotent fleet initializer. Match by normalized registration. Never insert.
-- ---------------------------------------------------------------------------

create or replace function public.initialize_sherlys_fleet_payloads()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  init_key constant text := 'sherlys-fleet-payload-2026-12-18';
  dummy_kg constant numeric := 500;
  spec record;
  match_count integer;
  matched public.vehicles%rowtype;
  applied jsonb := '[]'::jsonb;
  skipped jsonb := '[]'::jsonb;
  unmatched jsonb := '[]'::jsonb;
  duplicates jsonb := '[]'::jsonb;
begin
  -- Migration apply runs as postgres (auth.uid null). App callers must manage vehicles.
  if auth.uid() is not null then
    perform app_private.assert_permission('vehicles.manage');
  end if;

  for spec in
    select *
    from (
      values
        ('KL-43-P-0012', 'kl43p0012', 1500::numeric),
        ('KL-43-F-948', 'kl43f948', 5000::numeric),
        ('KL-43-K-3458', 'kl43k3458', 3000::numeric),
        ('KL-43-R-5470', 'kl43r5470', 7000::numeric),
        ('KL-43-R-6725', 'kl43r6725', 1500::numeric),
        ('KL-43-N-3241', 'kl43n3241', 1500::numeric),
        ('KL-43-Q-1561', 'kl43q1561', 1700::numeric),
        ('KL-43-T-5764', 'kl43t5764', 4000::numeric),
        ('KL-43-R-1543', 'kl43r1543', 3500::numeric),
        ('KL-43-P-7981', 'kl43p7981', 3000::numeric),
        ('KL-43-S-7528', 'kl43s7528', 1500::numeric)
    ) as planned(registration_number, registration_normalized, payload_kg)
  loop
    select count(*)::integer into match_count
    from public.vehicles
    where vehicles.registration_normalized = spec.registration_normalized;

    if match_count = 0 then
      unmatched := unmatched || pg_catalog.jsonb_build_array(spec.registration_number);
      continue;
    end if;

    if match_count > 1 then
      duplicates := duplicates || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'registration_number', spec.registration_number,
          'match_count', match_count
        )
      );
      continue;
    end if;

    select * into matched
    from public.vehicles
    where vehicles.registration_normalized = spec.registration_normalized;

    -- Independently verified capacities stay untouched.
    if matched.capacity_status = 'verified' then
      skipped := skipped || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'registration_number', spec.registration_number,
          'reason', 'verified'
        )
      );
      continue;
    end if;

    -- A previous initializer run already claimed this row; later manual kg stays.
    if matched.capacity_init_key is not null then
      skipped := skipped || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'registration_number', spec.registration_number,
          'reason', 'already_initialized'
        )
      );
      continue;
    end if;

    -- Only replace the known dummy 500 kg (or an unset capacity). Other values are manual.
    if matched.capacity_kg is not null and matched.capacity_kg is distinct from dummy_kg then
      skipped := skipped || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'registration_number', spec.registration_number,
          'reason', 'manual_capacity',
          'capacity_kg', matched.capacity_kg
        )
      );
      continue;
    end if;

    update public.vehicles
    set
      capacity_kg = spec.payload_kg,
      capacity_status = 'provisional',
      capacity_verification_basis = null,
      capacity_verified_at = null,
      capacity_verified_by = null,
      capacity_init_key = init_key
    where vehicles.id = matched.id;

    perform app_private.write_vehicle_capacity_event(
      matched.id,
      matched.capacity_kg,
      spec.payload_kg,
      matched.capacity_cases,
      matched.capacity_cases,
      matched.capacity_status,
      'provisional',
      'Provisional fleet initialization — planning only, not manufacturer-certified.'
    );

    applied := applied || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id', matched.id,
        'registration_number', matched.registration_number,
        'display_name', matched.display_name,
        'previous_capacity_kg', matched.capacity_kg,
        'capacity_kg', spec.payload_kg,
        'capacity_status', 'provisional'
      )
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'init_key', init_key,
    'applied', applied,
    'skipped', skipped,
    'unmatched', unmatched,
    'duplicates', duplicates,
    'applied_count', pg_catalog.jsonb_array_length(applied),
    'combined_provisional_kg', 33200
  );
end;
$$;

revoke all on function public.initialize_sherlys_fleet_payloads() from public, anon;
grant execute on function public.initialize_sherlys_fleet_payloads() to authenticated;

-- Apply once in this migration. Reruns skip initialized / verified / manual rows.
select public.initialize_sherlys_fleet_payloads();

notify pgrst, 'reload schema';

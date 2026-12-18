-- Delivery-plan crew: vehicle + driver + multiple helpers per route-day.
-- Planning only; Dispatch still confirms the live crew at handover.

create table if not exists public.route_day_crew (
  delivery_date date not null,
  route_id uuid not null references public.sales_routes (id) on delete cascade,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  driver_id uuid references public.profiles (id) on delete set null,
  updated_by uuid not null references public.profiles (id) on delete restrict,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (delivery_date, route_id)
);

create table if not exists public.route_day_crew_helpers (
  delivery_date date not null,
  route_id uuid not null,
  helper_employee_id uuid not null references public.employees (id) on delete restrict,
  sort_order integer not null default 1,
  primary key (delivery_date, route_id, helper_employee_id),
  constraint route_day_crew_helpers_parent_fk
    foreign key (delivery_date, route_id)
    references public.route_day_crew (delivery_date, route_id)
    on delete cascade,
  constraint route_day_crew_helpers_sort_positive check (sort_order >= 1)
);

create index if not exists route_day_crew_helpers_route_idx
  on public.route_day_crew_helpers (delivery_date, route_id, sort_order);

alter table public.route_day_crew enable row level security;
alter table public.route_day_crew force row level security;
alter table public.route_day_crew_helpers enable row level security;
alter table public.route_day_crew_helpers force row level security;

drop policy if exists route_day_crew_select_authorized on public.route_day_crew;
create policy route_day_crew_select_authorized
  on public.route_day_crew
  for select
  to authenticated
  using (
    (select app_private.has_permission('delivery_runs.manage'))
    or (select app_private.has_permission('delivery_notes.schedule'))
    or (select app_private.has_permission('operations.monitor'))
  );

drop policy if exists route_day_crew_helpers_select_authorized on public.route_day_crew_helpers;
create policy route_day_crew_helpers_select_authorized
  on public.route_day_crew_helpers
  for select
  to authenticated
  using (
    (select app_private.has_permission('delivery_runs.manage'))
    or (select app_private.has_permission('delivery_notes.schedule'))
    or (select app_private.has_permission('operations.monitor'))
  );

revoke all on table public.route_day_crew from public, anon, authenticated, service_role;
revoke all on table public.route_day_crew_helpers from public, anon, authenticated, service_role;
grant select on table public.route_day_crew to authenticated;
grant select on table public.route_day_crew_helpers to authenticated;

comment on table public.route_day_crew is
  'Office Manager plan for one route on one delivery date: vehicle and driver. Helpers live on route_day_crew_helpers.';
comment on table public.route_day_crew_helpers is
  'Helpers planned onto a route-day. Multiple helpers are allowed.';

create or replace function app_private.can_plan_delivery_crew()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select app_private.has_permission('delivery_runs.manage'))
    or (select app_private.has_permission('delivery_notes.schedule'));
$$;

revoke all on function app_private.can_plan_delivery_crew()
  from public, anon, authenticated, service_role;

-- Active fleet for planning, including max kg, without needing a note branch.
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

-- Active employees whose designation is helper.
create or replace function public.list_plan_helpers()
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

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', employees.id,
        'full_name', employees.full_name
      )
      order by employees.full_name, employees.id
    )
    from public.employees
    where employees.status = 'active'
      and pg_catalog.lower(pg_catalog.btrim(coalesce(employees.designation, ''))) = 'helper'
  ), '[]'::jsonb);
end;
$$;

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

create or replace function public.set_route_day_crew(
  target_date date,
  target_route uuid,
  target_vehicle uuid,
  target_driver uuid,
  helper_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  helper_id uuid;
  helper_index integer := 0;
  cleaned_helpers uuid[] := coalesce(helper_ids, '{}'::uuid[]);
begin
  if (select auth.uid()) is null or not app_private.can_plan_delivery_crew() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_date is null or target_route is null then
    raise exception 'delivery date and route are required' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.sales_routes
    where sales_routes.id = target_route and sales_routes.is_active
  ) then
    raise exception 'route does not exist' using errcode = '23514';
  end if;

  if target_vehicle is not null and not exists (
    select 1 from public.vehicles
    where vehicles.id = target_vehicle and vehicles.is_active
  ) then
    raise exception 'vehicle is not available' using errcode = '23514';
  end if;

  if target_driver is not null
    and not app_private.is_eligible_delivery_person(target_driver)
  then
    raise exception 'driver must be an active driver' using errcode = '23514';
  end if;

  foreach helper_id in array cleaned_helpers
  loop
    if helper_id is null then
      raise exception 'helper is required' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.employees
      where employees.id = helper_id
        and employees.status = 'active'
        and pg_catalog.lower(pg_catalog.btrim(coalesce(employees.designation, ''))) = 'helper'
    ) then
      raise exception 'helper must be an active helper' using errcode = '23514';
    end if;
  end loop;

  if (
    select count(*) from pg_catalog.unnest(cleaned_helpers) as helper(id)
  ) <> (
    select count(distinct helper.id) from pg_catalog.unnest(cleaned_helpers) as helper(id)
  ) then
    raise exception 'each helper can be added only once' using errcode = '23514';
  end if;

  insert into public.route_day_crew (
    delivery_date, route_id, vehicle_id, driver_id, updated_by, updated_at
  )
  values (
    target_date, target_route, target_vehicle, target_driver, auth.uid(), pg_catalog.now()
  )
  on conflict (delivery_date, route_id) do update
    set
      vehicle_id = excluded.vehicle_id,
      driver_id = excluded.driver_id,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at;

  delete from public.route_day_crew_helpers
  where route_day_crew_helpers.delivery_date = target_date
    and route_day_crew_helpers.route_id = target_route;

  foreach helper_id in array cleaned_helpers
  loop
    helper_index := helper_index + 1;
    insert into public.route_day_crew_helpers (
      delivery_date, route_id, helper_employee_id, sort_order
    )
    values (target_date, target_route, helper_id, helper_index);
  end loop;

  perform app_private.write_audit(
    auth.uid(),
    'set_route_day_crew',
    'route_day_crew',
    target_route,
    pg_catalog.jsonb_build_object(
      'delivery_date', target_date,
      'vehicle_id', target_vehicle,
      'driver_id', target_driver,
      'helper_ids', cleaned_helpers
    )
  );

  return public.list_route_day_crew(target_date);
end;
$$;

revoke all on function public.list_plan_vehicles() from public, anon;
revoke all on function public.list_plan_helpers() from public, anon;
revoke all on function public.list_route_day_crew(date) from public, anon;
revoke all on function public.set_route_day_crew(date, uuid, uuid, uuid, uuid[]) from public, anon;

grant execute on function public.list_plan_vehicles() to authenticated;
grant execute on function public.list_plan_helpers() to authenticated;
grant execute on function public.list_route_day_crew(date) to authenticated;
grant execute on function public.set_route_day_crew(date, uuid, uuid, uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';

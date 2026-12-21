-- Dispatch location showed only zone / crate. Add the godown and the zone and
-- crate names so the screen can print one code such as G1-C-C-02.

create or replace function app_private.reservations_with_location_names(reservations jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    pg_catalog.jsonb_agg(
      item.value || pg_catalog.jsonb_build_object(
        'godown_code', branches.code,
        'godown_name', branches.name,
        'zone_name', zones.name,
        'crate_name', crates.name
      )
      order by item.ordinality
    ),
    '[]'::jsonb
  )
  from pg_catalog.jsonb_array_elements(coalesce(reservations, '[]'::jsonb))
    with ordinality as item(value, ordinality)
  left join public.crates
    on crates.id = nullif(item.value ->> 'crate_id', '')::uuid
  left join public.zones
    on zones.id = crates.zone_id
  left join public.branches
    on branches.id = zones.branch_id;
$$;

revoke all on function app_private.reservations_with_location_names(jsonb)
  from public, anon, authenticated, service_role;

do $$
begin
  if to_regprocedure('public.preview_dispatch_before_location_code(uuid)') is null then
    alter function public.preview_dispatch(uuid)
      rename to preview_dispatch_before_location_code;
  end if;
end;
$$;

create or replace function public.preview_dispatch(target_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  payload jsonb;
begin
  payload := public.preview_dispatch_before_location_code(target_order);
  return payload || pg_catalog.jsonb_build_object(
    'reservations',
    app_private.reservations_with_location_names(payload -> 'reservations')
  );
end;
$$;

revoke all on function public.preview_dispatch(uuid) from public, anon, service_role;
grant execute on function public.preview_dispatch(uuid) to authenticated;
revoke all on function public.preview_dispatch_before_location_code(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.get_dispatch_request(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  payload jsonb;
begin
  select * into header
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = target_dispatch;

  if not found or not app_private.dispatch_can_view(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.apply_route_day_crew_to_dispatch(header.id, false);
  payload := app_private.dispatch_payload(header.id);
  return payload || pg_catalog.jsonb_build_object(
    'reservations',
    app_private.reservations_with_location_names(payload -> 'reservations')
  );
end;
$$;

revoke all on function public.get_dispatch_request(uuid) from public, anon, service_role;
grant execute on function public.get_dispatch_request(uuid) to authenticated;

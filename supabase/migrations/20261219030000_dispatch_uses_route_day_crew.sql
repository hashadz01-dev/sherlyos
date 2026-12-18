-- Office Manager already assigns driver, helpers, and vehicle on the route-day
-- plan. Dispatch copies that crew onto the preparing document so Godown Manager
-- can confirm without a second assignment. Helpers stay display-only: delivery
-- execution remains with the planned driver.

create or replace function app_private.route_day_crew_helpers_json(
  target_date date,
  target_route uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', employees.id,
      'full_name', employees.full_name
    ) order by route_day_crew_helpers.sort_order, employees.full_name)
    from public.route_day_crew_helpers
    join public.employees
      on employees.id = route_day_crew_helpers.helper_employee_id
    where route_day_crew_helpers.delivery_date = target_date
      and route_day_crew_helpers.route_id = target_route
  ), '[]'::jsonb);
$$;

revoke all on function app_private.route_day_crew_helpers_json(date, uuid)
  from public, anon, authenticated, service_role;

-- Fill an empty preparing dispatch from the delivery note's route-day crew.
-- raise_if_missing is used by confirm so handover cannot consume stock without crew.
create or replace function app_private.apply_route_day_crew_to_dispatch(
  target_dispatch uuid,
  raise_if_missing boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  note public.delivery_notes%rowtype;
  crew public.route_day_crew%rowtype;
  worker public.profiles%rowtype;
  selected_vehicle public.vehicles%rowtype;
  actor uuid;
  helper_names jsonb;
begin
  select * into header
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = target_dispatch
  for update;

  if not found then
    return;
  end if;

  if header.status is distinct from 'preparing' or header.stock_consumed then
    return;
  end if;

  -- Keep a crew that was already saved on this dispatch.
  if header.assigned_to is not null and header.vehicle_id is not null then
    return;
  end if;

  if header.delivery_note_id is null then
    if raise_if_missing then
      raise exception 'assign the route-day driver and vehicle on the delivery plan before confirming dispatch'
        using errcode = '23514';
    end if;
    return;
  end if;

  select * into note
  from public.delivery_notes
  where delivery_notes.id = header.delivery_note_id;

  if note.delivery_date is null or note.delivery_route_id is null then
    if raise_if_missing then
      raise exception 'assign the route-day driver and vehicle on the delivery plan before confirming dispatch'
        using errcode = '23514';
    end if;
    return;
  end if;

  select * into crew
  from public.route_day_crew
  where route_day_crew.delivery_date = note.delivery_date
    and route_day_crew.route_id = note.delivery_route_id;

  if not found or crew.driver_id is null or crew.vehicle_id is null then
    if raise_if_missing then
      raise exception 'assign the route-day driver and vehicle on the delivery plan before confirming dispatch'
        using errcode = '23514';
    end if;
    return;
  end if;

  select * into worker from public.profiles where profiles.id = crew.driver_id;
  if not found or worker.is_active is distinct from true then
    if raise_if_missing then
      raise exception 'delivery personnel must be an active employee' using errcode = '23514';
    end if;
    return;
  end if;

  if not exists (
    select 1
    from public.user_roles
    join public.roles on roles.id = user_roles.role_id
    where user_roles.user_id = crew.driver_id
      and roles.code = 'driver'
  ) then
    if raise_if_missing then
      raise exception 'assignee must have the driver role' using errcode = '23514';
    end if;
    return;
  end if;

  if not exists (
    select 1
    from public.user_branch_assignments
    where user_branch_assignments.user_id = crew.driver_id
      and user_branch_assignments.branch_id = header.branch_id
  ) and not exists (
    select 1
    from public.user_roles
    join public.role_permissions on role_permissions.role_id = user_roles.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where user_roles.user_id = crew.driver_id
      and permissions.code in ('branches.access_all', 'driver.godowns.all')
  ) then
    if raise_if_missing then
      raise exception 'delivery personnel must be assigned to this godown' using errcode = '23514';
    end if;
    return;
  end if;

  -- Vehicle lock raises when the planned vehicle is inactive or already out.
  begin
    selected_vehicle := app_private.lock_vehicle_for_dispatch(
      crew.vehicle_id, header.id, header.branch_id
    );
  exception
    when others then
      if raise_if_missing then
        raise;
      end if;
      return;
  end;

  actor := coalesce(auth.uid(), crew.updated_by);
  if actor is null then
    if raise_if_missing then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    return;
  end if;

  helper_names := app_private.route_day_crew_helpers_json(note.delivery_date, note.delivery_route_id);

  perform set_config('app.dispatch_write', 'on', true);

  update public.stock_dispatch_assignments
  set
    unassigned_at = pg_catalog.clock_timestamp(),
    unassigned_by = actor,
    reason = 'reassigned'
  where dispatch_id = header.id
    and unassigned_at is null;

  insert into public.stock_dispatch_assignments (
    dispatch_id, assignee, assigned_by, vehicle_id
  )
  values (header.id, crew.driver_id, actor, selected_vehicle.id);

  update public.stock_dispatch_requests
  set
    assigned_to = crew.driver_id,
    assigned_by = actor,
    assigned_at = pg_catalog.clock_timestamp(),
    vehicle_id = selected_vehicle.id,
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'assigned', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object(
      'assignee', crew.driver_id,
      'vehicle_id', selected_vehicle.id,
      'helpers', helper_names,
      'source', 'route_day_crew'
    ),
    'route-crew-' || header.id::text || '-' || (header.version + 1)::text
  );
end;
$$;

revoke all on function app_private.apply_route_day_crew_to_dispatch(uuid, boolean)
  from public, anon, authenticated, service_role;

-- Show planned helpers on every dispatch payload.
do $$
begin
  if to_regprocedure('app_private.dispatch_payload_before_route_crew(uuid)') is null then
    alter function app_private.dispatch_payload(uuid)
      rename to dispatch_payload_before_route_crew;
  end if;
end;
$$;

create or replace function app_private.dispatch_payload(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  note public.delivery_notes%rowtype;
begin
  select * into header
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = target_dispatch;

  if header.delivery_note_id is not null then
    select * into note
    from public.delivery_notes
    where delivery_notes.id = header.delivery_note_id;
  end if;

  return app_private.dispatch_payload_before_route_crew(target_dispatch)
    || pg_catalog.jsonb_build_object(
      'helpers', case
        when note.delivery_date is null or note.delivery_route_id is null then '[]'::jsonb
        else app_private.route_day_crew_helpers_json(note.delivery_date, note.delivery_route_id)
      end
    );
end;
$$;

revoke all on function app_private.dispatch_payload(uuid)
  from public, anon, authenticated, service_role;

-- Opening a preparing dispatch copies the route-day crew when it is still empty.
create or replace function public.get_dispatch_request(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
begin
  select * into header
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = target_dispatch;

  if not found or not app_private.dispatch_can_view(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.apply_route_day_crew_to_dispatch(header.id, false);
  return app_private.dispatch_payload(header.id);
end;
$$;

revoke all on function public.get_dispatch_request(uuid) from public, anon, service_role;
grant execute on function public.get_dispatch_request(uuid) to authenticated;

do $$
begin
  if to_regprocedure('public.prepare_dispatch_before_route_crew(uuid, integer, text)') is null then
    alter function public.prepare_dispatch(uuid, integer, text)
      rename to prepare_dispatch_before_route_crew;
  end if;
end;
$$;

create or replace function public.prepare_dispatch(
  target_order uuid,
  expected_picking_version integer,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  payload jsonb;
begin
  payload := public.prepare_dispatch_before_route_crew(
    target_order, expected_picking_version, idempotency_key
  );
  perform app_private.apply_route_day_crew_to_dispatch((payload->>'id')::uuid, false);
  return app_private.dispatch_payload((payload->>'id')::uuid);
end;
$$;

revoke all on function public.prepare_dispatch(uuid, integer, text) from public, anon, service_role;
grant execute on function public.prepare_dispatch(uuid, integer, text) to authenticated;
revoke all on function public.prepare_dispatch_before_route_crew(uuid, integer, text)
  from public, anon, authenticated, service_role;

do $$
begin
  if to_regprocedure('public.list_dispatch_queue_before_route_crew(text)') is null then
    alter function public.list_dispatch_queue(text)
      rename to list_dispatch_queue_before_route_crew;
  end if;
end;
$$;

create or replace function public.list_dispatch_queue(status_filter text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Queue labels Confirm only after the planned crew is on the dispatch.
  for header in
    select stock_dispatch_requests.*
    from public.stock_dispatch_requests
    where stock_dispatch_requests.status = 'preparing'
      and stock_dispatch_requests.stock_consumed is not true
      and (
        stock_dispatch_requests.assigned_to is null
        or stock_dispatch_requests.vehicle_id is null
      )
  loop
    if app_private.dispatch_can_view(header) then
      perform app_private.apply_route_day_crew_to_dispatch(header.id, false);
    end if;
  end loop;

  return public.list_dispatch_queue_before_route_crew(status_filter);
end;
$$;

revoke all on function public.list_dispatch_queue(text) from public, anon, service_role;
grant execute on function public.list_dispatch_queue(text) to authenticated;
revoke all on function public.list_dispatch_queue_before_route_crew(text)
  from public, anon, authenticated, service_role;

do $$
begin
  if to_regprocedure('public.confirm_dispatch_before_route_crew(uuid, integer, text)') is null then
    alter function public.confirm_dispatch(uuid, integer, text)
      rename to confirm_dispatch_before_route_crew;
  end if;
end;
$$;

create or replace function public.confirm_dispatch(
  target_dispatch uuid,
  expected_version integer,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  version_before integer;
  version_after integer;
  dispatch_branch uuid;
begin
  select stock_dispatch_requests.version, stock_dispatch_requests.branch_id
  into version_before, dispatch_branch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = target_dispatch;

  if dispatch_branch is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Only the Godown Manager may copy crew and then consume stock.
  perform app_private.assert_dispatch_confirmer(dispatch_branch);

  -- Copy the delivery-plan crew before the stock-consume trigger checks assignment.
  perform app_private.apply_route_day_crew_to_dispatch(target_dispatch, true);

  select stock_dispatch_requests.version
  into version_after
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = target_dispatch;

  -- The open page may still hold the version from before this copy.
  if version_before is not null
    and expected_version is not distinct from version_before
    and version_after is distinct from version_before
  then
    return public.confirm_dispatch_before_route_crew(
      target_dispatch, version_after, idempotency_key
    );
  end if;

  return public.confirm_dispatch_before_route_crew(
    target_dispatch, expected_version, idempotency_key
  );
end;
$$;

revoke all on function public.confirm_dispatch(uuid, integer, text) from public, anon, service_role;
grant execute on function public.confirm_dispatch(uuid, integer, text) to authenticated;
revoke all on function public.confirm_dispatch_before_route_crew(uuid, integer, text)
  from public, anon, authenticated, service_role;

comment on function app_private.apply_route_day_crew_to_dispatch(uuid, boolean) is
  'Copies the Office Manager route-day driver and vehicle onto an unassigned preparing dispatch.';

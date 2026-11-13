-- Multiple delivery persons may ride the same dispatch (shared vehicle).
-- Open stock_dispatch_assignments rows are the active crew; header.assigned_to
-- remains the primary (first) assignee for confirm triggers and older readers.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.is_active_dispatch_assignee(
  header public.stock_dispatch_requests
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select header.id is not null
    and auth.uid() is not null
    and (
      header.assigned_to is not distinct from auth.uid()
      or exists (
        select 1
        from public.stock_dispatch_assignments
        where stock_dispatch_assignments.dispatch_id = header.id
          and stock_dispatch_assignments.assignee = auth.uid()
          and stock_dispatch_assignments.unassigned_at is null
      )
    );
$$;

revoke all on function app_private.is_active_dispatch_assignee(public.stock_dispatch_requests)
  from public, anon, authenticated, service_role;

comment on function app_private.is_active_dispatch_assignee(public.stock_dispatch_requests) is
  'True when the current user is the primary assignee or an open crew assignment.';

-- Joined display names for active crew (primary first, then others by assign time).
create or replace function app_private.dispatch_active_assignee_names(target_dispatch uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(pg_catalog.string_agg(profiles.full_name, ', ' order by ord, profiles.full_name), '')
  from (
    select
      stock_dispatch_assignments.assignee,
      case
        when stock_dispatch_assignments.assignee = header.assigned_to then 0
        else 1
      end as ord,
      stock_dispatch_assignments.assigned_at
    from public.stock_dispatch_requests header
    join public.stock_dispatch_assignments
      on stock_dispatch_assignments.dispatch_id = header.id
     and stock_dispatch_assignments.unassigned_at is null
    where header.id = target_dispatch
    union
    -- Fallback when history rows are missing but header still has a primary.
    select header.assigned_to, 0, header.assigned_at
    from public.stock_dispatch_requests header
    where header.id = target_dispatch
      and header.assigned_to is not null
      and not exists (
        select 1
        from public.stock_dispatch_assignments
        where stock_dispatch_assignments.dispatch_id = header.id
          and stock_dispatch_assignments.unassigned_at is null
      )
  ) crew
  join public.profiles on profiles.id = crew.assignee;
$$;

revoke all on function app_private.dispatch_active_assignee_names(uuid)
  from public, anon, authenticated, service_role;

create or replace function app_private.dispatch_active_assignees_json(target_dispatch uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id', profiles.id,
      'full_name', profiles.full_name
    )
    order by crew.ord, crew.assigned_at, profiles.id
  ), '[]'::jsonb)
  from (
    select
      stock_dispatch_assignments.assignee,
      case
        when stock_dispatch_assignments.assignee = header.assigned_to then 0
        else 1
      end as ord,
      stock_dispatch_assignments.assigned_at
    from public.stock_dispatch_requests header
    join public.stock_dispatch_assignments
      on stock_dispatch_assignments.dispatch_id = header.id
     and stock_dispatch_assignments.unassigned_at is null
    where header.id = target_dispatch
    union
    select header.assigned_to, 0, header.assigned_at
    from public.stock_dispatch_requests header
    where header.id = target_dispatch
      and header.assigned_to is not null
      and not exists (
        select 1
        from public.stock_dispatch_assignments
        where stock_dispatch_assignments.dispatch_id = header.id
          and stock_dispatch_assignments.unassigned_at is null
      )
  ) crew
  join public.profiles on profiles.id = crew.assignee;
$$;

revoke all on function app_private.dispatch_active_assignees_json(uuid)
  from public, anon, authenticated, service_role;

-- One open assignment row per person per dispatch.
create unique index if not exists stock_dispatch_assignments_open_unique
  on public.stock_dispatch_assignments (dispatch_id, assignee)
  where unassigned_at is null;

-- ---------------------------------------------------------------------------
-- View / execute authorization — any active crew member
-- ---------------------------------------------------------------------------

create or replace function app_private.dispatch_can_view(
  header public.stock_dispatch_requests
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if header.id is null then
    return false;
  end if;
  if not (
    app_private.can_work_at_branch(header.branch_id)
    or (
      header.stock_consumed
      and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
    )
  ) then
    return false;
  end if;
  if app_private.has_permission('dispatch.view')
    or app_private.has_permission('dispatch.confirm')
    or app_private.has_permission('dispatch.exception')
    or app_private.has_permission('dispatch.history')
    or app_private.has_permission('deliveries.assign')
    or app_private.has_permission('operations.monitor')
  then
    return true;
  end if;
  if header.return_required
    and app_private.can_work_at_branch(header.branch_id)
    and (
      app_private.has_permission('deliveries.return_count')
      or app_private.has_permission('deliveries.return_approve')
      or app_private.has_permission('deliveries.return_post')
    )
  then
    return true;
  end if;
  return app_private.has_permission('deliveries.execute')
    and app_private.is_active_dispatch_assignee(header);
end;
$$;

create or replace function app_private.assert_dispatch_executor(
  header public.stock_dispatch_requests
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.can_complete_consumed_delivery_at_branch(header.branch_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if app_private.has_permission('deliveries.execute')
    and app_private.is_active_dispatch_assignee(header)
  then
    return;
  end if;
  raise exception 'not authorized' using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------------------
-- Assign crew (assignees[] preferred; single assignee kept for older callers)
-- ---------------------------------------------------------------------------

-- Replace the single-assignee overload with a crew-capable signature.
drop function if exists public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid);
drop function if exists public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid, uuid[]);

create or replace function public.assign_dispatch_delivery(
  target_dispatch uuid,
  assignee uuid default null,
  expected_version integer default null,
  idempotency_key text default null,
  target_vehicle uuid default null,
  assignees uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  header public.stock_dispatch_requests;
  replay uuid;
  worker public.profiles%rowtype;
  has_role boolean := false;
  selected_vehicle public.vehicles%rowtype;
  next_vehicle uuid;
  crew uuid[];
  person uuid;
  current_crew uuid[];
  unchanged boolean := false;
begin
  if expected_version is null or idempotency_key is null then
    raise exception 'expected_version and idempotency_key are required'
      using errcode = '23514';
  end if;

  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'assigned', target_dispatch);
  if replay is not null then
    return app_private.dispatch_payload(replay);
  end if;

  perform set_config('app.dispatch_write', 'on', true);

  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_dispatch_assigner(header.branch_id);

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status is distinct from 'preparing' or header.stock_consumed then
    raise exception 'delivery must be assigned before confirming dispatch'
      using errcode = '23514';
  end if;

  -- Prefer assignees[]; fall back to single assignee for legacy positional calls.
  if assignees is not null and cardinality(assignees) >= 1 then
    select array_agg(uid order by ord)
    into crew
    from (
      select t.uid, min(t.ord) as ord
      from unnest(assignees) with ordinality as t(uid, ord)
      where t.uid is not null
      group by t.uid
    ) deduped;
  elsif assignee is not null then
    crew := array[assignee];
  else
    raise exception 'select at least one delivery person'
      using errcode = '23514';
  end if;

  if crew is null or cardinality(crew) < 1 then
    raise exception 'select at least one delivery person'
      using errcode = '23514';
  end if;

  foreach person in array crew
  loop
    select * into worker from public.profiles where profiles.id = person;
    if not found or worker.is_active is distinct from true then
      raise exception 'delivery personnel must be an active employee'
        using errcode = '23514';
    end if;

    select exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = person
        and roles.code = 'delivery_person'
    )
    into has_role;

    if not has_role then
      raise exception 'assignee must have the delivery personnel role'
        using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.user_branch_assignments
      where user_branch_assignments.user_id = person
        and user_branch_assignments.branch_id = header.branch_id
    ) and not exists (
      select 1
      from public.user_roles
      join public.role_permissions on role_permissions.role_id = user_roles.role_id
      join public.permissions on permissions.id = role_permissions.permission_id
      where user_roles.user_id = person
        and permissions.code in ('branches.access_all', 'delivery_person.godowns.all')
    ) then
      raise exception 'delivery personnel must be assigned to this godown'
        using errcode = '23514';
    end if;
  end loop;

  next_vehicle := coalesce(target_vehicle, header.vehicle_id);
  if next_vehicle is null then
    raise exception 'select a vehicle before assigning delivery'
      using errcode = '23514';
  end if;

  selected_vehicle := app_private.lock_vehicle_for_dispatch(
    next_vehicle, header.id, header.branch_id
  );
  next_vehicle := selected_vehicle.id;

  select coalesce(array_agg(stock_dispatch_assignments.assignee order by
    case when stock_dispatch_assignments.assignee = header.assigned_to then 0 else 1 end,
    stock_dispatch_assignments.assigned_at,
    stock_dispatch_assignments.id
  ), '{}'::uuid[])
  into current_crew
  from public.stock_dispatch_assignments
  where stock_dispatch_assignments.dispatch_id = header.id
    and stock_dispatch_assignments.unassigned_at is null;

  if current_crew = crew
    and header.vehicle_id is not distinct from next_vehicle
    and header.assigned_to is not distinct from crew[1]
  then
    unchanged := true;
  end if;

  if unchanged then
    perform app_private.dispatch_event(
      header.id, 'assigned', header.status, header.status, header.version,
      pg_catalog.jsonb_build_object(
        'assignees', to_jsonb(crew),
        'assignee', crew[1],
        'vehicle_id', next_vehicle,
        'unchanged', true
      ),
      cleaned_key
    );
    return app_private.dispatch_payload(header.id);
  end if;

  -- Close crew members no longer selected.
  update public.stock_dispatch_assignments
  set
    unassigned_at = pg_catalog.clock_timestamp(),
    unassigned_by = auth.uid(),
    reason = 'reassigned'
  where dispatch_id = header.id
    and unassigned_at is null
    and assignee <> all (crew);

  -- Insert missing open rows; refresh vehicle on rows that remain.
  insert into public.stock_dispatch_assignments (
    dispatch_id, assignee, assigned_by, vehicle_id
  )
  select header.id, person, auth.uid(), next_vehicle
  from unnest(crew) as person
  where not exists (
    select 1
    from public.stock_dispatch_assignments
    where stock_dispatch_assignments.dispatch_id = header.id
      and stock_dispatch_assignments.assignee = person
      and stock_dispatch_assignments.unassigned_at is null
  );

  update public.stock_dispatch_assignments
  set vehicle_id = next_vehicle
  where dispatch_id = header.id
    and unassigned_at is null;

  update public.stock_dispatch_requests
  set
    assigned_to = crew[1],
    assigned_by = auth.uid(),
    assigned_at = pg_catalog.clock_timestamp(),
    vehicle_id = next_vehicle,
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'assigned', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object(
      'assignees', to_jsonb(crew),
      'assignee', crew[1],
      'vehicle_id', next_vehicle
    ),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'assign_dispatch_delivery', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object(
      'assignees', to_jsonb(crew),
      'assignee', crew[1],
      'vehicle_id', next_vehicle
    )
  );

  return app_private.dispatch_payload(header.id);
exception
  when unique_violation then
    raise exception 'vehicle is already assigned to an active delivery'
      using errcode = '23514';
end;
$$;

revoke all on function public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid, uuid[])
  from public, anon, service_role;
grant execute on function public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid, uuid[])
  to authenticated;

-- ---------------------------------------------------------------------------
-- List payloads — joined assignee names + crew visibility
-- ---------------------------------------------------------------------------

create or replace function public.list_assigned_deliveries()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not (
    app_private.has_permission('deliveries.execute')
    or app_private.has_permission('deliveries.assign')
    or app_private.has_permission('dispatch.view')
    or app_private.has_permission('deliveries.return_view')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'dispatch',
      'id', header.id,
      'request_number', header.request_number,
      'order_id', header.order_id,
      'order_number', orders.order_number,
      'branch_id', header.branch_id,
      'status', header.status,
      'version', header.version,
      'stock_consumed', header.stock_consumed,
      'assigned_to', header.assigned_to,
      'assigned_to_name', app_private.dispatch_active_assignee_names(header.id),
      'created_at', header.created_at
    ) order by header.assigned_at desc nulls last, header.id)
    from public.stock_dispatch_requests header
    join public.orders on orders.id = header.order_id
    where app_private.dispatch_can_view(header)
      and header.stock_consumed
      and header.status in ('dispatched', 'in_transit', 'delivered', 'exception')
      and (
        app_private.has_permission('deliveries.assign')
        or app_private.has_permission('dispatch.view')
        or app_private.is_active_dispatch_assignee(header)
        or (
          header.return_required
          and app_private.has_permission('deliveries.return_view')
        )
      )
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_dispatch_queue(status_filter text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned text;
  rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  cleaned := nullif(btrim(coalesce(status_filter, '')), '');
  if cleaned is not null and cleaned not in (
    'ready_for_dispatch',
    'preparing',
    'dispatched',
    'in_transit',
    'delivered',
    'exception',
    'cancelled'
  ) then
    raise exception 'dispatch status filter is invalid' using errcode = '23514';
  end if;

  if cleaned is null or cleaned = 'ready_for_dispatch' then
    if app_private.has_permission('dispatch.view')
      or app_private.has_permission('dispatch.confirm')
      or app_private.has_permission('operations.monitor')
    then
      rows := rows || coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', 'handoff',
          'id', stock_picking_requests.id,
          'request_number', stock_picking_requests.request_number,
          'order_id', orders.id,
          'order_number', orders.order_number,
          'branch_id', orders.branch_id,
          'status', 'ready_for_dispatch',
          'picking_version', stock_picking_requests.version,
          'created_at', stock_picking_requests.handed_off_at
        ) order by stock_picking_requests.handed_off_at desc, stock_picking_requests.id)
        from public.stock_picking_requests
        join public.orders on orders.id = stock_picking_requests.order_id
        where stock_picking_requests.status = 'ready_for_dispatch'
          and app_private.can_work_at_branch(orders.branch_id)
          and not exists (
            select 1
            from public.stock_dispatch_requests
            where stock_dispatch_requests.picking_request_id = stock_picking_requests.id
              and stock_dispatch_requests.status is distinct from 'cancelled'
          )
      ), '[]'::jsonb);
    end if;
  end if;

  rows := rows || coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'dispatch',
      'id', header.id,
      'request_number', header.request_number,
      'order_id', header.order_id,
      'order_number', orders.order_number,
      'branch_id', header.branch_id,
      'status', header.status,
      'version', header.version,
      'stock_consumed', header.stock_consumed,
      'assigned_to', header.assigned_to,
      'assigned_to_name', app_private.dispatch_active_assignee_names(header.id),
      'created_at', header.created_at
    ) order by header.updated_at desc, header.id)
    from public.stock_dispatch_requests header
    join public.orders on orders.id = header.order_id
    where app_private.dispatch_can_view(header)
      and (
        cleaned is null
        or (cleaned = 'ready_for_dispatch' and header.status = 'preparing')
        or header.status = cleaned
      )
  ), '[]'::jsonb);

  return coalesce(rows, '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Detail payload — active_assignees + joined names
-- ---------------------------------------------------------------------------

create or replace function app_private.dispatch_payload(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  selected_order public.orders%rowtype;
  picking public.stock_picking_requests%rowtype;
  shipment public.order_shipments%rowtype;
  selected_vehicle public.vehicles%rowtype;
  return_header public.stock_delivery_returns;
begin
  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch;

  if not found or not app_private.dispatch_can_view(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected_order from public.orders where id = header.order_id;
  select * into picking from public.stock_picking_requests where id = header.picking_request_id;
  shipment := app_private.open_shipment_for_picking(header.picking_request_id);
  if header.vehicle_id is not null then
    select * into selected_vehicle from public.vehicles where vehicles.id = header.vehicle_id;
  end if;
  select * into return_header
  from public.stock_delivery_returns
  where stock_delivery_returns.dispatch_id = header.id;

  return pg_catalog.jsonb_build_object(
    'id', header.id,
    'request_number', header.request_number,
    'order_id', header.order_id,
    'order_number', selected_order.order_number,
    'order_status', selected_order.status,
    'order_version', selected_order.version,
    'fulfilment_status', selected_order.fulfilment_status,
    'shop_id', selected_order.shop_id,
    'branch_id', header.branch_id,
    'picking_request_id', header.picking_request_id,
    'picking_request_number', picking.request_number,
    'picking_status', picking.status,
    'picking_version', picking.version,
    'delivery_note_id', header.delivery_note_id,
    'delivery_note_number', (
      select delivery_notes.delivery_note_number
      from public.delivery_notes
      where delivery_notes.id = header.delivery_note_id
    ),
    'delivery_note_status', (
      select delivery_notes.status
      from public.delivery_notes
      where delivery_notes.id = header.delivery_note_id
    ),
    'shipment_id', shipment.id,
    'shipment_number', shipment.shipment_number,
    'shipment_status', shipment.status,
    'shipment_revision', shipment.revision,
    'backorder_id', shipment.backorder_id,
    'status', header.status,
    'version', header.version,
    'stock_consumed', header.stock_consumed,
    'posted_transaction_id', header.posted_transaction_id,
    'physical_return_status', header.physical_return_status,
    'return_required', header.return_required,
    'return_id', return_header.id,
    'return_number', return_header.return_number,
    'return_status', return_header.status,
    'return_version', return_header.version,
    'delivery_outcome', header.delivery_outcome,
    'proof_reference', header.proof_reference,
    'pod_photo_path', header.pod_photo_path,
    'pod_signature_path', header.pod_signature_path,
    'pod_latitude', header.pod_latitude,
    'pod_longitude', header.pod_longitude,
    'pod_geo_accuracy_m', header.pod_geo_accuracy_m,
    'pod_captured_at', header.pod_captured_at,
    'attempted_at', header.attempted_at,
    'assigned_to', header.assigned_to,
    'assigned_to_name', app_private.dispatch_active_assignee_names(header.id),
    'active_assignees', app_private.dispatch_active_assignees_json(header.id),
    'assigned_at', header.assigned_at,
    'vehicle_id', header.vehicle_id,
    'vehicle_registration', selected_vehicle.registration_number,
    'vehicle_name', selected_vehicle.display_name,
    'vehicle_type', selected_vehicle.vehicle_type
  ) || pg_catalog.jsonb_build_object(
    'dispatched_by', header.dispatched_by,
    'dispatched_at', header.dispatched_at,
    'in_transit_at', header.in_transit_at,
    'delivered_at', header.delivered_at,
    'exception_at', header.exception_at,
    'exception_reason', header.exception_reason,
    'recipient_name', header.recipient_name,
    'acknowledgement_notes', header.acknowledgement_notes,
    'acknowledged_at', header.acknowledged_at,
    'cancelled_at', header.cancelled_at,
    'cancellation_reason', header.cancellation_reason,
    'created_by', header.created_by,
    'created_at', header.created_at,
    'updated_at', header.updated_at,
    'cutover', pg_catalog.jsonb_build_object(
      'dual_write_enabled', exists (
        select 1 from public.app_configuration
        where key = 'stock.lots.dual_write_enabled' and value = 'true'::jsonb
      ),
      'aggregate_only_blocked', exists (
        select 1 from public.app_configuration
        where key = 'stock.lots.aggregate_only_blocked' and value = 'true'::jsonb
      )
    ),
    'total_cases', coalesce((
      select sum(q.dispatched_cases)::integer
      from app_private.dispatch_line_quantities(header) q
    ), 0),
    'reservations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_reservations.id,
        'order_line_id', stock_reservations.order_line_id,
        'product_id', stock_reservations.product_id,
        'sku', products.sku,
        'product_name', products.name,
        'crate_id', stock_reservations.crate_id,
        'crate_code', crates.code,
        'zone_code', zones.code,
        'lot_id', stock_reservations.lot_id,
        'manufacturer_lot_code', stock_lots.manufacturer_lot_code,
        'expiry_date', stock_lots.expiry_date,
        'received_on', stock_lots.received_on,
        'lot_status', stock_lots.status,
        'reserved_cases', stock_reservations.reserved_cases,
        'picked_cases', stock_reservations.picked_cases,
        'status', stock_reservations.status
      ) order by products.sku, crates.code, stock_lots.id)
      from public.stock_reservations
      join public.products on products.id = stock_reservations.product_id
      join public.crates on crates.id = stock_reservations.crate_id
      join public.zones on zones.id = crates.zone_id
      join public.stock_lots on stock_lots.id = stock_reservations.lot_id
      where stock_reservations.picking_request_id = header.picking_request_id
        and stock_reservations.status in ('active', 'consumed')
    ), '[]'::jsonb),
    'delivery_lines', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'order_line_id', qty.order_line_id,
        'product_id', qty.product_id,
        'sku', products.sku,
        'product_name', products.name,
        'dispatched_cases', qty.dispatched_cases,
        'delivered_cases', stock_dispatch_outcome_lines.delivered_cases,
        'undelivered_cases', stock_dispatch_outcome_lines.undelivered_cases
      ) order by products.sku, qty.order_line_id)
      from app_private.dispatch_line_quantities(header) qty
      join public.products on products.id = qty.product_id
      left join public.stock_dispatch_outcome_lines
        on stock_dispatch_outcome_lines.dispatch_id = header.id
       and stock_dispatch_outcome_lines.order_line_id = qty.order_line_id
    ), '[]'::jsonb),
    'assignments', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_dispatch_assignments.id,
        'assignee', stock_dispatch_assignments.assignee,
        'assignee_name', profiles.full_name,
        'vehicle_id', stock_dispatch_assignments.vehicle_id,
        'assigned_by', stock_dispatch_assignments.assigned_by,
        'assigned_at', stock_dispatch_assignments.assigned_at,
        'unassigned_at', stock_dispatch_assignments.unassigned_at,
        'reason', stock_dispatch_assignments.reason
      ) order by stock_dispatch_assignments.assigned_at, stock_dispatch_assignments.id)
      from public.stock_dispatch_assignments
      join public.profiles on profiles.id = stock_dispatch_assignments.assignee
      where stock_dispatch_assignments.dispatch_id = header.id
    ), '[]'::jsonb),
    'attempts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_dispatch_delivery_attempts.id,
        'attempt_number', stock_dispatch_delivery_attempts.attempt_number,
        'outcome', stock_dispatch_delivery_attempts.outcome,
        'actor_id', stock_dispatch_delivery_attempts.actor_id,
        'attempted_at', stock_dispatch_delivery_attempts.attempted_at,
        'reason', stock_dispatch_delivery_attempts.reason
      ) order by stock_dispatch_delivery_attempts.attempt_number, stock_dispatch_delivery_attempts.id)
      from public.stock_dispatch_delivery_attempts
      where stock_dispatch_delivery_attempts.dispatch_id = header.id
    ), '[]'::jsonb),
    'events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_dispatch_events.id,
        'event_type', stock_dispatch_events.event_type,
        'actor_id', stock_dispatch_events.actor_id,
        'from_status', stock_dispatch_events.from_status,
        'to_status', stock_dispatch_events.to_status,
        'dispatch_version', stock_dispatch_events.dispatch_version,
        'payload', stock_dispatch_events.payload,
        'created_at', stock_dispatch_events.created_at
      ) order by stock_dispatch_events.created_at, stock_dispatch_events.id)
      from public.stock_dispatch_events
      where stock_dispatch_events.dispatch_id = header.id
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Exception / partial — co-assignees may report
-- ---------------------------------------------------------------------------

create or replace function public.report_dispatch_delivery_exception(
  target_dispatch uuid,
  exception_reason text,
  expected_version integer,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  cleaned_reason text;
  header public.stock_dispatch_requests;
  replay uuid;
  can_report boolean := false;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'exception_recorded', target_dispatch);
  if replay is not null then
    return app_private.dispatch_payload(replay);
  end if;

  perform set_config('app.dispatch_write', 'on', true);

  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if app_private.has_permission('dispatch.exception')
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    can_report := true;
  end if;
  if app_private.has_permission('deliveries.execute')
    and app_private.is_active_dispatch_assignee(header)
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    can_report := true;
  end if;
  if not can_report then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status = 'exception' then
    return app_private.dispatch_payload(header.id);
  end if;

  if header.stock_consumed is distinct from true
    or header.status not in ('dispatched', 'in_transit')
  then
    raise exception 'a delivery exception requires dispatched stock'
      using errcode = '23514';
  end if;

  cleaned_reason := btrim(coalesce(exception_reason, ''));
  if char_length(cleaned_reason) not between 1 and 500 then
    raise exception 'exception reason is required' using errcode = '23514';
  end if;

  perform app_private.write_dispatch_outcome_lines(header, 'failed', null);

  update public.stock_dispatch_requests
  set
    status = 'exception',
    delivery_outcome = 'failed',
    exception_reason = cleaned_reason,
    exception_at = pg_catalog.clock_timestamp(),
    attempted_at = coalesce(header.attempted_at, pg_catalog.clock_timestamp()),
    physical_return_status = 'pending_verification',
    return_required = true,
    version = header.version + 1
  where id = header.id;

  perform app_private.record_delivery_attempt(
    header, 'failed', cleaned_reason,
    pg_catalog.jsonb_build_object(
      'physical_return_status', 'pending_verification',
      'stock_restored', false
    )
  );

  perform app_private.dispatch_event(
    header.id, 'exception_recorded', header.status, 'exception', header.version + 1,
    pg_catalog.jsonb_build_object(
      'reason', cleaned_reason,
      'delivery_outcome', 'failed',
      'physical_return_status', 'pending_verification',
      'return_required', true,
      'stock_restored', false
    ),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'report_dispatch_delivery_exception', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object(
      'reason', cleaned_reason,
      'physical_return_status', 'pending_verification',
      'return_required', true
    )
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

create or replace function public.record_partial_dispatch_delivery(
  target_dispatch uuid,
  delivered_lines jsonb,
  exception_reason text,
  expected_version integer,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  cleaned_reason text;
  header public.stock_dispatch_requests;
  replay uuid;
  can_report boolean := false;
  delivered_by_line jsonb := '{}'::jsonb;
  entry jsonb;
  line_id text;
  line_qty integer;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'partial_recorded', target_dispatch);
  if replay is not null then
    return app_private.dispatch_payload(replay);
  end if;

  perform set_config('app.dispatch_write', 'on', true);

  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if app_private.has_permission('dispatch.exception')
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    can_report := true;
  end if;
  if app_private.has_permission('deliveries.execute')
    and app_private.is_active_dispatch_assignee(header)
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    can_report := true;
  end if;
  if not can_report then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status in ('delivered', 'exception') then
    raise exception 'delivery outcome is already recorded' using errcode = '23514';
  end if;

  if header.stock_consumed is distinct from true
    or header.status not in ('dispatched', 'in_transit')
  then
    raise exception 'partial delivery requires dispatched stock'
      using errcode = '23514';
  end if;

  cleaned_reason := btrim(coalesce(exception_reason, ''));
  if char_length(cleaned_reason) not between 1 and 500 then
    raise exception 'exception reason is required' using errcode = '23514';
  end if;

  if jsonb_typeof(delivered_lines) is distinct from 'array'
    or jsonb_array_length(delivered_lines) < 1
  then
    raise exception 'partial delivery requires line quantities' using errcode = '23514';
  end if;

  for entry in select jsonb_array_elements(delivered_lines)
  loop
    line_id := entry ->> 'order_line_id';
    begin
      line_qty := (entry ->> 'delivered_cases')::integer;
    exception
      when invalid_text_representation then
        raise exception 'delivered quantity is invalid' using errcode = '23514';
    end;
    if line_id is null or line_id !~ '^[0-9a-f-]{36}$' then
      raise exception 'delivered quantity is invalid' using errcode = '23514';
    end if;
    delivered_by_line := delivered_by_line || pg_catalog.jsonb_build_object(line_id, line_qty);
  end loop;

  perform app_private.write_dispatch_outcome_lines(header, 'partial', delivered_by_line);

  update public.stock_dispatch_requests
  set
    status = 'exception',
    delivery_outcome = 'partial',
    exception_reason = cleaned_reason,
    exception_at = pg_catalog.clock_timestamp(),
    attempted_at = coalesce(header.attempted_at, pg_catalog.clock_timestamp()),
    physical_return_status = 'pending_verification',
    return_required = true,
    version = header.version + 1
  where id = header.id;

  perform app_private.record_delivery_attempt(
    header, 'partial', cleaned_reason,
    pg_catalog.jsonb_build_object(
      'delivered_lines', delivered_lines,
      'physical_return_status', 'pending_verification',
      'stock_restored', false
    )
  );

  perform app_private.dispatch_event(
    header.id, 'partial_recorded', header.status, 'exception', header.version + 1,
    pg_catalog.jsonb_build_object(
      'reason', cleaned_reason,
      'delivery_outcome', 'partial',
      'physical_return_status', 'pending_verification',
      'return_required', true,
      'stock_restored', false
    ),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'record_partial_dispatch_delivery', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object(
      'reason', cleaned_reason,
      'return_required', true
    )
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Damage transit — co-assignees
-- ---------------------------------------------------------------------------

create or replace function app_private.assert_damage_create_auth(
  scenario text,
  target_godown uuid,
  target_dispatch uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  gm_transit boolean;
  driver_transit boolean;
  godown_active boolean;
  shop_return_salesperson boolean;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if scenario = 'transit' then
    select *
    into header
    from public.stock_dispatch_requests
    where stock_dispatch_requests.id = target_dispatch;

    if not found or header.branch_id is distinct from target_godown then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    if not header.stock_consumed then
      raise exception 'transit damage requires a consumed dispatch'
        using errcode = '23514';
    end if;

    if header.status not in ('dispatched', 'in_transit', 'delivered', 'exception') then
      raise exception 'dispatch is not eligible for transit damage'
        using errcode = '23514';
    end if;

    if not app_private.can_complete_consumed_delivery_at_branch(target_godown) then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    gm_transit := app_private.has_permission('damage.record');
    driver_transit := app_private.has_permission('deliveries.execute')
      and app_private.is_active_dispatch_assignee(header);

    if not gm_transit and not driver_transit then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    return;
  end if;

  if scenario = 'shop_return' then
    shop_return_salesperson :=
      app_private.has_permission('damage.shop_return.record')
      and not app_private.has_permission('damage.verify');

    if shop_return_salesperson then
      perform app_private.assert_shop_return_receive_godown(target_godown);
      return;
    end if;

    if not app_private.has_permission('damage.record') then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    if not app_private.can_work_at_branch(target_godown) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    select branches.is_active
    into godown_active
    from public.branches
    where branches.id = target_godown;
    if godown_active is not true then
      raise exception 'godown is inactive' using errcode = '23514';
    end if;
    if not app_private.has_permission('damage.verify') then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    return;
  end if;

  if not app_private.has_permission('damage.record') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if scenario in ('refill_supply', 'unloading') then
    perform app_private.assert_operational_active_branch(target_godown);
  else
    if not app_private.can_work_at_branch(target_godown) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    select branches.is_active
    into godown_active
    from public.branches
    where branches.id = target_godown;
    if godown_active is not true then
      raise exception 'godown is inactive' using errcode = '23514';
    end if;
  end if;

  if scenario in ('refill_supply', 'unloading') then
    if not (
      app_private.has_permission('receiving.execute')
      or app_private.has_permission('damage.verify')
    ) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif scenario = 'loading' then
    if not (
      app_private.has_permission('loading.assist')
      or app_private.has_permission('damage.verify')
    ) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif scenario = 'storage' then
    null;
  else
    raise exception 'damage scenario is invalid' using errcode = '23514';
  end if;
end;
$$;

create or replace function app_private.can_view_damage_report(
  target_godown uuid,
  scenario text,
  reporter uuid,
  target_dispatch uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
begin
  if auth.uid() is null then
    return false;
  end if;

  if app_private.has_permission('operations.monitor') then
    return true;
  end if;

  if app_private.has_permission('damage.read')
    and app_private.can_work_at_branch(target_godown)
  then
    return true;
  end if;

  if scenario = 'shop_return'
    and reporter = auth.uid()
    and app_private.has_permission('damage.shop_return.record')
  then
    return true;
  end if;

  if scenario = 'transit'
    and reporter = auth.uid()
    and app_private.has_permission('deliveries.execute')
    and target_dispatch is not null
  then
    select * into header
    from public.stock_dispatch_requests
    where stock_dispatch_requests.id = target_dispatch
      and stock_dispatch_requests.branch_id = target_godown;
    if found and app_private.is_active_dispatch_assignee(header) then
      return true;
    end if;
  end if;

  return false;
end;
$$;

-- Transit picker: allow any active crew member (not only header.assigned_to).
create or replace function public.list_damage_report_sources(scenario text, target_godown uuid, search_text text DEFAULT NULL::text, page integer DEFAULT 1, page_size integer DEFAULT 50, catalog_search text DEFAULT NULL::text, catalog_page integer DEFAULT 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_scenario text := pg_catalog.lower(pg_catalog.btrim(coalesce(scenario, '')));
  cleaned_search text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(search_text, ''))), '');
  cleaned_catalog text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(catalog_search, ''))), '');
  safe_page integer := greatest(coalesce(page, 1), 1);
  safe_size integer := least(greatest(coalesce(page_size, 50), 1), 50);
  safe_catalog_page integer := greatest(coalesce(catalog_page, 1), 1);
  total_count integer := 0;
  product_total integer := 0;
  items jsonb := '[]'::jsonb;
  catalogs jsonb := '{}'::jsonb;
  salesperson_only boolean;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_godown is null then
    raise exception 'godown is required' using errcode = '23514';
  end if;

  if cleaned_scenario not in (
    'refill_supply', 'unloading', 'storage', 'loading', 'transit', 'shop_return'
  ) then
    raise exception 'damage scenario is invalid' using errcode = '23514';
  end if;

  if cleaned_scenario = 'transit' then
    if not (
      app_private.has_permission('damage.record')
      or app_private.has_permission('deliveries.execute')
    ) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    if not app_private.can_complete_consumed_delivery_at_branch(target_godown) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  else
    perform app_private.assert_damage_create_auth(cleaned_scenario, target_godown, null);
  end if;

  if cleaned_search is not null then
    cleaned_search := replace(replace(replace(cleaned_search, '\', '\\'), '%', '\%'), '_', '\_');
  end if;
  if cleaned_catalog is not null then
    cleaned_catalog := replace(replace(replace(cleaned_catalog, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  salesperson_only :=
    cleaned_scenario = 'shop_return'
    and app_private.has_permission('damage.shop_return.record')
    and not app_private.has_permission('damage.verify');

  if cleaned_scenario in ('refill_supply', 'unloading') then
    select count(*) into total_count
    from public.stock_receipts
    where stock_receipts.godown_id = target_godown
      and stock_receipts.status = 'posted'
      and exists (
        select 1 from public.stock_receipt_lines
        where stock_receipt_lines.receipt_id = stock_receipts.id
          and stock_receipt_lines.damaged_cases > 0
      )
      and (
        cleaned_search is null
        or pg_catalog.lower(stock_receipts.receipt_number) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', stock_receipts.id,
        'kind', 'receipt',
        'label', stock_receipts.receipt_number,
        'godown_id', stock_receipts.godown_id,
        'receipt_id', stock_receipts.id,
        'received_date', stock_receipts.received_date,
        'supplier_name', suppliers.name,
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'receipt_line_id', stock_receipt_lines.id,
            'product_id', stock_receipt_lines.product_id,
            'product_sku', products.sku,
            'product_name', products.name,
            'crate_id', stock_receipt_lines.destination_crate_id,
            'crate_code', crates.code,
            'damaged_cases', stock_receipt_lines.damaged_cases,
            'already_reported', app_private.damage_open_receipt_qty(stock_receipt_lines.id, null),
            'remaining_cases', greatest(
              stock_receipt_lines.damaged_cases
              - app_private.damage_open_receipt_qty(stock_receipt_lines.id, null),
              0
            )
          ) order by stock_receipt_lines.id)
          from public.stock_receipt_lines
          join public.products on products.id = stock_receipt_lines.product_id
          left join public.crates on crates.id = stock_receipt_lines.destination_crate_id
          where stock_receipt_lines.receipt_id = stock_receipts.id
            and stock_receipt_lines.damaged_cases > 0
        ), '[]'::jsonb)
      ) as item
      from public.stock_receipts
      join public.suppliers on suppliers.id = stock_receipts.supplier_id
      where stock_receipts.godown_id = target_godown
        and stock_receipts.status = 'posted'
        and exists (
          select 1 from public.stock_receipt_lines
          where stock_receipt_lines.receipt_id = stock_receipts.id
            and stock_receipt_lines.damaged_cases > 0
        )
        and (
          cleaned_search is null
          or pg_catalog.lower(stock_receipts.receipt_number) like '%' || cleaned_search || '%' escape '\'
        )
      order by stock_receipts.received_date desc, stock_receipts.id desc
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;
  elsif cleaned_scenario = 'storage' then
    total_count := 1;
    items := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id', target_godown,
        'kind', 'godown',
        'label', (select branches.name from public.branches where branches.id = target_godown),
        'godown_id', target_godown
      )
    );
    catalogs := app_private.build_damage_storage_catalogs(target_godown);
  elsif cleaned_scenario = 'loading' then
    select count(*) into total_count
    from public.stock_picking_requests
    where stock_picking_requests.branch_id = target_godown
      and stock_picking_requests.status in ('allocated', 'picking', 'picked', 'ready_for_dispatch')
      and (
        cleaned_search is null
        or pg_catalog.lower(stock_picking_requests.request_number) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', stock_picking_requests.id,
        'kind', 'picking',
        'label', stock_picking_requests.request_number,
        'godown_id', stock_picking_requests.branch_id,
        'picking_request_id', stock_picking_requests.id,
        'dispatch_id', preparing.id,
        'order_id', stock_picking_requests.order_id,
        'status', stock_picking_requests.status,
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'product_id', grain.product_id,
            'product_sku', products.sku,
            'product_name', products.name,
            'crate_id', grain.crate_id,
            'crate_code', crates.code,
            'lot_id', grain.lot_id,
            'reserved_cases', grain.reserved_cases
          ) order by products.sku)
          from (
            select
              stock_reservations.product_id,
              stock_reservations.crate_id,
              stock_reservations.lot_id,
              sum(stock_reservations.reserved_cases)::integer as reserved_cases
            from public.stock_reservations
            where stock_reservations.picking_request_id = stock_picking_requests.id
              and stock_reservations.status = 'active'
            group by stock_reservations.product_id, stock_reservations.crate_id, stock_reservations.lot_id
          ) grain
          join public.products on products.id = grain.product_id
          join public.crates on crates.id = grain.crate_id
        ), '[]'::jsonb)
      ) as item
      from public.stock_picking_requests
      left join public.stock_dispatch_requests preparing
        on preparing.picking_request_id = stock_picking_requests.id
        and preparing.status = 'preparing'
        and preparing.stock_consumed = false
      where stock_picking_requests.branch_id = target_godown
        and stock_picking_requests.status in ('allocated', 'picking', 'picked', 'ready_for_dispatch')
        and (
          cleaned_search is null
          or pg_catalog.lower(stock_picking_requests.request_number) like '%' || cleaned_search || '%' escape '\'
        )
      order by stock_picking_requests.created_at desc, stock_picking_requests.id desc
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;
  elsif cleaned_scenario = 'transit' then
    select count(*) into total_count
    from public.stock_dispatch_requests
    where stock_dispatch_requests.branch_id = target_godown
      and stock_dispatch_requests.stock_consumed
      and stock_dispatch_requests.status in ('dispatched', 'in_transit', 'delivered', 'exception')
      and (
        app_private.has_permission('damage.record')
        or app_private.is_active_dispatch_assignee(stock_dispatch_requests)
      )
      and (
        cleaned_search is null
        or pg_catalog.lower(stock_dispatch_requests.request_number) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', stock_dispatch_requests.id,
        'kind', 'dispatch_consumed',
        'label', stock_dispatch_requests.request_number,
        'godown_id', stock_dispatch_requests.branch_id,
        'dispatch_id', stock_dispatch_requests.id,
        'picking_request_id', stock_dispatch_requests.picking_request_id,
        'order_id', stock_dispatch_requests.order_id,
        'status', stock_dispatch_requests.status,
        'assigned_to', stock_dispatch_requests.assigned_to,
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'product_id', grain.product_id,
            'product_sku', products.sku,
            'product_name', products.name,
            'crate_id', grain.crate_id,
            'crate_code', crates.code,
            'lot_id', grain.lot_id,
            'reserved_cases', grain.reserved_cases
          ) order by products.sku)
          from (
            select
              stock_reservations.product_id,
              stock_reservations.crate_id,
              stock_reservations.lot_id,
              sum(stock_reservations.reserved_cases)::integer as reserved_cases
            from public.stock_reservations
            where stock_reservations.picking_request_id = stock_dispatch_requests.picking_request_id
              and stock_reservations.status in ('active', 'consumed')
            group by stock_reservations.product_id, stock_reservations.crate_id, stock_reservations.lot_id
          ) grain
          join public.products on products.id = grain.product_id
          join public.crates on crates.id = grain.crate_id
        ), '[]'::jsonb)
      ) as item
      from public.stock_dispatch_requests
      where stock_dispatch_requests.branch_id = target_godown
        and stock_dispatch_requests.stock_consumed
        and stock_dispatch_requests.status in ('dispatched', 'in_transit', 'delivered', 'exception')
        and (
          app_private.has_permission('damage.record')
          or app_private.is_active_dispatch_assignee(stock_dispatch_requests)
        )
        and (
          cleaned_search is null
          or pg_catalog.lower(stock_dispatch_requests.request_number) like '%' || cleaned_search || '%' escape '\'
        )
      order by stock_dispatch_requests.created_at desc, stock_dispatch_requests.id desc
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;
  elsif cleaned_scenario = 'shop_return' then
    select count(*) into total_count
    from public.shops
    where shops.is_active
      and (
        not salesperson_only
        or app_private.salesperson_assigned_to_shop(shops.id)
      )
      and (
        cleaned_search is null
        or pg_catalog.lower(shops.name) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', shops.id,
        'kind', 'shop',
        'label', shops.name,
        'godown_id', target_godown,
        'shop_id', shops.id
      ) as item
      from public.shops
      where shops.is_active
        and (
          not salesperson_only
          or app_private.salesperson_assigned_to_shop(shops.id)
        )
        and (
          cleaned_search is null
          or pg_catalog.lower(shops.name) like '%' || cleaned_search || '%' escape '\'
        )
      order by shops.name, shops.id
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;

    select count(*)::integer into product_total
    from public.products
    where products.is_active
      and (
        cleaned_catalog is null
        or pg_catalog.lower(products.sku) like '%' || cleaned_catalog || '%' escape '\'
        or pg_catalog.lower(products.name) like '%' || cleaned_catalog || '%' escape '\'
      );

    catalogs := pg_catalog.jsonb_build_object(
      'crates', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', crates.id,
          'code', crates.code,
          'name', crates.name,
          'zone_code', zones.code
        ) order by crates.code)
        from public.crates
        join public.zones on zones.id = crates.zone_id
        where zones.branch_id = target_godown
          and crates.is_active
          and crates.location_role is distinct from 'quarantine'
      ), '[]'::jsonb),
      'products', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', listed.id,
          'sku', listed.sku,
          'name', listed.name
        ))
        from (
          select products.id, products.sku, products.name
          from public.products
          where products.is_active
            and (
              cleaned_catalog is null
              or pg_catalog.lower(products.sku) like '%' || cleaned_catalog || '%' escape '\'
              or pg_catalog.lower(products.name) like '%' || cleaned_catalog || '%' escape '\'
            )
          order by products.sku, products.id
          offset (safe_catalog_page - 1) * safe_size
          limit safe_size
        ) listed
      ), '[]'::jsonb),
      'products_total', product_total,
      'products_page', safe_catalog_page
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'total', total_count,
    'page', safe_page,
    'page_size', safe_size,
    'items', coalesce(items, '[]'::jsonb),
    'catalogs', catalogs
  );
end;
$$;

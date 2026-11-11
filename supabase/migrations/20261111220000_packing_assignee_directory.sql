-- Packer assignment UX: directory of picking.execute users, and readable
-- assignee fields on packing detail payloads.

create or replace function public.list_packing_assignees()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Managers who can assign also need the pick-list of eligible packers.
  if not (
    app_private.has_permission('picking.manage')
    or app_private.has_permission('picking.allocate')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', profiles.id,
      'full_name', profiles.full_name,
      'email', profiles.email,
      'employee_code', profiles.employee_code
    ) order by
      nullif(pg_catalog.btrim(profiles.full_name), ''),
      profiles.email,
      profiles.id
    )
    from public.profiles
    where profiles.is_active
      and exists (
        select 1
        from public.user_roles
        join public.role_permissions
          on role_permissions.role_id = user_roles.role_id
        join public.permissions
          on permissions.id = role_permissions.permission_id
        where user_roles.user_id = profiles.id
          and permissions.code = 'picking.execute'
      )
  ), '[]'::jsonb);
end;
$$;

comment on function public.list_packing_assignees() is
  'Active users with picking.execute for Assign packer dropdowns.';

revoke all on function public.list_packing_assignees()
  from public, anon, service_role;
grant execute on function public.list_packing_assignees() to authenticated;

create or replace function app_private.picking_payload(target_request uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  header public.stock_picking_requests;
  selected_order public.orders%rowtype;
  note public.delivery_notes%rowtype;
  shipment public.order_shipments%rowtype;
  assignee_name text;
  assignee_email text;
begin
  select *
    into header
  from public.stock_picking_requests
  where id = target_request;

  if not found or not app_private.picking_can_view(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected_order from public.orders where id = header.order_id;
  note := app_private.open_delivery_note_for_order(header.order_id);
  shipment := app_private.open_shipment_for_picking(header.id);

  if header.assigned_to is not null then
    select profiles.full_name, profiles.email
      into assignee_name, assignee_email
    from public.profiles
    where profiles.id = header.assigned_to;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', header.id,
    'request_number', header.request_number,
    'order_id', header.order_id,
    'order_number', selected_order.order_number,
    'order_status', selected_order.status,
    'order_version', selected_order.version,
    'shop_id', selected_order.shop_id,
    'branch_id', header.branch_id,
    'status', header.status,
    'version', header.version,
    'assigned_to', header.assigned_to,
    'assigned_to_name', assignee_name,
    'assigned_to_email', assignee_email,
    'created_by', header.created_by,
    'started_at', header.started_at,
    'completed_at', header.completed_at,
    'handed_off_at', header.handed_off_at,
    'cancelled_at', header.cancelled_at,
    'cancellation_reason', header.cancellation_reason,
    'blocked_reason', header.blocked_reason,
    'created_at', header.created_at,
    'updated_at', header.updated_at,
    'delivery_note_status', note.status,
    'fulfilment', app_private.picking_fulfilment_snapshot(header.id),
    -- Thin summary so assigned pickers can still load the task. Full lots
    -- stay on get_shipment / get_order for GM and Accounts.
    'open_shipment', case
      when shipment.id is null then null
      else pg_catalog.jsonb_build_object(
        'id', shipment.id,
        'shipment_number', shipment.shipment_number,
        'status', shipment.status,
        'revision', shipment.revision,
        'version', shipment.version,
        'delivery_note_id', shipment.delivery_note_id,
        'dispatch_request_id', shipment.dispatch_request_id,
        'backorder_id', shipment.backorder_id,
        'gm_confirmed_at', shipment.gm_confirmed_at,
        'accounts_approved_at', shipment.accounts_approved_at,
        'ordered_cases', coalesce((
          select sum(order_shipment_lines.ordered_cases)::integer
          from public.order_shipment_lines
          where order_shipment_lines.shipment_id = shipment.id
        ), 0),
        'picked_cases', coalesce((
          select sum(order_shipment_lines.picked_cases)::integer
          from public.order_shipment_lines
          where order_shipment_lines.shipment_id = shipment.id
        ), 0),
        'approved_cases', coalesce((
          select sum(order_shipment_lines.approved_cases)::integer
          from public.order_shipment_lines
          where order_shipment_lines.shipment_id = shipment.id
        ), 0)
      )
    end,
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
        'remaining_cases', stock_reservations.reserved_cases - stock_reservations.picked_cases,
        'status', stock_reservations.status
      ) order by products.sku, crates.code, stock_lots.id)
      from public.stock_reservations
      join public.products on products.id = stock_reservations.product_id
      join public.crates on crates.id = stock_reservations.crate_id
      join public.zones on zones.id = crates.zone_id
      join public.stock_lots on stock_lots.id = stock_reservations.lot_id
      where stock_reservations.picking_request_id = header.id
    ), '[]'::jsonb),
    'exceptions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_picking_exceptions.id,
        'reservation_id', stock_picking_exceptions.reservation_id,
        'exception_type', stock_picking_exceptions.exception_type,
        'message', stock_picking_exceptions.message,
        'quantity', stock_picking_exceptions.quantity,
        'created_at', stock_picking_exceptions.created_at
      ) order by stock_picking_exceptions.created_at, stock_picking_exceptions.id)
      from public.stock_picking_exceptions
      where stock_picking_exceptions.picking_request_id = header.id
    ), '[]'::jsonb),
    'events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_picking_events.id,
        'event_type', stock_picking_events.event_type,
        'actor_id', stock_picking_events.actor_id,
        'from_status', stock_picking_events.from_status,
        'to_status', stock_picking_events.to_status,
        'request_version', stock_picking_events.request_version,
        'payload', stock_picking_events.payload,
        'created_at', stock_picking_events.created_at
      ) order by stock_picking_events.created_at, stock_picking_events.id)
      from public.stock_picking_events
      where stock_picking_events.picking_request_id = header.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function app_private.picking_payload(uuid)
  from public, anon, authenticated, service_role;

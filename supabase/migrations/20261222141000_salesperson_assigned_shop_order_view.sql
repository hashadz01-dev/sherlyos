-- A salesperson follows shop orders through delivery, including orders
-- Accounts created for an assigned shop. Capture, edit, and cancel stay
-- limited to the creator. Delivery progress is returned with the order
-- so the salesperson can read the procedure without opening a warehouse note.

create or replace function app_private.can_view_order(target_order uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.orders
    where orders.id = target_order
      and (
        (select app_private.has_permission('operations.monitor'))
        or (select app_private.has_permission('orders.verify'))
        or (
          (select app_private.has_permission('orders.capture'))
          and orders.created_by = (select auth.uid())
        )
        -- Assigned-shop orders, so Collection and Orders can open delivery progress.
        or (
          (select app_private.has_permission('orders.capture'))
          and (select app_private.salesperson_assigned_to_shop(orders.shop_id))
        )
      )
  );
$$;

comment on function app_private.can_view_order(uuid) is
  'Order read gate. Admin monitors all. Accounts verify. A capturer sees orders they created. A salesperson also sees orders for shops assigned to that login.';

create or replace function public.get_order(target_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  note public.delivery_notes%rowtype;
  picking public.stock_picking_requests%rowtype;
  shipment public.order_shipments%rowtype;
  dispatch public.stock_dispatch_requests%rowtype;
  cutover text[];
  backorder public.orders%rowtype;
  selected public.orders%rowtype;
begin
  if target_order is null or not app_private.can_view_order(target_order) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected
  from public.orders
  where orders.id = target_order;

  note := app_private.open_delivery_note_for_order(target_order);
  picking := app_private.open_picking_request_for_order(target_order);
  cutover := app_private.picking_cutover_blockers();
  if picking.id is not null then
    shipment := app_private.open_shipment_for_picking(picking.id);
  end if;

  -- Latest live dispatch is the delivery step the shop order is on.
  select *
  into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.order_id = target_order
    and stock_dispatch_requests.status is distinct from 'cancelled'
  order by stock_dispatch_requests.created_at desc, stock_dispatch_requests.id desc
  limit 1;

  select * into backorder
  from public.orders
  where orders.parent_order_id = target_order
    and orders.status is distinct from 'cancelled'
  order by orders.created_at desc
  limit 1;

  return pg_catalog.jsonb_build_object(
    'order',
    app_private.order_row_with_actor_names(selected)
      || pg_catalog.jsonb_build_object(
        'shop_name', (
          select shops.name
          from public.shops
          where shops.id = selected.shop_id
        )
      ),
    'lines',
    coalesce(
      (
        select pg_catalog.jsonb_agg(
          to_jsonb(order_lines)
            || pg_catalog.jsonb_build_object(
              'sku', products.sku,
              'product_name', products.name
            )
          order by order_lines.created_at
        )
        from public.order_lines
        join public.products on products.id = order_lines.product_id
        where order_lines.order_id = target_order
      ),
      '[]'::jsonb
    ),
    'events',
    coalesce(
      (
        select pg_catalog.jsonb_agg(to_jsonb(order_events) order by order_events.created_at)
        from public.order_events
        where order_events.order_id = target_order
      ),
      '[]'::jsonb
    ),
    'open_delivery_note',
    case
      when note.id is null then null
      else pg_catalog.jsonb_build_object(
        'id', note.id,
        'delivery_note_number', note.delivery_note_number,
        'status', note.status,
        'version', note.version,
        'acknowledged_at', note.acknowledged_at,
        'acknowledged_by', note.acknowledged_by
      )
    end,
    'open_picking_request',
    case
      when picking.id is null then null
      else pg_catalog.jsonb_build_object(
        'id', picking.id,
        'request_number', picking.request_number,
        'status', picking.status,
        'version', picking.version,
        'fulfilment', app_private.picking_fulfilment_snapshot(picking.id)
      )
    end,
    'open_shipment',
    case
      when shipment.id is null then null
      else app_private.shipment_payload(shipment.id)
    end,
    'delivery_progress',
    case
      when dispatch.id is null then null
      else pg_catalog.jsonb_build_object(
        'id', dispatch.id,
        'request_number', dispatch.request_number,
        'status', dispatch.status,
        'dispatched_at', dispatch.dispatched_at,
        'in_transit_at', dispatch.in_transit_at,
        'delivered_at', dispatch.delivered_at,
        'recipient_name', dispatch.recipient_name,
        'delivery_outcome', dispatch.delivery_outcome,
        'exception_reason', dispatch.exception_reason
      )
    end,
    'linked_backorder',
    case
      when backorder.id is null then null
      else pg_catalog.jsonb_build_object(
        'id', backorder.id,
        'order_number', backorder.order_number,
        'status', backorder.status,
        'fulfilment_status', backorder.fulfilment_status,
        'source', backorder.source
      )
    end,
    'picking_cutover',
    pg_catalog.jsonb_build_object(
      'dual_write_enabled', exists (
        select 1 from public.app_configuration
        where key = 'stock.lots.dual_write_enabled' and value = 'true'::jsonb
      ),
      'aggregate_only_blocked', exists (
        select 1 from public.app_configuration
        where key = 'stock.lots.aggregate_only_blocked' and value = 'true'::jsonb
      ),
      'blockers', to_jsonb(coalesce(cutover, '{}'::text[]))
    )
  );
end;
$$;

comment on function public.get_order(uuid) is
  'Order detail with actor names, shop_name, line sku/product_name, and delivery progress for every caller who can view the order.';

comment on function public.list_orders(text) is
  'Orders visible to the caller, including status actor display names. Admin monitors all. Accounts verifies. A capturer sees orders they created. A salesperson also sees orders for assigned shops.';

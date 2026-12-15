-- Office Manager order screens need product labels.
-- 1) Grant catalog read for list pickers / ATP maps.
-- 2) Embed sku + product_name on get_order lines so any order viewer
--    sees names even when products.read is missing.

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'office_manager'
  and permissions.code = 'products.read'
on conflict do nothing;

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
  'Order detail with actor names, shop_name, and line sku/product_name for viewers without products catalog grants.';

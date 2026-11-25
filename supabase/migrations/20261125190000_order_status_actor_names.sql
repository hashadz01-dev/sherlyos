-- Surface who owns each order status on list/detail payloads.
-- Status badges need created/submitted/verified/held/cancelled display names.

create or replace function app_private.order_row_with_actor_names(selected public.orders)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(selected) || pg_catalog.jsonb_build_object(
    'created_by_name', (
      select nullif(pg_catalog.btrim(profiles.full_name), '')
      from public.profiles
      where profiles.id = selected.created_by
    ),
    'submitted_by_name', (
      select nullif(pg_catalog.btrim(profiles.full_name), '')
      from public.profiles
      where profiles.id = selected.submitted_by
    ),
    'verified_by_name', (
      select nullif(pg_catalog.btrim(profiles.full_name), '')
      from public.profiles
      where profiles.id = selected.verified_by
    ),
    'held_by_name', (
      select nullif(pg_catalog.btrim(profiles.full_name), '')
      from public.profiles
      where profiles.id = selected.held_by
    ),
    'cancelled_by_name', (
      select nullif(pg_catalog.btrim(profiles.full_name), '')
      from public.profiles
      where profiles.id = selected.cancelled_by
    )
  );
$$;

revoke all on function app_private.order_row_with_actor_names(public.orders) from public, anon, authenticated;

comment on function app_private.order_row_with_actor_names(public.orders) is
  'Order jsonb plus profile full names for status actors (created/submitted/verified/held/cancelled).';

create or replace function public.list_orders(status_filter text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.btrim(coalesce(status_filter, '')), '');
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('operations.monitor'))
      or (select app_private.has_permission('orders.verify'))
      or (select app_private.has_permission('orders.capture'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if cleaned is not null
    and cleaned not in ('draft', 'submitted', 'held', 'verified', 'cancelled')
  then
    raise exception 'order status is invalid' using errcode = '23514';
  end if;

  return coalesce(
    (
      select pg_catalog.jsonb_agg(
        app_private.order_row_with_actor_names(orders)
        order by orders.created_at desc
      )
      from public.orders
      where (select app_private.can_view_order(orders.id))
        and (cleaned is null or orders.status = cleaned)
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_orders(text) from public, anon;
grant execute on function public.list_orders(text) to authenticated;

comment on function public.list_orders(text) is
  'Orders visible to the caller, including status actor display names. Admin monitors all. Accounts sees assigned godowns. A capturer sees orders they created.';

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
    app_private.order_row_with_actor_names(selected),
    'lines',
    coalesce(
      (
        select pg_catalog.jsonb_agg(to_jsonb(order_lines) order by order_lines.created_at)
        from public.order_lines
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

revoke all on function public.get_order(uuid) from public, anon;
grant execute on function public.get_order(uuid) to authenticated;

comment on function public.get_order(uuid) is
  'One visible order with lines, events, and status actor display names. Hidden orders are not authorized.';

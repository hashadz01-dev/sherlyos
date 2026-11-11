-- Packing queue: expose delivery note number so pending rows are not blank
-- in Reference before a packing request number exists.

create or replace function public.list_picking_requests(status_filter text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.btrim(coalesce(status_filter, '')), '');
begin
  if cleaned is not null and cleaned is distinct from 'pending_allocation'
    and cleaned not in (
      'allocated', 'picking', 'picked', 'ready_for_dispatch', 'cancelled', 'blocked'
    )
  then
    raise exception 'picking status is invalid' using errcode = '23514';
  end if;

  if cleaned is not distinct from 'pending_allocation' then
    if not (
      app_private.has_permission('picking.allocate')
      or app_private.has_permission('picking.manage')
      or app_private.has_permission('operations.monitor')
    ) then
      return '[]'::jsonb;
    end if;

    return coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', 'pending_order',
        'order_id', orders.id,
        'order_number', orders.order_number,
        'order_status', orders.status,
        'order_version', orders.version,
        'branch_id', orders.branch_id,
        'shop_id', orders.shop_id,
        'created_at', orders.verified_at,
        'status', 'pending_allocation',
        'delivery_note_status', 'acknowledged',
        'delivery_note_number', (
          app_private.open_delivery_note_for_order(orders.id)
        ).delivery_note_number,
        'ordered_cases', (
          select coalesce(sum(order_lines.requested_cases), 0)
          from public.order_lines
          where order_lines.order_id = orders.id
        ),
        'allocated_cases', 0,
        'picked_cases', 0,
        'shortfall_cases', (
          select coalesce(sum(order_lines.requested_cases), 0)
          from public.order_lines
          where order_lines.order_id = orders.id
        ),
        'has_shortage', false
      ) order by orders.verified_at, orders.order_number)
      from public.orders
      where orders.status = 'verified'
        and app_private.can_work_at_branch(orders.branch_id)
        and app_private.order_has_acknowledged_delivery_note(orders.id)
        and not exists (
          select 1 from public.stock_picking_requests
          where stock_picking_requests.order_id = orders.id
            and stock_picking_requests.status is distinct from 'cancelled'
        )
    ), '[]'::jsonb);
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'picking_request',
      'id', header.id,
      'request_number', header.request_number,
      'order_id', header.order_id,
      'order_number', orders.order_number,
      'branch_id', header.branch_id,
      'status', header.status,
      'version', header.version,
      'assigned_to', header.assigned_to,
      'created_at', header.created_at,
      'updated_at', header.updated_at,
      'delivery_note_status', (
        app_private.open_delivery_note_for_order(header.order_id)
      ).status,
      'delivery_note_number', (
        app_private.open_delivery_note_for_order(header.order_id)
      ).delivery_note_number,
      'ordered_cases', coalesce((snap.fill ->> 'ordered_cases')::integer, 0),
      'allocated_cases', coalesce((snap.fill ->> 'allocated_cases')::integer, 0),
      'picked_cases', coalesce((snap.fill ->> 'picked_cases')::integer, 0),
      'shortfall_cases', coalesce((snap.fill ->> 'shortfall_cases')::integer, 0),
      'has_shortage', coalesce((snap.fill ->> 'has_shortage')::boolean, false)
    ) order by header.created_at desc)
    from public.stock_picking_requests header
    join public.orders on orders.id = header.order_id
    cross join lateral (
      select app_private.picking_fulfilment_snapshot(header.id) as fill
    ) snap
    where (cleaned is null or header.status = cleaned)
      and app_private.picking_can_view(header)
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_picking_requests(text)
  from public, anon, service_role;
grant execute on function public.list_picking_requests(text) to authenticated;

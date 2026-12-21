-- Dispatch handoff rows used the packing PK number. Operators work from the
-- delivery note, so the queue reference is the DN. The packing record stays
-- internal for the stock reservation and dispatch handoff.

create or replace function public.list_dispatch_queue_before_route_crew(status_filter text default null)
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
      or app_private.has_permission('deliveries.assign')
      or app_private.has_permission('operations.monitor')
    then
      rows := rows || coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', 'handoff',
          'id', stock_picking_requests.id,
          -- Show the delivery note. Do not fall back to the packing PK number.
          'request_number', coalesce(
            (
              select delivery_notes.delivery_note_number
              from public.delivery_notes
              where delivery_notes.order_id = orders.id
                and delivery_notes.status is distinct from 'voided'
              order by delivery_notes.created_at desc
              limit 1
            ),
            orders.order_number
          ),
          'delivery_note_number', (
            select delivery_notes.delivery_note_number
            from public.delivery_notes
            where delivery_notes.order_id = orders.id
              and delivery_notes.status is distinct from 'voided'
            order by delivery_notes.created_at desc
            limit 1
          ),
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

revoke all on function public.list_dispatch_queue_before_route_crew(text)
  from public, anon, authenticated, service_role;

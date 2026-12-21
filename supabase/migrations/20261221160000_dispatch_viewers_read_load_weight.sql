-- Store Keeper, Driver, and other dispatch viewers need the same containment
-- kilograms as Office Manager. get_order_load_weight previously required
-- can_view_order, which warehouse roles do not have, so the dispatch screen
-- showed "Weight unavailable" even when every product weight was known.

create or replace function app_private.can_read_order_load_weight(target_order uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if target_order is null then
    return false;
  end if;

  -- Accounts, Salesperson (own orders), and monitors keep the existing order gate.
  if app_private.can_view_order(target_order) then
    return true;
  end if;

  -- Anyone who can open the related dispatch can read the load kilograms.
  if exists (
    select 1
    from public.stock_dispatch_requests as dispatch
    where dispatch.order_id = target_order
      and app_private.dispatch_can_view(dispatch)
  ) then
    return true;
  end if;

  -- Delivery-note viewers (including Store Keeper on an acknowledged note).
  if exists (
    select 1
    from public.delivery_notes as note
    where note.order_id = target_order
      and app_private.can_view_delivery_note(note.id)
  ) then
    return true;
  end if;

  -- Prepare screen asks for weight from the order id before a dispatch row exists.
  if (
    app_private.has_permission('dispatch.view')
    or app_private.has_permission('dispatch.confirm')
    or app_private.has_permission('deliveries.assign')
    or app_private.has_permission('operations.monitor')
  ) and exists (
    select 1
    from public.orders as orders
    where orders.id = target_order
      and (
        orders.branch_id is null
        or app_private.can_work_at_branch(orders.branch_id)
      )
  ) then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function app_private.can_read_order_load_weight(uuid)
  from public, anon, authenticated, service_role;

comment on function app_private.can_read_order_load_weight(uuid) is
  'True when the caller may read containment kilograms for an order they already handle on dispatch, a delivery note, or dispatch preview. Does not grant order-row access.';

create or replace function public.get_order_load_weight(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not app_private.can_read_order_load_weight(p_order_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return app_private.order_load_weight(p_order_id);
end;
$$;

revoke all on function public.get_order_load_weight(uuid) from public, anon;
grant execute on function public.get_order_load_weight(uuid) to authenticated;

comment on function public.get_order_load_weight(uuid) is
  'Total containment weight for an order from product piece weights × units/case × cases. Readable by order viewers and by dispatch or delivery-note handlers.';

create or replace function public.get_delivery_note_load_weight(p_note_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  note public.delivery_notes;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into note from public.delivery_notes where delivery_notes.id = p_note_id;
  if note.id is null or not app_private.can_read_order_load_weight(note.order_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Prefer live order lines (same containment as the verified order).
  return app_private.order_load_weight(note.order_id);
end;
$$;

revoke all on function public.get_delivery_note_load_weight(uuid) from public, anon;
grant execute on function public.get_delivery_note_load_weight(uuid) to authenticated;

comment on function public.get_delivery_note_load_weight(uuid) is
  'Containment weight for a delivery note, using the same order-load gate as get_order_load_weight.';

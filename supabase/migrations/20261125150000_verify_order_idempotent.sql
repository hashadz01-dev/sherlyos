-- Make verify_order and acknowledge_delivery_note safe to retry after success.
-- A second click with a new idempotency key used to raise
-- "order cannot change from verified to verified" during the UI refresh race.

create or replace function public.verify_order(
  target_order uuid,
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
  selected public.orders%rowtype;
  existing_event public.order_events%rowtype;
  availability jsonb;
  shortages jsonb;
begin
  perform app_private.assert_permission('orders.verify');
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select *
  into selected
  from public.orders
  where orders.id = target_order
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into existing_event
  from public.order_events
  where order_events.idempotency_key = cleaned_key;

  if found then
    if existing_event.order_id is distinct from selected.id
      or existing_event.event_type is distinct from 'verified'
      or existing_event.version is distinct from expected_version + 1
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;
    return public.get_order(selected.id);
  end if;

  -- Already verified: treat as success so a double-click after verify does not error.
  if selected.status = 'verified' then
    return public.get_order(selected.id);
  end if;

  if selected.status is distinct from 'submitted' then
    raise exception 'order cannot change from % to verified', selected.status
      using errcode = '23514';
  end if;

  if selected.version is distinct from expected_version then
    raise exception 'order was changed by someone else' using errcode = 'PT409';
  end if;

  if not exists (
    select 1
    from public.shops
    where shops.id = selected.shop_id
      and shops.is_active
  ) then
    raise exception 'shop is not active' using errcode = '23514';
  end if;

  perform app_private.assert_existing_order_lines(selected.id);

  if selected.branch_id is not null then
    perform app_private.assert_active_branch(selected.branch_id);
  end if;

  availability := app_private.order_availability_for_order(selected.id, selected.branch_id);

  select coalesce(
    (
      select pg_catalog.jsonb_agg(entry order by entry ->> 'product_id')
      from pg_catalog.jsonb_array_elements(availability -> 'lines') as entry
      where (entry ->> 'shortfall_cases')::integer > 0
        or coalesce(entry ->> 'eligible', 'false') is distinct from 'true'
    ),
    '[]'::jsonb
  )
  into shortages;

  if pg_catalog.jsonb_array_length(shortages) > 0 then
    raise exception 'insufficient stock'
      using errcode = 'P0001',
            detail = shortages::text;
  end if;

  update public.orders
  set
    status = 'verified',
    verified_at = pg_catalog.clock_timestamp(),
    verified_by = auth.uid(),
    version = selected.version + 1
  where orders.id = selected.id;

  insert into public.order_events (
    order_id,
    event_type,
    from_status,
    to_status,
    actor_id,
    version,
    idempotency_key,
    line_snapshot,
    availability_snapshot
  )
  values (
    selected.id,
    'verified',
    'submitted',
    'verified',
    auth.uid(),
    selected.version + 1,
    cleaned_key,
    app_private.current_order_line_snapshot(selected.id),
    availability
  );

  return public.get_order(selected.id);
end;
$$;

comment on function public.verify_order(uuid, integer, text) is
  'Accounts verifies a submitted order after ATP. Re-verify of an already verified order is a no-op success.';

create or replace function public.acknowledge_delivery_note(
  target_note uuid,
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
  selected_order public.orders%rowtype;
  selected public.delivery_notes%rowtype;
  existing_event public.delivery_note_events%rowtype;
  snapshot jsonb;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select *
  into existing_event
  from public.delivery_note_events
  where delivery_note_events.idempotency_key = cleaned_key;

  if found then
    if existing_event.delivery_note_id is distinct from target_note
      or existing_event.event_type is distinct from 'acknowledged'
      or existing_event.version is distinct from expected_version + 1
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;

    if not app_private.has_permission('delivery_notes.acknowledge')
      or not app_private.can_view_delivery_note(existing_event.delivery_note_id)
    then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    return public.get_delivery_note(existing_event.delivery_note_id);
  end if;

  select delivery_notes.*
  into selected
  from public.delivery_notes
  where delivery_notes.id = target_note;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Order first, then DN. Matches cancel_order and picking reserve.
  select *
  into selected_order
  from public.orders
  where orders.id = selected.order_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected
  from public.delivery_notes
  where delivery_notes.id = target_note
  for update;

  perform app_private.assert_delivery_note_acknowledger(selected.branch_id);

  if selected.version is distinct from expected_version then
    raise exception 'delivery note was changed by someone else' using errcode = 'PT409';
  end if;

  -- Already acknowledged: treat as success so a double-click after ack does not error.
  if selected.status = 'acknowledged' then
    return public.get_delivery_note(selected.id);
  end if;

  if selected.status is distinct from 'sent' then
    raise exception 'delivery note cannot change from % to acknowledged', selected.status
      using errcode = '23514';
  end if;

  if selected_order.status is distinct from 'verified' then
    raise exception 'delivery note requires a verified order' using errcode = '23514';
  end if;

  snapshot := app_private.current_delivery_note_line_snapshot(selected.id);

  update public.delivery_notes
  set
    status = 'acknowledged',
    acknowledged_at = pg_catalog.clock_timestamp(),
    acknowledged_by = auth.uid(),
    version = selected.version + 1
  where delivery_notes.id = selected.id;

  insert into public.delivery_note_events (
    delivery_note_id,
    event_type,
    from_status,
    to_status,
    actor_id,
    version,
    idempotency_key,
    line_snapshot
  )
  values (
    selected.id,
    'acknowledged',
    selected.status,
    'acknowledged',
    auth.uid(),
    selected.version + 1,
    cleaned_key,
    snapshot
  );

  return public.get_delivery_note(selected.id);
end;
$$;

comment on function public.acknowledge_delivery_note(uuid, integer, text) is
  'Warehouse acknowledges a sent delivery note. Re-acknowledge of an already acknowledged note is a no-op success.';

notify pgrst, 'reload schema';

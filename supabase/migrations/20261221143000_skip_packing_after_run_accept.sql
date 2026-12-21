-- Accepting a run sheet reserves the godown cases and releases that full
-- reserved quantity for dispatch. Warehouse packing counts are not a separate
-- step: the driver collects the godown products shown on the delivery.

create or replace function app_private.release_reserved_pick_for_dispatch(
  target_request uuid,
  actor uuid,
  key_prefix text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_picking_requests%rowtype;
  cleaned_prefix text;
  next_version integer;
begin
  if target_request is null or actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  cleaned_prefix := app_private.clean_idempotency_key(key_prefix);

  perform app_private.acquire_stock_cutover_shared_lock();
  perform set_config('app.picking_write', 'on', true);

  select * into header
  from public.stock_picking_requests
  where stock_picking_requests.id = target_request
  for update;

  if not found then
    raise exception 'picking request was not found' using errcode = '23514';
  end if;

  -- A replay after a successful release must not write the statuses again.
  if header.status = 'ready_for_dispatch' then
    return;
  end if;

  if header.status not in ('allocated', 'picking', 'picked') then
    raise exception 'picking cannot be released from %', header.status
      using errcode = '23514';
  end if;

  perform app_private.assert_picking_no_short_shipment(header.id);

  if not exists (
    select 1
    from public.stock_reservations
    where stock_reservations.picking_request_id = header.id
      and stock_reservations.status = 'active'
  ) then
    raise exception 'no reserved godown stock to release for dispatch'
      using errcode = '23514';
  end if;

  -- The reserved godown quantity is the quantity the driver collects.
  update public.stock_reservations
  set picked_cases = reserved_cases
  where stock_reservations.picking_request_id = header.id
    and stock_reservations.status = 'active'
    and stock_reservations.picked_cases is distinct from stock_reservations.reserved_cases;

  next_version := header.version;

  if header.status = 'allocated' then
    next_version := next_version + 1;
    update public.stock_picking_requests
    set
      status = 'picking',
      started_by = actor,
      started_at = coalesce(started_at, pg_catalog.clock_timestamp()),
      version = next_version
    where stock_picking_requests.id = header.id;

    insert into public.stock_picking_events (
      picking_request_id, event_type, actor_id, from_status, to_status,
      request_version, payload, idempotency_key
    )
    values (
      header.id, 'picking_started', actor, 'allocated', 'picking',
      next_version, '{}'::jsonb, cleaned_prefix || '-start'
    );
    header.status := 'picking';
  end if;

  if header.status = 'picking' then
    next_version := next_version + 1;
    update public.stock_picking_requests
    set
      status = 'picked',
      completed_by = actor,
      completed_at = coalesce(completed_at, pg_catalog.clock_timestamp()),
      version = next_version
    where stock_picking_requests.id = header.id;

    insert into public.stock_picking_events (
      picking_request_id, event_type, actor_id, from_status, to_status,
      request_version, payload, idempotency_key
    )
    values (
      header.id, 'picking_completed', actor, 'picking', 'picked',
      next_version, '{}'::jsonb, cleaned_prefix || '-done'
    );
    header.status := 'picked';
  end if;

  if header.status = 'picked' then
    next_version := next_version + 1;
    update public.stock_picking_requests
    set
      status = 'ready_for_dispatch',
      handed_off_by = actor,
      handed_off_at = pg_catalog.clock_timestamp(),
      version = next_version
    where stock_picking_requests.id = header.id;

    insert into public.stock_picking_events (
      picking_request_id, event_type, actor_id, from_status, to_status,
      request_version, payload, idempotency_key
    )
    values (
      header.id, 'handed_off', actor, 'picked', 'ready_for_dispatch',
      next_version, '{}'::jsonb, cleaned_prefix || '-hand'
    );

    perform app_private.write_audit(
      actor,
      'release_reserved_pick_for_dispatch',
      'stock_picking_requests',
      header.id,
      pg_catalog.jsonb_build_object('status', 'ready_for_dispatch')
    );
  end if;
end;
$$;

revoke all on function app_private.release_reserved_pick_for_dispatch(uuid, uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.acknowledge_delivery_run(
  target_run uuid,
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
  header public.delivery_runs%rowtype;
  replay public.delivery_run_events%rowtype;
  rec record;
  locked_order public.orders%rowtype;
  locked_note public.delivery_notes%rowtype;
  picking_id uuid;
  allocated_count integer := 0;
  blocked_count integer := 0;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select * into replay
  from public.delivery_run_events
  where delivery_run_events.idempotency_key = cleaned_key;
  if found then
    if replay.run_id is distinct from target_run or replay.event_type is distinct from 'acknowledged' then
      raise exception 'idempotency key does not match the original request' using errcode = '23514';
    end if;
    if not app_private.can_view_delivery_run(replay.run_id) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    return public.get_delivery_run(replay.run_id);
  end if;

  perform app_private.assert_permission('delivery_runs.receive');
  perform app_private.assert_permission('picking.allocate');

  select * into header from public.delivery_runs where delivery_runs.id = target_run for update;
  if not found or not app_private.can_work_at_branch(header.branch_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.assert_operational_active_branch(header.branch_id);

  if header.version is distinct from expected_version then
    raise exception 'run sheet was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status is distinct from 'sent' then
    raise exception 'run sheet cannot change from % to acknowledged', header.status
      using errcode = '23514';
  end if;

  update public.delivery_runs
  set
    status = 'acknowledged',
    acknowledged_at = pg_catalog.clock_timestamp(),
    acknowledged_by = auth.uid(),
    version = header.version + 1
  where delivery_runs.id = header.id;

  for rec in
    select delivery_run_notes.id as run_note_id,
           delivery_run_notes.delivery_note_id as note_id,
           delivery_run_notes.order_id as note_order_id
    from public.delivery_run_notes
    where delivery_run_notes.run_id = header.id
    order by delivery_run_notes.stop_sequence
  loop
    -- Order first, then note, as everywhere else.
    select * into locked_order from public.orders where orders.id = rec.note_order_id for update;
    select * into locked_note from public.delivery_notes where delivery_notes.id = rec.note_id for update;

    if locked_order.status is distinct from 'verified'
      or locked_note.status is distinct from 'sent'
    then
      update public.delivery_run_notes
      set allocation_status = 'blocked',
          allocation_message = 'The order is no longer verified or the delivery note changed.'
      where delivery_run_notes.id = rec.run_note_id;
      blocked_count := blocked_count + 1;
      continue;
    end if;

    update public.delivery_notes
    set
      status = 'acknowledged',
      acknowledged_at = pg_catalog.clock_timestamp(),
      acknowledged_by = auth.uid(),
      version = locked_note.version + 1
    where delivery_notes.id = locked_note.id;

    insert into public.delivery_note_events (
      delivery_note_id, event_type, from_status, to_status, actor_id, version,
      idempotency_key, line_snapshot
    )
    values (
      locked_note.id,
      'acknowledged',
      'sent',
      'acknowledged',
      auth.uid(),
      locked_note.version + 1,
      'dra-' || pg_catalog.substr(pg_catalog.md5(cleaned_key || ':' || rec.note_id::text), 1, 32),
      app_private.current_delivery_note_line_snapshot(locked_note.id)
    );

    -- Allocation failure for one order must not undo the others, so it runs in its own block.
    begin
      perform public.reserve_order_allocation(
        locked_order.id,
        locked_order.version,
        'drp-' || pg_catalog.substr(pg_catalog.md5(cleaned_key || ':' || rec.note_order_id::text), 1, 32)
      );

      select stock_picking_requests.id
      into picking_id
      from public.stock_picking_requests
      where stock_picking_requests.order_id = locked_order.id
        and stock_picking_requests.status is distinct from 'cancelled'
      order by stock_picking_requests.created_at desc
      limit 1;

      if picking_id is null then
        raise exception 'reserved godown stock was not found for dispatch'
          using errcode = '23514';
      end if;

      -- Full reserved cases become the dispatch quantity. No packing count.
      perform app_private.release_reserved_pick_for_dispatch(
        picking_id,
        auth.uid(),
        'drh-' || pg_catalog.substr(pg_catalog.md5(cleaned_key || ':' || rec.note_order_id::text), 1, 32)
      );

      update public.delivery_run_notes
      set allocation_status = 'allocated', allocation_message = null
      where delivery_run_notes.id = rec.run_note_id;
      allocated_count := allocated_count + 1;
    exception
      when others then
        update public.delivery_run_notes
        set allocation_status = 'blocked',
            allocation_message = pg_catalog.left(sqlerrm, 300)
        where delivery_run_notes.id = rec.run_note_id;
        blocked_count := blocked_count + 1;
    end;
  end loop;

  perform app_private.delivery_run_event(
    header.id, 'acknowledged', 'sent', 'acknowledged', header.version + 1,
    pg_catalog.jsonb_build_object('allocated', allocated_count, 'blocked', blocked_count),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(),
    'acknowledge_delivery_run',
    'delivery_runs',
    header.id,
    pg_catalog.jsonb_build_object('allocated', allocated_count, 'blocked', blocked_count)
  );

  return public.get_delivery_run(header.id);
end;
$$;

revoke all on function public.acknowledge_delivery_run(uuid, integer, text) from public, anon;
grant execute on function public.acknowledge_delivery_run(uuid, integer, text) to authenticated;

-- Retry allocation on a flagged stop must also release the reserved cases.
-- Packing counts stay unused on this path.
create or replace function public.release_order_pick_for_dispatch(
  target_order uuid,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  picking_id uuid;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  perform app_private.assert_permission('picking.allocate');

  if target_order is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select stock_picking_requests.id
  into picking_id
  from public.stock_picking_requests
  join public.orders on orders.id = stock_picking_requests.order_id
  where stock_picking_requests.order_id = target_order
    and stock_picking_requests.status is distinct from 'cancelled'
    and app_private.can_work_at_branch(orders.branch_id)
  order by stock_picking_requests.created_at desc
  limit 1;

  if picking_id is null then
    raise exception 'reserved godown stock was not found for dispatch'
      using errcode = '23514';
  end if;

  perform app_private.release_reserved_pick_for_dispatch(
    picking_id,
    auth.uid(),
    cleaned_key
  );

  return app_private.picking_payload(picking_id);
end;
$$;

revoke all on function public.release_order_pick_for_dispatch(uuid, text) from public, anon;
grant execute on function public.release_order_pick_for_dispatch(uuid, text) to authenticated;

-- Sheets accepted before this change are still waiting on packing. Release them
-- so dispatch can show the godown products to the driver.
do $$
declare
  rec record;
begin
  for rec in
    select
      stock_picking_requests.id as picking_id,
      delivery_runs.acknowledged_by as actor_id
    from public.delivery_runs
    join public.delivery_run_notes
      on delivery_run_notes.run_id = delivery_runs.id
    join public.stock_picking_requests
      on stock_picking_requests.order_id = delivery_run_notes.order_id
    where delivery_runs.status = 'acknowledged'
      and delivery_run_notes.allocation_status = 'allocated'
      and stock_picking_requests.status in ('allocated', 'picking', 'picked')
      and delivery_runs.acknowledged_by is not null
  loop
    perform app_private.release_reserved_pick_for_dispatch(
      rec.picking_id,
      rec.actor_id,
      'drb-' || pg_catalog.replace(rec.picking_id::text, '-', '')
    );
  end loop;
end;
$$;

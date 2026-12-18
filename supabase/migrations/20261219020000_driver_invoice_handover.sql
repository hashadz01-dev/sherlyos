-- Driver handover after the Godown Manager prepares an invoice note.
-- Send, acknowledge, and onboard are confirmations only. Stock still leaves
-- once at confirm_dispatch. Existing start / POD / partial / fail stay as-is.
-- Deliveries already in transit keep the old start path so live runs are not blocked.

alter table public.stock_dispatch_requests
  add column if not exists driver_copy_invoice_note_id uuid
    references public.invoice_notes (id) on delete restrict,
  add column if not exists driver_copy_sent_at timestamptz,
  add column if not exists driver_copy_sent_by uuid
    references public.profiles (id) on delete restrict,
  add column if not exists driver_copy_acknowledged_at timestamptz,
  add column if not exists driver_copy_acknowledged_by uuid
    references public.profiles (id) on delete restrict,
  add column if not exists stock_onboarded_at timestamptz,
  add column if not exists stock_onboarded_by uuid
    references public.profiles (id) on delete restrict;

alter table public.stock_dispatch_events
  drop constraint if exists stock_dispatch_events_type_check;

alter table public.stock_dispatch_events
  add constraint stock_dispatch_events_type_check check (
    event_type in (
      'prepared',
      'cancelled',
      'dispatched',
      'assigned',
      'driver_copy_sent',
      'driver_copy_acknowledged',
      'stock_onboarded',
      'in_transit',
      'delivered',
      'exception_recorded',
      'partial_recorded',
      'return_posted',
      'return_closed_missing'
    )
  );

-- Keep the previous payload builder and append handover fields for every caller.
do $$
begin
  if to_regprocedure('app_private.dispatch_payload_before_driver_handover(uuid)') is null then
    alter function app_private.dispatch_payload(uuid)
      rename to dispatch_payload_before_driver_handover;
  end if;
end;
$$;

create or replace function app_private.dispatch_driver_handover(target_dispatch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  note public.invoice_notes;
  selected_order public.orders%rowtype;
  shop public.shops%rowtype;
begin
  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch;

  if not found then
    return '{}'::jsonb;
  end if;

  select * into selected_order from public.orders where id = header.order_id;
  select * into shop from public.shops where id = selected_order.shop_id;

  if header.driver_copy_invoice_note_id is not null then
    select * into note
    from public.invoice_notes
    where invoice_notes.id = header.driver_copy_invoice_note_id;
  else
    select * into note
    from public.invoice_notes
    where invoice_notes.dispatch_id = header.id
      and invoice_notes.status <> 'cancelled'
    order by invoice_notes.created_at desc
    limit 1;
  end if;

  return pg_catalog.jsonb_build_object(
    'invoice_note_id', note.id,
    'invoice_note_number', note.note_number,
    'invoice_note_status', note.status,
    'dispatch_version', header.version,
    'driver_copy_sent_at', header.driver_copy_sent_at,
    'driver_copy_acknowledged_at', header.driver_copy_acknowledged_at,
    'stock_onboarded_at', header.stock_onboarded_at,
    'driver_copy', case
      when header.driver_copy_sent_at is null or note.id is null then null
      else pg_catalog.jsonb_build_object(
        'note_number', note.note_number,
        'shop_name', shop.name,
        'shop_address', shop.address,
        'dispatch_number', header.request_number,
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'product_sku', invoice_note_lines.product_sku,
            'product_name', invoice_note_lines.product_name,
            'shipped_cases', invoice_note_lines.shipped_cases,
            'billing_unit', invoice_note_lines.billing_unit,
            'billed_quantity', invoice_note_lines.billed_quantity
          ) order by invoice_note_lines.line_no)
          from public.invoice_note_lines
          where invoice_note_lines.invoice_note_id = note.id
        ), '[]'::jsonb)
      )
    end
  );
end;
$$;

create or replace function app_private.dispatch_payload(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app_private.dispatch_payload_before_driver_handover(target_dispatch)
    || app_private.dispatch_driver_handover(target_dispatch);
end;
$$;

create or replace function public.get_invoice_note(p_invoice_note_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.invoice_notes;
  dispatch public.stock_dispatch_requests;
begin
  if not app_private.can_view_invoice_note() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select * into header from public.invoice_notes where invoice_notes.id = p_invoice_note_id;
  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;
  if not app_private.can_work_at_branch(header.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select * into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = header.dispatch_id;

  return app_private.invoice_note_payload(header.id)
    || pg_catalog.jsonb_build_object(
      'dispatch_status', dispatch.status,
      'dispatch_version', dispatch.version,
      'driver_copy_sent_at', dispatch.driver_copy_sent_at,
      'driver_copy_acknowledged_at', dispatch.driver_copy_acknowledged_at,
      'stock_onboarded_at', dispatch.stock_onboarded_at
    );
end;
$$;

create or replace function public.send_invoice_note_to_driver(
  p_invoice_note_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  note public.invoice_notes;
  header public.stock_dispatch_requests;
  replay uuid;
begin
  if not app_private.has_permission('invoice_notes.prepare') then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  cleaned_key := app_private.clean_idempotency_key(p_idempotency_key);

  select * into note
  from public.invoice_notes
  where invoice_notes.id = p_invoice_note_id
  for update;

  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;
  if not app_private.can_work_at_branch(note.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if note.status = 'cancelled' then
    raise exception 'cancelled invoice notes cannot be sent to the driver'
      using errcode = '23514';
  end if;

  replay := app_private.replay_dispatch_event(cleaned_key, 'driver_copy_sent', note.dispatch_id);
  if replay is not null then
    return public.get_invoice_note(note.id);
  end if;

  perform set_config('app.dispatch_write', 'on', true);

  select * into header
  from public.stock_dispatch_requests
  where id = note.dispatch_id
  for update;

  if not found then
    raise exception 'dispatch not found' using errcode = 'P0002';
  end if;

  if header.driver_copy_sent_at is not null
    and header.driver_copy_invoice_note_id is not distinct from note.id
  then
    return public.get_invoice_note(note.id);
  end if;

  if header.status is distinct from 'dispatched' or header.stock_consumed is distinct from true then
    raise exception 'send the driver copy only after dispatch and before delivery starts'
      using errcode = '23514';
  end if;

  if header.assigned_to is null or header.vehicle_id is null then
    raise exception 'assign a driver and vehicle before sending the invoice copy'
      using errcode = '23514';
  end if;

  update public.stock_dispatch_requests
  set
    driver_copy_invoice_note_id = note.id,
    driver_copy_sent_at = pg_catalog.clock_timestamp(),
    driver_copy_sent_by = auth.uid(),
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'driver_copy_sent', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object('invoice_note_id', note.id, 'note_number', note.note_number),
    cleaned_key
  );

  return public.get_invoice_note(note.id);
end;
$$;

create or replace function public.acknowledge_driver_copy(
  target_dispatch uuid,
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
  header public.stock_dispatch_requests;
  replay uuid;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'driver_copy_acknowledged', target_dispatch);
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

  perform app_private.assert_dispatch_executor(header);

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.driver_copy_acknowledged_at is not null then
    return app_private.dispatch_payload(header.id);
  end if;

  if header.status is distinct from 'dispatched' or header.driver_copy_sent_at is null then
    raise exception 'acknowledge the invoice copy after it is sent and before delivery starts'
      using errcode = '23514';
  end if;

  update public.stock_dispatch_requests
  set
    driver_copy_acknowledged_at = pg_catalog.clock_timestamp(),
    driver_copy_acknowledged_by = auth.uid(),
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'driver_copy_acknowledged', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object('invoice_note_id', header.driver_copy_invoice_note_id),
    cleaned_key
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

create or replace function public.confirm_stock_onboarded(
  target_dispatch uuid,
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
  header public.stock_dispatch_requests;
  replay uuid;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'stock_onboarded', target_dispatch);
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

  perform app_private.assert_dispatch_executor(header);

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.stock_onboarded_at is not null then
    return app_private.dispatch_payload(header.id);
  end if;

  if header.status is distinct from 'dispatched'
    or header.driver_copy_acknowledged_at is null
  then
    raise exception 'confirm stock onboarded after acknowledging the invoice copy'
      using errcode = '23514';
  end if;

  -- Confirmation only. Godown stock already left at confirm_dispatch.
  update public.stock_dispatch_requests
  set
    stock_onboarded_at = pg_catalog.clock_timestamp(),
    stock_onboarded_by = auth.uid(),
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'stock_onboarded', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object('vehicle_id', header.vehicle_id),
    cleaned_key
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

create or replace function public.start_dispatch_delivery(
  target_dispatch uuid,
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
  header public.stock_dispatch_requests;
  replay uuid;
  selected_vehicle public.vehicles%rowtype;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'in_transit', target_dispatch);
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

  perform app_private.assert_dispatch_executor(header);

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status = 'in_transit' then
    return app_private.dispatch_payload(header.id);
  end if;

  if header.status is distinct from 'dispatched' or header.stock_consumed is distinct from true then
    raise exception 'delivery can start only from a dispatched document'
      using errcode = '23514';
  end if;

  if header.assigned_to is null or header.vehicle_id is null then
    raise exception 'an active vehicle and delivery person must be assigned before delivery starts'
      using errcode = '23514';
  end if;

  if header.driver_copy_acknowledged_at is null then
    raise exception 'acknowledge the invoice copy before starting delivery'
      using errcode = '23514';
  end if;

  if header.stock_onboarded_at is null then
    raise exception 'confirm stock onboarded into the vehicle before starting delivery'
      using errcode = '23514';
  end if;

  selected_vehicle := app_private.lock_vehicle_for_dispatch(
    header.vehicle_id, header.id, header.branch_id
  );

  update public.stock_dispatch_requests
  set
    status = 'in_transit',
    in_transit_at = pg_catalog.clock_timestamp(),
    attempted_at = pg_catalog.clock_timestamp(),
    version = header.version + 1
  where id = header.id;

  perform app_private.record_delivery_attempt(
    header, 'in_transit', null,
    pg_catalog.jsonb_build_object('vehicle_id', selected_vehicle.id)
  );

  perform app_private.dispatch_event(
    header.id, 'in_transit', 'dispatched', 'in_transit', header.version + 1,
    pg_catalog.jsonb_build_object('vehicle_id', selected_vehicle.id),
    cleaned_key
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

create or replace function public.cancel_invoice_note(
  p_invoice_note_id uuid,
  p_expected_version integer,
  p_cancellation_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.invoice_notes;
  previous_status text;
  actor_can_prepare boolean;
  actor_can_review boolean;
  cleaned_reason text;
  sent_note uuid;
begin
  actor_can_prepare := app_private.has_permission('invoice_notes.prepare');
  actor_can_review := app_private.has_permission('invoices.review');
  if not (actor_can_prepare or actor_can_review) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  cleaned_reason := app_private.clean_required_order_text(p_cancellation_reason, 500);

  perform set_config('app.invoice_write', 'on', true);

  header := app_private.lock_invoice_note_for_update(p_invoice_note_id, p_expected_version);
  previous_status := header.status;

  if previous_status = 'cancelled' then
    raise exception 'invoice note is already cancelled' using errcode = '23514';
  end if;
  if previous_status = 'draft' and not actor_can_prepare then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if previous_status = 'reviewed' and not actor_can_review then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select stock_dispatch_requests.driver_copy_invoice_note_id
  into sent_note
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = header.dispatch_id;

  if sent_note is not distinct from header.id then
    raise exception 'invoice copy already sent to the driver cannot be cancelled'
      using errcode = '23514';
  end if;

  update public.invoice_notes
  set
    status = 'cancelled',
    version = header.version + 1,
    cancelled_at = clock_timestamp(),
    cancelled_by = auth.uid(),
    cancellation_reason = cleaned_reason
  where invoice_notes.id = header.id
  returning * into header;

  perform app_private.append_invoice_note_event(
    header, 'cancelled', previous_status, 'cancelled',
    jsonb_build_object('cancellation_reason', cleaned_reason)
  );
  perform app_private.write_audit(
    auth.uid(), 'cancel_invoice_note', 'invoice_notes', header.id,
    jsonb_build_object(
      'note_number', header.note_number,
      'cancellation_reason', cleaned_reason
    )
  );

  return public.get_invoice_note(header.id);
end;
$$;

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
      'created_at', header.created_at,
      'driver_copy_sent_at', header.driver_copy_sent_at,
      'driver_copy_acknowledged_at', header.driver_copy_acknowledged_at,
      'stock_onboarded_at', header.stock_onboarded_at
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

revoke all on function public.send_invoice_note_to_driver(uuid, text) from public, anon;
revoke all on function public.acknowledge_driver_copy(uuid, integer, text) from public, anon;
revoke all on function public.confirm_stock_onboarded(uuid, integer, text) from public, anon;
grant execute on function public.send_invoice_note_to_driver(uuid, text) to authenticated;
grant execute on function public.acknowledge_driver_copy(uuid, integer, text) to authenticated;
grant execute on function public.confirm_stock_onboarded(uuid, integer, text) to authenticated;

comment on function public.send_invoice_note_to_driver(uuid, text) is
  'Godown Manager sends the driver copy of an invoice note. Does not change stock.';
comment on function public.acknowledge_driver_copy(uuid, integer, text) is
  'Assigned driver acknowledges the sent invoice copy. Does not change stock.';
comment on function public.confirm_stock_onboarded(uuid, integer, text) is
  'Assigned driver confirms dispatched cases are on the vehicle. Does not change stock.';

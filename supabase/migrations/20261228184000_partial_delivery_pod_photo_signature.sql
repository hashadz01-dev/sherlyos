-- Partial delivery now requires the same proof of delivery as a full delivery:
-- recipient name, geo-tagged store photo, and shop-owner signature.
-- Outcome, return, and stock behaviour stay unchanged.

-- Exception handlers may record a partial delivery, so they must also be able
-- to upload the proof assets that the partial RPC now requires.
create or replace function app_private.can_capture_dispatch_pod(
  header public.stock_dispatch_requests
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if header.stock_consumed is distinct from true
    or header.status not in ('dispatched', 'in_transit')
  then
    return false;
  end if;

  if app_private.has_permission('dispatch.exception')
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    return true;
  end if;

  begin
    perform app_private.assert_dispatch_executor(header);
    return true;
  exception
    when sqlstate '42501' then
      return false;
  end;
end;
$$;

-- Replace the old signature so no overload without proof remains callable.
drop function if exists public.record_partial_dispatch_delivery(uuid, jsonb, text, integer, text);
drop function if exists public.record_partial_dispatch_delivery(
  uuid, jsonb, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
);

create function public.record_partial_dispatch_delivery(
  target_dispatch uuid,
  delivered_lines jsonb,
  exception_reason text,
  expected_version integer,
  idempotency_key text,
  recipient_name text default null,
  pod_photo_asset uuid default null,
  pod_signature_asset uuid default null,
  p_latitude numeric default null,
  p_longitude numeric default null,
  p_captured_at timestamptz default null,
  p_geo_accuracy_m numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  cleaned_reason text;
  cleaned_name text;
  header public.stock_dispatch_requests;
  replay uuid;
  can_report boolean := false;
  delivered_by_line jsonb := '{}'::jsonb;
  entry jsonb;
  line_id text;
  line_qty integer;
  photo public.stock_dispatch_pod_assets;
  signature public.stock_dispatch_pod_assets;
  captured_at timestamptz;
  geo_lat numeric(9, 6);
  geo_lng numeric(9, 6);
  geo_accuracy numeric(8, 2);
  proof_payload jsonb;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'partial_recorded', target_dispatch);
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

  if app_private.has_permission('dispatch.exception')
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    can_report := true;
  end if;
  if app_private.has_permission('deliveries.execute')
    and app_private.is_active_dispatch_assignee(header)
    and app_private.can_complete_consumed_delivery_at_branch(header.branch_id)
  then
    can_report := true;
  end if;
  if not can_report then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status in ('delivered', 'exception') then
    raise exception 'delivery outcome is already recorded' using errcode = '23514';
  end if;

  if header.stock_consumed is distinct from true
    or header.status not in ('dispatched', 'in_transit')
  then
    raise exception 'partial delivery requires dispatched stock'
      using errcode = '23514';
  end if;

  cleaned_reason := btrim(coalesce(exception_reason, ''));
  if char_length(cleaned_reason) not between 1 and 500 then
    raise exception 'exception reason is required' using errcode = '23514';
  end if;

  if jsonb_typeof(delivered_lines) is distinct from 'array'
    or jsonb_array_length(delivered_lines) < 1
  then
    raise exception 'partial delivery requires line quantities' using errcode = '23514';
  end if;

  for entry in select jsonb_array_elements(delivered_lines)
  loop
    line_id := entry ->> 'order_line_id';
    begin
      line_qty := (entry ->> 'delivered_cases')::integer;
    exception
      when invalid_text_representation then
        raise exception 'delivered quantity is invalid' using errcode = '23514';
    end;
    if line_id is null or line_id !~ '^[0-9a-f-]{36}$' then
      raise exception 'delivered quantity is invalid' using errcode = '23514';
    end if;
    delivered_by_line := delivered_by_line || pg_catalog.jsonb_build_object(line_id, line_qty);
  end loop;

  -- Quantity errors surface before proof errors; a later failure rolls these back.
  perform app_private.write_dispatch_outcome_lines(header, 'partial', delivered_by_line);

  -- Same proof rules as acknowledge_dispatch_delivery.
  cleaned_name := btrim(coalesce(recipient_name, ''));
  if char_length(cleaned_name) not between 1 and 120 then
    raise exception 'recipient name is required' using errcode = '23514';
  end if;

  if pod_photo_asset is null or pod_signature_asset is null then
    raise exception 'store photo and shop-owner signature are required'
      using errcode = '23514';
  end if;

  if p_latitude is null or p_longitude is null then
    raise exception 'delivery geo tag is required' using errcode = '23514';
  end if;

  if p_latitude < -90 or p_latitude > 90
    or p_longitude < -180 or p_longitude > 180
  then
    raise exception 'delivery geo tag is invalid' using errcode = '23514';
  end if;

  if p_geo_accuracy_m is not null
    and (p_geo_accuracy_m < 0 or p_geo_accuracy_m > 50000)
  then
    raise exception 'delivery geo accuracy is invalid' using errcode = '23514';
  end if;

  geo_lat := p_latitude;
  geo_lng := p_longitude;
  geo_accuracy := p_geo_accuracy_m;
  captured_at := coalesce(p_captured_at, pg_catalog.clock_timestamp());
  if captured_at > pg_catalog.clock_timestamp() + interval '5 minutes'
    or captured_at < pg_catalog.clock_timestamp() - interval '12 hours'
  then
    raise exception 'delivery capture time is invalid' using errcode = '23514';
  end if;

  select *
  into photo
  from public.stock_dispatch_pod_assets
  where stock_dispatch_pod_assets.id = pod_photo_asset
  for update;

  select *
  into signature
  from public.stock_dispatch_pod_assets
  where stock_dispatch_pod_assets.id = pod_signature_asset
  for update;

  -- Only verified assets uploaded by this caller for this dispatch count.
  if photo.id is null
    or signature.id is null
    or photo.dispatch_id is distinct from header.id
    or signature.dispatch_id is distinct from header.id
    or photo.asset_kind is distinct from 'store_photo'
    or signature.asset_kind is distinct from 'signature'
    or photo.verified_at is null
    or signature.verified_at is null
    or photo.uploaded_by is distinct from auth.uid()
    or signature.uploaded_by is distinct from auth.uid()
  then
    raise exception 'store photo and shop-owner signature are required'
      using errcode = '23514';
  end if;

  -- delivered_at stays empty: it marks a fully delivered dispatch.
  update public.stock_dispatch_requests as d
  set
    status = 'exception',
    delivery_outcome = 'partial',
    exception_reason = cleaned_reason,
    exception_at = pg_catalog.clock_timestamp(),
    attempted_at = coalesce(header.attempted_at, pg_catalog.clock_timestamp()),
    physical_return_status = 'pending_verification',
    return_required = true,
    recipient_name = cleaned_name,
    pod_photo_path = photo.storage_path,
    pod_signature_path = signature.storage_path,
    pod_latitude = geo_lat,
    pod_longitude = geo_lng,
    pod_geo_accuracy_m = geo_accuracy,
    pod_captured_at = captured_at,
    acknowledged_at = pg_catalog.clock_timestamp(),
    acknowledged_by = auth.uid(),
    version = header.version + 1
  where d.id = header.id;

  proof_payload := pg_catalog.jsonb_build_object(
    'recipient_name', cleaned_name,
    'pod_photo_asset', photo.id,
    'pod_signature_asset', signature.id,
    'pod_latitude', geo_lat,
    'pod_longitude', geo_lng
  );

  perform app_private.record_delivery_attempt(
    header, 'partial', cleaned_reason,
    pg_catalog.jsonb_build_object(
      'delivered_lines', delivered_lines,
      'physical_return_status', 'pending_verification',
      'stock_restored', false
    ) || proof_payload
  );

  perform app_private.dispatch_event(
    header.id, 'partial_recorded', header.status, 'exception', header.version + 1,
    pg_catalog.jsonb_build_object(
      'reason', cleaned_reason,
      'delivery_outcome', 'partial',
      'physical_return_status', 'pending_verification',
      'return_required', true,
      'stock_restored', false
    ) || proof_payload,
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'record_partial_dispatch_delivery', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object(
      'reason', cleaned_reason,
      'return_required', true
    ) || proof_payload
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

revoke all on function public.record_partial_dispatch_delivery(
  uuid, jsonb, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) from public, anon, service_role;
grant execute on function public.record_partial_dispatch_delivery(
  uuid, jsonb, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) to authenticated;

comment on function public.record_partial_dispatch_delivery(
  uuid, jsonb, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) is
  'Records line-level delivered vs undelivered cases with geo-tagged photo and shop-owner signature. Does not restore stock or credit finance.';

notify pgrst, 'reload schema';

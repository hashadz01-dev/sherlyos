-- Rename geo args so they never clash with stock_dispatch_requests columns.

drop function if exists public.acknowledge_dispatch_delivery(
  uuid, text, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
);

create function public.acknowledge_dispatch_delivery(
  target_dispatch uuid,
  recipient_name text,
  acknowledgement_notes text,
  expected_version integer,
  idempotency_key text,
  proof_reference text default null,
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
  cleaned_name text;
  cleaned_notes text;
  cleaned_proof text;
  header public.stock_dispatch_requests;
  replay uuid;
  photo public.stock_dispatch_pod_assets;
  signature public.stock_dispatch_pod_assets;
  captured_at timestamptz;
  geo_lat numeric(9, 6);
  geo_lng numeric(9, 6);
  geo_accuracy numeric(8, 2);
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'delivered', target_dispatch);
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

  if header.status = 'delivered' then
    return app_private.dispatch_payload(header.id);
  end if;

  if header.stock_consumed is distinct from true
    or header.status not in ('dispatched', 'in_transit')
  then
    raise exception 'proof of delivery requires a dispatched document'
      using errcode = '23514';
  end if;

  cleaned_name := btrim(coalesce(recipient_name, ''));
  if char_length(cleaned_name) not between 1 and 120 then
    raise exception 'recipient name is required' using errcode = '23514';
  end if;

  cleaned_notes := nullif(btrim(coalesce(acknowledgement_notes, '')), '');
  if cleaned_notes is not null and char_length(cleaned_notes) > 500 then
    raise exception 'acknowledgement notes are too long' using errcode = '23514';
  end if;

  cleaned_proof := app_private.clean_proof_reference(proof_reference);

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

  perform app_private.write_dispatch_outcome_lines(header, 'delivered', null);

  update public.stock_dispatch_requests as d
  set
    status = 'delivered',
    delivery_outcome = 'delivered',
    recipient_name = cleaned_name,
    acknowledgement_notes = cleaned_notes,
    proof_reference = cleaned_proof,
    pod_photo_path = photo.storage_path,
    pod_signature_path = signature.storage_path,
    pod_latitude = geo_lat,
    pod_longitude = geo_lng,
    pod_geo_accuracy_m = geo_accuracy,
    pod_captured_at = captured_at,
    acknowledged_at = pg_catalog.clock_timestamp(),
    acknowledged_by = auth.uid(),
    delivered_at = pg_catalog.clock_timestamp(),
    attempted_at = coalesce(header.attempted_at, pg_catalog.clock_timestamp()),
    return_required = false,
    version = header.version + 1
  where d.id = header.id;

  perform app_private.record_delivery_attempt(
    header, 'delivered', cleaned_notes,
    pg_catalog.jsonb_build_object(
      'recipient_name', cleaned_name,
      'proof_reference', cleaned_proof,
      'pod_photo_asset', photo.id,
      'pod_signature_asset', signature.id,
      'pod_latitude', geo_lat,
      'pod_longitude', geo_lng
    )
  );

  perform app_private.dispatch_event(
    header.id, 'delivered', header.status, 'delivered', header.version + 1,
    pg_catalog.jsonb_build_object(
      'recipient_name', cleaned_name,
      'proof_reference', cleaned_proof,
      'pod_photo_asset', photo.id,
      'pod_signature_asset', signature.id,
      'pod_latitude', geo_lat,
      'pod_longitude', geo_lng
    ),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'acknowledge_dispatch_delivery', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object(
      'recipient_name', cleaned_name,
      'proof_reference', cleaned_proof,
      'pod_photo_asset', photo.id,
      'pod_signature_asset', signature.id,
      'pod_latitude', geo_lat,
      'pod_longitude', geo_lng
    )
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

revoke all on function public.acknowledge_dispatch_delivery(
  uuid, text, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) from public, anon, service_role;
grant execute on function public.acknowledge_dispatch_delivery(
  uuid, text, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) to authenticated;

notify pgrst, 'reload schema';

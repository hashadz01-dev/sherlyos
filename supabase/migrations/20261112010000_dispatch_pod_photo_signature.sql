-- Proof of delivery: store-front photo (geo-tagged) + shop-owner digital signature.
-- Bytes live in private bucket dispatch-pod-proofs. Catalog rows finalize after magic-byte checks.

alter table public.stock_dispatch_requests
  add column if not exists pod_photo_path text,
  add column if not exists pod_signature_path text,
  add column if not exists pod_latitude numeric(9, 6),
  add column if not exists pod_longitude numeric(9, 6),
  add column if not exists pod_geo_accuracy_m numeric(8, 2),
  add column if not exists pod_captured_at timestamptz;

comment on column public.stock_dispatch_requests.pod_photo_path is
  'Storage path of the geo-tagged store-front photo captured at proof of delivery.';
comment on column public.stock_dispatch_requests.pod_signature_path is
  'Storage path of the shop-owner digital signature (docseal) captured at proof of delivery.';

create table if not exists public.stock_dispatch_pod_assets (
  id uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references public.stock_dispatch_requests (id) on delete cascade,
  asset_kind text not null,
  storage_path text not null,
  mime_type text,
  file_size integer,
  uploaded_by uuid not null references auth.users (id),
  uploaded_at timestamptz not null default pg_catalog.clock_timestamp(),
  verified_at timestamptz,
  constraint stock_dispatch_pod_assets_kind_check
    check (asset_kind in ('store_photo', 'signature')),
  constraint stock_dispatch_pod_assets_path_key unique (storage_path),
  constraint stock_dispatch_pod_assets_path_shape
    check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  constraint stock_dispatch_pod_assets_mime_check
    check (
      mime_type is null
      or mime_type in ('image/jpeg', 'image/png', 'image/webp')
    ),
  constraint stock_dispatch_pod_assets_size_check
    check (file_size is null or (file_size > 0 and file_size <= 10485760))
);

create unique index if not exists stock_dispatch_pod_assets_open_kind_uidx
  on public.stock_dispatch_pod_assets (dispatch_id, asset_kind)
  where verified_at is null;

create index if not exists stock_dispatch_pod_assets_dispatch_idx
  on public.stock_dispatch_pod_assets (dispatch_id, uploaded_at);

comment on table public.stock_dispatch_pod_assets is
  'Staging + finalized POD photo/signature metadata. Bytes live in dispatch-pod-proofs.';

alter table public.stock_dispatch_pod_assets enable row level security;

create or replace function app_private.guard_dispatch_pod_asset()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('app.dispatch_pod_discard', true) is distinct from 'on' then
      raise exception 'dispatch pod asset cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if pg_catalog.current_setting('app.dispatch_pod_write', true) is distinct from 'on' then
      raise exception 'dispatch pod asset cannot be changed' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
    and pg_catalog.current_setting('app.dispatch_pod_write', true) is distinct from 'on'
  then
    raise exception 'dispatch pod asset cannot be changed' using errcode = '42501';
  end if;

  if old.verified_at is not null
    and pg_catalog.current_setting('app.dispatch_pod_write', true) is distinct from 'on'
  then
    raise exception 'dispatch pod asset cannot be changed' using errcode = '42501';
  end if;

  if pg_catalog.current_setting('app.dispatch_pod_write', true) is distinct from 'on' then
    raise exception 'dispatch pod asset cannot be changed' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists stock_dispatch_pod_assets_guard on public.stock_dispatch_pod_assets;
create trigger stock_dispatch_pod_assets_guard
  before insert or update or delete on public.stock_dispatch_pod_assets
  for each row execute function app_private.guard_dispatch_pod_asset();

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

  begin
    perform app_private.assert_dispatch_executor(header);
    return true;
  exception
    when sqlstate '42501' then
      return false;
  end;
end;
$$;

create or replace function app_private.can_store_dispatch_pod_asset(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.stock_dispatch_pod_assets
    join public.stock_dispatch_requests
      on stock_dispatch_requests.id = stock_dispatch_pod_assets.dispatch_id
    where stock_dispatch_pod_assets.storage_path = object_name
      and stock_dispatch_pod_assets.verified_at is null
      and stock_dispatch_pod_assets.uploaded_by = auth.uid()
      and app_private.can_capture_dispatch_pod(stock_dispatch_requests)
  );
$$;

create or replace function app_private.can_read_dispatch_pod_asset(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.stock_dispatch_pod_assets
    join public.stock_dispatch_requests
      on stock_dispatch_requests.id = stock_dispatch_pod_assets.dispatch_id
    where stock_dispatch_pod_assets.storage_path = object_name
      and stock_dispatch_pod_assets.verified_at is not null
      and app_private.dispatch_can_view(stock_dispatch_requests)
  );
$$;

create or replace function public.create_dispatch_pod_asset_upload(
  target_dispatch uuid,
  asset_kind text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  asset_id uuid := pg_catalog.gen_random_uuid();
  object_path text;
  cleaned_kind text;
begin
  perform set_config('app.dispatch_pod_write', 'on', true);

  cleaned_kind := btrim(coalesce(asset_kind, ''));
  if cleaned_kind not in ('store_photo', 'signature') then
    raise exception 'unknown proof asset kind' using errcode = '23514';
  end if;

  select *
  into header
  from public.stock_dispatch_requests
  where id = target_dispatch
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.can_capture_dispatch_pod(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Replace any unfinished upload of the same kind so the driver can retry.
  perform set_config('app.dispatch_pod_discard', 'on', true);
  delete from public.stock_dispatch_pod_assets
  where stock_dispatch_pod_assets.dispatch_id = header.id
    and stock_dispatch_pod_assets.asset_kind = cleaned_kind
    and stock_dispatch_pod_assets.verified_at is null;

  object_path := header.id::text || '/' || asset_id::text;

  insert into public.stock_dispatch_pod_assets (
    id, dispatch_id, asset_kind, storage_path, uploaded_by
  )
  values (asset_id, header.id, cleaned_kind, object_path, auth.uid());

  perform app_private.write_audit(
    auth.uid(),
    'create_dispatch_pod_asset_upload',
    'stock_dispatch_requests',
    header.id,
    pg_catalog.jsonb_build_object(
      'asset_id', asset_id,
      'asset_kind', cleaned_kind
    )
  );

  return pg_catalog.jsonb_build_object(
    'id', asset_id,
    'bucket', 'dispatch-pod-proofs',
    'path', object_path,
    'asset_kind', cleaned_kind
  );
end;
$$;

create or replace function public.finalize_dispatch_pod_asset_upload(
  target_asset uuid,
  image_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  asset public.stock_dispatch_pod_assets;
  cleaned text;
  payload bytea;
  object_owner uuid;
  object_size bigint;
  object_etag text;
  object_mime text;
  detected_mime text;
begin
  perform set_config('app.dispatch_pod_write', 'on', true);

  select *
  into asset
  from public.stock_dispatch_pod_assets
  where stock_dispatch_pod_assets.id = target_asset
  for update;

  if not found or asset.uploaded_by is distinct from auth.uid() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into header
  from public.stock_dispatch_requests
  where id = asset.dispatch_id
  for update;

  if not found
    or not app_private.can_capture_dispatch_pod(header)
    or asset.verified_at is not null
  then
    raise exception 'dispatch pod asset cannot be changed' using errcode = '42501';
  end if;

  cleaned := pg_catalog.replace(pg_catalog.btrim(coalesce(image_base64, '')), E'\n', '');
  if cleaned like 'data:%' then
    cleaned := pg_catalog.split_part(cleaned, ',', 2);
  end if;

  if cleaned = '' or pg_catalog.char_length(cleaned) > 14000000 then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  begin
    payload := pg_catalog.decode(cleaned, 'base64');
  exception
    when others then
      raise exception 'photo content could not be verified' using errcode = '23514';
  end;

  if payload is null
    or pg_catalog.octet_length(payload) < 3
    or pg_catalog.octet_length(payload) > 10485760
  then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  detected_mime := app_private.detected_image_mime(payload);
  if detected_mime is null then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  -- Signatures must be PNG from the canvas docseal; store photos may be jpeg/png/webp.
  if asset.asset_kind = 'signature' and detected_mime is distinct from 'image/png' then
    raise exception 'signature must be a PNG image' using errcode = '23514';
  end if;

  object_size := pg_catalog.octet_length(payload);
  object_etag := pg_catalog.encode(extensions.digest(payload, 'md5'), 'hex');
  object_mime := detected_mime;

  select storage.objects.owner
  into object_owner
  from storage.objects
  where storage.objects.bucket_id = 'dispatch-pod-proofs'
    and storage.objects.name = asset.storage_path;

  if not found then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  if object_owner is not null and object_owner is distinct from asset.uploaded_by then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  update storage.objects
  set
    owner = asset.uploaded_by,
    owner_id = asset.uploaded_by::text,
    metadata = pg_catalog.jsonb_build_object(
      'size', object_size,
      'mimetype', object_mime,
      'eTag', object_etag
    )
  where storage.objects.bucket_id = 'dispatch-pod-proofs'
    and storage.objects.name = asset.storage_path;

  update public.stock_dispatch_pod_assets
  set
    mime_type = detected_mime,
    file_size = pg_catalog.octet_length(payload),
    verified_at = pg_catalog.clock_timestamp()
  where stock_dispatch_pod_assets.id = asset.id;

  perform app_private.write_audit(
    auth.uid(),
    'finalize_dispatch_pod_asset_upload',
    'stock_dispatch_requests',
    header.id,
    pg_catalog.jsonb_build_object(
      'asset_id', asset.id,
      'asset_kind', asset.asset_kind,
      'mime_type', detected_mime
    )
  );
end;
$$;

create or replace function public.get_dispatch_pod_asset_url(
  target_dispatch uuid,
  asset_kind text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  asset public.stock_dispatch_pod_assets;
  cleaned_kind text;
begin
  cleaned_kind := btrim(coalesce(asset_kind, ''));
  if cleaned_kind not in ('store_photo', 'signature') then
    raise exception 'unknown proof asset kind' using errcode = '23514';
  end if;

  select *
  into header
  from public.stock_dispatch_requests
  where id = target_dispatch;

  if not found or not app_private.dispatch_can_view(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into asset
  from public.stock_dispatch_pod_assets
  where stock_dispatch_pod_assets.dispatch_id = header.id
    and stock_dispatch_pod_assets.asset_kind = cleaned_kind
    and stock_dispatch_pod_assets.verified_at is not null
  order by stock_dispatch_pod_assets.verified_at desc, stock_dispatch_pod_assets.id desc
  limit 1;

  if not found then
    raise exception 'proof asset not found' using errcode = 'P0002';
  end if;

  return pg_catalog.jsonb_build_object(
    'bucket', 'dispatch-pod-proofs',
    'path', asset.storage_path,
    'mime_type', asset.mime_type,
    'asset_kind', asset.asset_kind
  );
end;
$$;

-- Phase SQL tests attach a verified 1×1 PNG without a browser upload round-trip.
create or replace function public.seed_dispatch_pod_assets(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  photo jsonb;
  signature jsonb;
  tiny_png text :=
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  photo_id uuid;
  signature_id uuid;
begin
  select *
  into header
  from public.stock_dispatch_requests
  where id = target_dispatch
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  photo := public.create_dispatch_pod_asset_upload(header.id, 'store_photo');
  signature := public.create_dispatch_pod_asset_upload(header.id, 'signature');
  photo_id := (photo ->> 'id')::uuid;
  signature_id := (signature ->> 'id')::uuid;

  insert into storage.objects (bucket_id, name, owner, owner_id, version, metadata)
  values
    (
      'dispatch-pod-proofs',
      photo ->> 'path',
      auth.uid(),
      auth.uid()::text,
      'seed',
      pg_catalog.jsonb_build_object('mimetype', 'image/png', 'size', 68)
    ),
    (
      'dispatch-pod-proofs',
      signature ->> 'path',
      auth.uid(),
      auth.uid()::text,
      'seed',
      pg_catalog.jsonb_build_object('mimetype', 'image/png', 'size', 68)
    );

  perform public.finalize_dispatch_pod_asset_upload(photo_id, tiny_png);
  perform public.finalize_dispatch_pod_asset_upload(signature_id, tiny_png);

  return pg_catalog.jsonb_build_object(
    'pod_photo_asset', photo_id,
    'pod_signature_asset', signature_id,
    'pod_latitude', 10.015900,
    'pod_longitude', 76.341900,
    'pod_captured_at', pg_catalog.clock_timestamp(),
    'pod_geo_accuracy_m', 12.5
  );
end;
$$;

drop function if exists public.acknowledge_dispatch_delivery(uuid, text, text, integer, text, text);

create function public.acknowledge_dispatch_delivery(
  target_dispatch uuid,
  recipient_name text,
  acknowledgement_notes text,
  expected_version integer,
  idempotency_key text,
  proof_reference text default null,
  pod_photo_asset uuid default null,
  pod_signature_asset uuid default null,
  pod_latitude numeric default null,
  pod_longitude numeric default null,
  pod_captured_at timestamptz default null,
  pod_geo_accuracy_m numeric default null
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

  if pod_latitude is null or pod_longitude is null then
    raise exception 'delivery geo tag is required' using errcode = '23514';
  end if;

  if pod_latitude < -90 or pod_latitude > 90
    or pod_longitude < -180 or pod_longitude > 180
  then
    raise exception 'delivery geo tag is invalid' using errcode = '23514';
  end if;

  if pod_geo_accuracy_m is not null
    and (pod_geo_accuracy_m < 0 or pod_geo_accuracy_m > 50000)
  then
    raise exception 'delivery geo accuracy is invalid' using errcode = '23514';
  end if;

  captured_at := coalesce(pod_captured_at, pg_catalog.clock_timestamp());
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

  update public.stock_dispatch_requests
  set
    status = 'delivered',
    delivery_outcome = 'delivered',
    recipient_name = cleaned_name,
    acknowledgement_notes = cleaned_notes,
    proof_reference = cleaned_proof,
    pod_photo_path = photo.storage_path,
    pod_signature_path = signature.storage_path,
    pod_latitude = pod_latitude,
    pod_longitude = pod_longitude,
    pod_geo_accuracy_m = pod_geo_accuracy_m,
    pod_captured_at = captured_at,
    acknowledged_at = pg_catalog.clock_timestamp(),
    acknowledged_by = auth.uid(),
    delivered_at = pg_catalog.clock_timestamp(),
    attempted_at = coalesce(header.attempted_at, pg_catalog.clock_timestamp()),
    return_required = false,
    version = header.version + 1
  where id = header.id;

  perform app_private.record_delivery_attempt(
    header, 'delivered', cleaned_notes,
    pg_catalog.jsonb_build_object(
      'recipient_name', cleaned_name,
      'proof_reference', cleaned_proof,
      'pod_photo_asset', photo.id,
      'pod_signature_asset', signature.id,
      'pod_latitude', pod_latitude,
      'pod_longitude', pod_longitude
    )
  );

  perform app_private.dispatch_event(
    header.id, 'delivered', header.status, 'delivered', header.version + 1,
    pg_catalog.jsonb_build_object(
      'recipient_name', cleaned_name,
      'proof_reference', cleaned_proof,
      'pod_photo_asset', photo.id,
      'pod_signature_asset', signature.id,
      'pod_latitude', pod_latitude,
      'pod_longitude', pod_longitude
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
      'pod_latitude', pod_latitude,
      'pod_longitude', pod_longitude
    )
  );

  return app_private.dispatch_payload(header.id);
end;
$$;

create or replace function app_private.dispatch_payload(target_dispatch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
  selected_order public.orders%rowtype;
  picking public.stock_picking_requests%rowtype;
  shipment public.order_shipments%rowtype;
  selected_vehicle public.vehicles%rowtype;
  return_header public.stock_delivery_returns;
begin
  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch;

  if not found or not app_private.dispatch_can_view(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected_order from public.orders where id = header.order_id;
  select * into picking from public.stock_picking_requests where id = header.picking_request_id;
  shipment := app_private.open_shipment_for_picking(header.picking_request_id);
  if header.vehicle_id is not null then
    select * into selected_vehicle from public.vehicles where vehicles.id = header.vehicle_id;
  end if;
  select * into return_header
  from public.stock_delivery_returns
  where stock_delivery_returns.dispatch_id = header.id;

  return pg_catalog.jsonb_build_object(
    'id', header.id,
    'request_number', header.request_number,
    'order_id', header.order_id,
    'order_number', selected_order.order_number,
    'order_status', selected_order.status,
    'order_version', selected_order.version,
    'fulfilment_status', selected_order.fulfilment_status,
    'shop_id', selected_order.shop_id,
    'branch_id', header.branch_id,
    'picking_request_id', header.picking_request_id,
    'picking_request_number', picking.request_number,
    'picking_status', picking.status,
    'picking_version', picking.version,
    'delivery_note_id', header.delivery_note_id,
    'delivery_note_number', (
      select delivery_notes.delivery_note_number
      from public.delivery_notes
      where delivery_notes.id = header.delivery_note_id
    ),
    'delivery_note_status', (
      select delivery_notes.status
      from public.delivery_notes
      where delivery_notes.id = header.delivery_note_id
    ),
    'shipment_id', shipment.id,
    'shipment_number', shipment.shipment_number,
    'shipment_status', shipment.status,
    'shipment_revision', shipment.revision,
    'backorder_id', shipment.backorder_id,
    'status', header.status,
    'version', header.version,
    'stock_consumed', header.stock_consumed,
    'posted_transaction_id', header.posted_transaction_id,
    'physical_return_status', header.physical_return_status,
    'return_required', header.return_required,
    'return_id', return_header.id,
    'return_number', return_header.return_number,
    'return_status', return_header.status,
    'return_version', return_header.version,
    'delivery_outcome', header.delivery_outcome,
    'proof_reference', header.proof_reference,
    'pod_photo_path', header.pod_photo_path,
    'pod_signature_path', header.pod_signature_path,
    'pod_latitude', header.pod_latitude,
    'pod_longitude', header.pod_longitude,
    'pod_geo_accuracy_m', header.pod_geo_accuracy_m,
    'pod_captured_at', header.pod_captured_at,
    'attempted_at', header.attempted_at,
    'assigned_to', header.assigned_to,
    'assigned_to_name', (
      select profiles.full_name from public.profiles where profiles.id = header.assigned_to
    ),
    'assigned_at', header.assigned_at,
    'vehicle_id', header.vehicle_id,
    'vehicle_registration', selected_vehicle.registration_number,
    'vehicle_name', selected_vehicle.display_name,
    'vehicle_type', selected_vehicle.vehicle_type
  ) || pg_catalog.jsonb_build_object(
    'dispatched_by', header.dispatched_by,
    'dispatched_at', header.dispatched_at,
    'in_transit_at', header.in_transit_at,
    'delivered_at', header.delivered_at,
    'exception_at', header.exception_at,
    'exception_reason', header.exception_reason,
    'recipient_name', header.recipient_name,
    'acknowledgement_notes', header.acknowledgement_notes,
    'acknowledged_at', header.acknowledged_at,
    'cancelled_at', header.cancelled_at,
    'cancellation_reason', header.cancellation_reason,
    'created_by', header.created_by,
    'created_at', header.created_at,
    'updated_at', header.updated_at,
    'cutover', pg_catalog.jsonb_build_object(
      'dual_write_enabled', exists (
        select 1 from public.app_configuration
        where key = 'stock.lots.dual_write_enabled' and value = 'true'::jsonb
      ),
      'aggregate_only_blocked', exists (
        select 1 from public.app_configuration
        where key = 'stock.lots.aggregate_only_blocked' and value = 'true'::jsonb
      )
    ),
    'total_cases', coalesce((
      select sum(q.dispatched_cases)::integer
      from app_private.dispatch_line_quantities(header) q
    ), 0),
    'reservations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_reservations.id,
        'order_line_id', stock_reservations.order_line_id,
        'product_id', stock_reservations.product_id,
        'sku', products.sku,
        'product_name', products.name,
        'crate_id', stock_reservations.crate_id,
        'crate_code', crates.code,
        'zone_code', zones.code,
        'lot_id', stock_reservations.lot_id,
        'manufacturer_lot_code', stock_lots.manufacturer_lot_code,
        'expiry_date', stock_lots.expiry_date,
        'received_on', stock_lots.received_on,
        'lot_status', stock_lots.status,
        'reserved_cases', stock_reservations.reserved_cases,
        'picked_cases', stock_reservations.picked_cases,
        'status', stock_reservations.status
      ) order by products.sku, crates.code, stock_lots.id)
      from public.stock_reservations
      join public.products on products.id = stock_reservations.product_id
      join public.crates on crates.id = stock_reservations.crate_id
      join public.zones on zones.id = crates.zone_id
      join public.stock_lots on stock_lots.id = stock_reservations.lot_id
      where stock_reservations.picking_request_id = header.picking_request_id
        and stock_reservations.status in ('active', 'consumed')
    ), '[]'::jsonb),
    'delivery_lines', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'order_line_id', qty.order_line_id,
        'product_id', qty.product_id,
        'sku', products.sku,
        'product_name', products.name,
        'dispatched_cases', qty.dispatched_cases,
        'delivered_cases', stock_dispatch_outcome_lines.delivered_cases,
        'undelivered_cases', stock_dispatch_outcome_lines.undelivered_cases
      ) order by products.sku, qty.order_line_id)
      from app_private.dispatch_line_quantities(header) qty
      join public.products on products.id = qty.product_id
      left join public.stock_dispatch_outcome_lines
        on stock_dispatch_outcome_lines.dispatch_id = header.id
       and stock_dispatch_outcome_lines.order_line_id = qty.order_line_id
    ), '[]'::jsonb),
    'assignments', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_dispatch_assignments.id,
        'assignee', stock_dispatch_assignments.assignee,
        'assignee_name', profiles.full_name,
        'vehicle_id', stock_dispatch_assignments.vehicle_id,
        'assigned_by', stock_dispatch_assignments.assigned_by,
        'assigned_at', stock_dispatch_assignments.assigned_at,
        'unassigned_at', stock_dispatch_assignments.unassigned_at,
        'reason', stock_dispatch_assignments.reason
      ) order by stock_dispatch_assignments.assigned_at, stock_dispatch_assignments.id)
      from public.stock_dispatch_assignments
      join public.profiles on profiles.id = stock_dispatch_assignments.assignee
      where stock_dispatch_assignments.dispatch_id = header.id
    ), '[]'::jsonb),
    'attempts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_dispatch_delivery_attempts.id,
        'attempt_number', stock_dispatch_delivery_attempts.attempt_number,
        'outcome', stock_dispatch_delivery_attempts.outcome,
        'actor_id', stock_dispatch_delivery_attempts.actor_id,
        'attempted_at', stock_dispatch_delivery_attempts.attempted_at,
        'reason', stock_dispatch_delivery_attempts.reason
      ) order by stock_dispatch_delivery_attempts.attempt_number, stock_dispatch_delivery_attempts.id)
      from public.stock_dispatch_delivery_attempts
      where stock_dispatch_delivery_attempts.dispatch_id = header.id
    ), '[]'::jsonb),
    'events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_dispatch_events.id,
        'event_type', stock_dispatch_events.event_type,
        'actor_id', stock_dispatch_events.actor_id,
        'from_status', stock_dispatch_events.from_status,
        'to_status', stock_dispatch_events.to_status,
        'dispatch_version', stock_dispatch_events.dispatch_version,
        'payload', stock_dispatch_events.payload,
        'created_at', stock_dispatch_events.created_at
      ) order by stock_dispatch_events.created_at, stock_dispatch_events.id)
      from public.stock_dispatch_events
      where stock_dispatch_events.dispatch_id = header.id
    ), '[]'::jsonb)
  );
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'dispatch-pod-proofs',
  'dispatch-pod-proofs',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists dispatch_pod_proofs_insert on storage.objects;
create policy dispatch_pod_proofs_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'dispatch-pod-proofs'
    and app_private.can_store_dispatch_pod_asset(name)
  );

drop policy if exists dispatch_pod_proofs_select on storage.objects;
create policy dispatch_pod_proofs_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'dispatch-pod-proofs'
    and app_private.can_read_dispatch_pod_asset(name)
  );

drop policy if exists stock_dispatch_pod_assets_select on public.stock_dispatch_pod_assets;
create policy stock_dispatch_pod_assets_select
  on public.stock_dispatch_pod_assets
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.stock_dispatch_requests
      where stock_dispatch_requests.id = stock_dispatch_pod_assets.dispatch_id
        and app_private.dispatch_can_view(stock_dispatch_requests)
    )
  );

revoke all on function app_private.guard_dispatch_pod_asset()
  from public, anon, authenticated, service_role;
revoke all on function app_private.can_capture_dispatch_pod(public.stock_dispatch_requests)
  from public, anon, authenticated, service_role;
revoke all on function app_private.can_store_dispatch_pod_asset(text)
  from public, anon, authenticated, service_role;
revoke all on function app_private.can_read_dispatch_pod_asset(text)
  from public, anon, authenticated, service_role;

revoke all on function public.create_dispatch_pod_asset_upload(uuid, text)
  from public, anon, service_role;
revoke all on function public.finalize_dispatch_pod_asset_upload(uuid, text)
  from public, anon, service_role;
revoke all on function public.get_dispatch_pod_asset_url(uuid, text)
  from public, anon, service_role;
revoke all on function public.seed_dispatch_pod_assets(uuid)
  from public, anon, service_role;
revoke all on function public.acknowledge_dispatch_delivery(
  uuid, text, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) from public, anon, service_role;

grant execute on function public.create_dispatch_pod_asset_upload(uuid, text) to authenticated;
grant execute on function public.finalize_dispatch_pod_asset_upload(uuid, text) to authenticated;
grant execute on function public.get_dispatch_pod_asset_url(uuid, text) to authenticated;
grant execute on function public.seed_dispatch_pod_assets(uuid) to authenticated;
grant execute on function public.acknowledge_dispatch_delivery(
  uuid, text, text, integer, text, text, uuid, uuid, numeric, numeric, timestamptz, numeric
) to authenticated;

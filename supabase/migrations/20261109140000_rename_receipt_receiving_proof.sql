-- Rename receipt payment-proof objects to receiving-proof (proof the product arrived).

-- Drop storage policies that depend on the old helper functions before rename.
drop policy if exists stock_receipt_payment_proofs_insert on storage.objects;
drop policy if exists stock_receipt_payment_proofs_select on storage.objects;

alter table public.stock_receipt_payment_proofs
  rename to stock_receipt_receiving_proofs;

alter index public.stock_receipt_payment_proofs_receipt_idx
  rename to stock_receipt_receiving_proofs_receipt_idx;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_pkey to stock_receipt_receiving_proofs_pkey;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_path_key to stock_receipt_receiving_proofs_path_key;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_path_shape to stock_receipt_receiving_proofs_path_shape;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_note_length to stock_receipt_receiving_proofs_note_length;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_mime_check to stock_receipt_receiving_proofs_mime_check;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_size_check to stock_receipt_receiving_proofs_size_check;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_receipt_id_fkey
  to stock_receipt_receiving_proofs_receipt_id_fkey;

alter table public.stock_receipt_receiving_proofs
  rename constraint stock_receipt_payment_proofs_uploaded_by_fkey
  to stock_receipt_receiving_proofs_uploaded_by_fkey;

drop policy if exists stock_receipt_payment_proofs_select
  on public.stock_receipt_receiving_proofs;

drop trigger if exists stock_receipt_payment_proofs_guard
  on public.stock_receipt_receiving_proofs;

comment on table public.stock_receipt_receiving_proofs is
  'Optional receiving-proof photos for a stock receipt. Bytes live in stock-receipt-receiving-proofs. verified_at marks finalized magic-byte validation.';

create or replace function app_private.guard_receipt_receiving_proof()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('app.receipt_receiving_proof_discard', true)
      is distinct from 'on'
    then
      raise exception 'receiving proof cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if pg_catalog.current_setting('app.receipt_receiving_proof_write', true)
      is distinct from 'on'
    then
      raise exception 'receiving proof cannot be changed' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.verified_at is not null
    and pg_catalog.current_setting('app.receipt_receiving_proof_write', true)
      is distinct from 'on'
  then
    raise exception 'receiving proof cannot be changed' using errcode = '42501';
  end if;

  if new.receipt_id is distinct from old.receipt_id
    or new.storage_path is distinct from old.storage_path
    or new.uploaded_by is distinct from old.uploaded_by
    or new.uploaded_at is distinct from old.uploaded_at
    or new.created_at is distinct from old.created_at
  then
    raise exception 'receiving proof cannot be changed' using errcode = '42501';
  end if;

  if pg_catalog.current_setting('app.receipt_receiving_proof_write', true)
    is distinct from 'on'
  then
    raise exception 'receiving proof cannot be changed' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger stock_receipt_receiving_proofs_guard
  before insert or update or delete on public.stock_receipt_receiving_proofs
  for each row execute function app_private.guard_receipt_receiving_proof();

drop function if exists app_private.guard_receipt_payment_proof();

create or replace function app_private.can_edit_receipt_receiving_proof(
  candidate public.stock_receipts
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return false;
  end if;

  if candidate.status not in ('draft', 'submitted', 'held') then
    return false;
  end if;

  if not app_private.can_work_at_branch(candidate.godown_id) then
    return false;
  end if;

  if app_private.has_permission('receiving.verify') then
    return true;
  end if;

  return app_private.has_permission('receiving.execute')
    and candidate.created_by = auth.uid();
end;
$$;

drop function if exists app_private.can_edit_receipt_payment_proof(public.stock_receipts);

create or replace function app_private.can_store_receipt_receiving_proof(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1
    from public.stock_receipt_receiving_proofs
    join public.stock_receipts
      on stock_receipts.id = stock_receipt_receiving_proofs.receipt_id
    where stock_receipt_receiving_proofs.storage_path = object_name
      and stock_receipt_receiving_proofs.verified_at is null
      and stock_receipt_receiving_proofs.uploaded_by = auth.uid()
      and app_private.can_edit_receipt_receiving_proof(stock_receipts)
  );
end;
$$;

drop function if exists app_private.can_store_receipt_payment_proof(text);

create or replace function app_private.can_read_receipt_receiving_proof(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1
    from public.stock_receipt_receiving_proofs
    join public.stock_receipts
      on stock_receipts.id = stock_receipt_receiving_proofs.receipt_id
    where stock_receipt_receiving_proofs.storage_path = object_name
      and stock_receipt_receiving_proofs.verified_at is not null
      and app_private.can_view_stock_receipt(stock_receipts)
  );
end;
$$;

drop function if exists app_private.can_read_receipt_payment_proof(text);

create or replace function app_private.receipt_receiving_proofs_json(target_receipt uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', stock_receipt_receiving_proofs.id,
          'finalized', stock_receipt_receiving_proofs.verified_at is not null,
          'mime_type', stock_receipt_receiving_proofs.mime_type,
          'uploaded_at', stock_receipt_receiving_proofs.uploaded_at,
          'note', stock_receipt_receiving_proofs.note
        )
        order by stock_receipt_receiving_proofs.uploaded_at, stock_receipt_receiving_proofs.id
      )
      from public.stock_receipt_receiving_proofs
      where stock_receipt_receiving_proofs.receipt_id = target_receipt
    ),
    '[]'::jsonb
  );
$$;

drop function if exists app_private.receipt_payment_proofs_json(uuid);

create or replace function public.get_stock_receipt(target_receipt uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
begin
  if not (
    app_private.has_permission('receiving.execute')
    or app_private.has_permission('receiving.verify')
    or app_private.has_permission('operations.monitor')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected
  from public.stock_receipts
  where stock_receipts.id = target_receipt;

  if selected.id is null or not app_private.can_view_stock_receipt(selected) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return app_private.stock_receipt_payload(selected.id)
    || pg_catalog.jsonb_build_object(
      'receiving_proofs',
      app_private.receipt_receiving_proofs_json(selected.id)
    );
end;
$$;

create or replace function public.create_receipt_receiving_proof_upload(
  target_receipt uuid,
  photo_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
  proof_id uuid := pg_catalog.gen_random_uuid();
  object_path text;
  note text;
  existing_count integer;
begin
  perform set_config('app.receipt_receiving_proof_write', 'on', true);
  selected := app_private.lock_stock_receipt(target_receipt);

  if not app_private.can_edit_receipt_receiving_proof(selected) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select count(*)::integer
  into existing_count
  from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.receipt_id = selected.id;

  if existing_count >= 5 then
    raise exception 'at most five receiving proof images are allowed' using errcode = '23514';
  end if;

  note := app_private.clean_optional_text(photo_note, 500);
  object_path := selected.id::text || '/' || proof_id::text;

  insert into public.stock_receipt_receiving_proofs (
    id, receipt_id, storage_path, uploaded_by, note
  )
  values (proof_id, selected.id, object_path, auth.uid(), note);

  perform app_private.write_audit(
    auth.uid(),
    'create_receipt_receiving_proof_upload',
    'stock_receipts',
    selected.id,
    pg_catalog.jsonb_build_object('proof_id', proof_id)
  );

  return pg_catalog.jsonb_build_object(
    'id', proof_id,
    'bucket', 'stock-receipt-receiving-proofs',
    'path', object_path
  );
end;
$$;

create or replace function public.finalize_receipt_receiving_proof_upload(
  target_proof uuid,
  image_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
  proof public.stock_receipt_receiving_proofs;
  cleaned text;
  payload bytea;
  object_owner uuid;
  object_size bigint;
  object_etag text;
  object_mime text;
  detected_mime text;
begin
  perform set_config('app.receipt_receiving_proof_write', 'on', true);

  select *
  into proof
  from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.id = target_proof
  for update;

  if not found or proof.uploaded_by is distinct from auth.uid() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  selected := app_private.lock_stock_receipt(proof.receipt_id);

  if not app_private.can_edit_receipt_receiving_proof(selected)
    or proof.verified_at is not null
  then
    raise exception 'receiving proof cannot be changed' using errcode = '42501';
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

  object_size := pg_catalog.octet_length(payload);
  object_etag := pg_catalog.encode(extensions.digest(payload, 'md5'), 'hex');
  object_mime := detected_mime;

  select storage.objects.owner
  into object_owner
  from storage.objects
  where storage.objects.bucket_id = 'stock-receipt-receiving-proofs'
    and storage.objects.name = proof.storage_path;

  if not found then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  if object_owner is not null and object_owner is distinct from proof.uploaded_by then
    raise exception 'photo content could not be verified' using errcode = '23514';
  end if;

  update storage.objects
  set
    owner = proof.uploaded_by,
    owner_id = proof.uploaded_by::text,
    metadata = pg_catalog.jsonb_build_object(
      'size', object_size,
      'mimetype', object_mime,
      'eTag', object_etag
    )
  where storage.objects.bucket_id = 'stock-receipt-receiving-proofs'
    and storage.objects.name = proof.storage_path;

  update public.stock_receipt_receiving_proofs
  set
    mime_type = detected_mime,
    file_size = pg_catalog.octet_length(payload),
    verified_at = pg_catalog.clock_timestamp()
  where stock_receipt_receiving_proofs.id = proof.id;

  perform app_private.write_audit(
    auth.uid(),
    'finalize_receipt_receiving_proof_upload',
    'stock_receipts',
    selected.id,
    pg_catalog.jsonb_build_object(
      'proof_id', proof.id,
      'mime_type', detected_mime
    )
  );
end;
$$;

create or replace function public.get_receipt_receiving_proof_url(target_proof uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  proof public.stock_receipt_receiving_proofs;
  header public.stock_receipts;
begin
  select *
  into proof
  from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.id = target_proof;

  if not found or proof.verified_at is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into header
  from public.stock_receipts
  where stock_receipts.id = proof.receipt_id;

  if header.id is null or not app_private.can_view_stock_receipt(header) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'bucket', 'stock-receipt-receiving-proofs',
    'path', proof.storage_path,
    'mime_type', proof.mime_type
  );
end;
$$;

create or replace function public.discard_receipt_receiving_proof(target_proof uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
  proof public.stock_receipt_receiving_proofs;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform set_config('app.receipt_receiving_proof_write', 'on', true);
  perform set_config('app.receipt_receiving_proof_discard', 'on', true);

  select *
  into proof
  from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.id = target_proof
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  selected := app_private.lock_stock_receipt(proof.receipt_id);

  if not app_private.can_edit_receipt_receiving_proof(selected) then
    raise exception 'receiving proof cannot be changed' using errcode = '42501';
  end if;

  if not app_private.has_permission('receiving.verify')
    and proof.uploaded_by is distinct from auth.uid()
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  delete from storage.objects
  where storage.objects.bucket_id in (
    'stock-receipt-receiving-proofs',
    'stock-receipt-payment-proofs'
  )
    and storage.objects.name = proof.storage_path;

  delete from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.id = proof.id;

  perform app_private.write_audit(
    auth.uid(),
    'discard_receipt_receiving_proof',
    'stock_receipts',
    selected.id,
    pg_catalog.jsonb_build_object('proof_id', proof.id)
  );

  return public.get_stock_receipt(selected.id);
end;
$$;

drop function if exists public.create_receipt_payment_proof_upload(uuid, text);
drop function if exists public.finalize_receipt_payment_proof_upload(uuid, text);
drop function if exists public.get_receipt_payment_proof_url(uuid);
drop function if exists public.discard_receipt_payment_proof(uuid);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'stock-receipt-receiving-proofs',
  'stock-receipt-receiving-proofs',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy stock_receipt_receiving_proofs_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'stock-receipt-receiving-proofs'
    and app_private.can_store_receipt_receiving_proof(name)
  );

create policy stock_receipt_receiving_proofs_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'stock-receipt-receiving-proofs'
    and app_private.can_read_receipt_receiving_proof(name)
  );

create policy stock_receipt_receiving_proofs_select
  on public.stock_receipt_receiving_proofs
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.stock_receipts
      where stock_receipts.id = stock_receipt_receiving_proofs.receipt_id
        and app_private.can_view_stock_receipt(stock_receipts)
    )
  );

revoke all on function app_private.guard_receipt_receiving_proof()
  from public, anon, authenticated, service_role;
revoke all on function app_private.can_edit_receipt_receiving_proof(public.stock_receipts)
  from public, anon, authenticated, service_role;
revoke all on function app_private.can_store_receipt_receiving_proof(text)
  from public, anon, authenticated, service_role;
revoke all on function app_private.can_read_receipt_receiving_proof(text)
  from public, anon, authenticated, service_role;
revoke all on function app_private.receipt_receiving_proofs_json(uuid)
  from public, anon, authenticated, service_role;

revoke all on function public.create_receipt_receiving_proof_upload(uuid, text)
  from public, anon, service_role;
revoke all on function public.finalize_receipt_receiving_proof_upload(uuid, text)
  from public, anon, service_role;
revoke all on function public.get_receipt_receiving_proof_url(uuid)
  from public, anon, service_role;
revoke all on function public.discard_receipt_receiving_proof(uuid)
  from public, anon, service_role;

grant execute on function public.create_receipt_receiving_proof_upload(uuid, text)
  to authenticated;
grant execute on function public.finalize_receipt_receiving_proof_upload(uuid, text)
  to authenticated;
grant execute on function public.get_receipt_receiving_proof_url(uuid)
  to authenticated;
grant execute on function public.discard_receipt_receiving_proof(uuid)
  to authenticated;

comment on function public.create_receipt_receiving_proof_upload(uuid, text) is
  'Creates a private receiving-proof upload slot on draft, submitted, or held receipts.';
comment on function public.finalize_receipt_receiving_proof_upload(uuid, text) is
  'Verifies uploaded receiving-proof bytes and finalizes the catalog row.';
comment on function public.get_receipt_receiving_proof_url(uuid) is
  'Returns private bucket and path for a finalized receiving-proof image.';
comment on function public.discard_receipt_receiving_proof(uuid) is
  'Removes a receiving-proof image before the receipt is posted or cancelled.';

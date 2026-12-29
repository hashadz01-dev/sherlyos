-- Pack photos chosen on the product form. Catalogue cards already render
-- products.image_url, including the older /products/... static paths.
-- New uploads land in a public bucket so those cards can keep using <img src>.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-photos',
  'product-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists product_photos_select on storage.objects;
drop policy if exists product_photos_insert on storage.objects;
drop policy if exists product_photos_update on storage.objects;
drop policy if exists product_photos_delete on storage.objects;

-- Public URLs already serve the file. Keep listing off so the bucket is not enumerable.
create policy product_photos_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'product-photos'
    and app_private.has_permission('products.manage')
    and storage.allow_any_operation(array[
      'object.get_authenticated',
      'object.get_authenticated_info',
      'storage.object.delete_many'
    ])
  );

create policy product_photos_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'product-photos'
    and app_private.has_permission('products.manage')
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );

create policy product_photos_update
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'product-photos'
    and app_private.has_permission('products.manage')
  )
  with check (
    bucket_id = 'product-photos'
    and app_private.has_permission('products.manage')
    and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );

create policy product_photos_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'product-photos'
    and app_private.has_permission('products.manage')
  );

-- Dedicated writer: product managers can attach or clear a pack photo without
-- rewriting SKU, supplier, or category.
create or replace function public.set_product_image_url(
  p_product_id uuid,
  p_image_url text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned text;
  row_products public.products;
  expected_prefix text;
begin
  perform app_private.assert_permission('products.manage');

  cleaned := nullif(btrim(coalesce(p_image_url, '')), '');
  if cleaned is not null then
    if pg_catalog.char_length(cleaned) > 1000 then
      raise exception 'image url is too long' using errcode = '23514';
    end if;
    -- Keep seeded catalogue paths, and accept only this product's uploaded object.
    expected_prefix := '/storage/v1/object/public/product-photos/' || p_product_id::text || '/';
    if cleaned ~ '^/products/[A-Za-z0-9._/-]+$' then
      null;
    elsif cleaned ~ '^https?://[^[:space:]]+$'
      and pg_catalog.strpos(cleaned, expected_prefix) > 0 then
      null;
    else
      raise exception 'image url is not a product photo' using errcode = '23514';
    end if;
  end if;

  update public.products
  set
    image_url = cleaned,
    updated_at = pg_catalog.clock_timestamp()
  where products.id = p_product_id
  returning * into row_products;

  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'set_product_image_url',
    'products',
    p_product_id,
    pg_catalog.jsonb_build_object('image_url', cleaned)
  );

  return jsonb_build_object(
    'id', row_products.id,
    'sku', row_products.sku,
    'image_url', row_products.image_url
  );
end;
$$;

revoke all on function public.set_product_image_url(uuid, text)
  from public, anon, service_role;
grant execute on function public.set_product_image_url(uuid, text)
  to authenticated;

comment on function public.set_product_image_url(uuid, text) is
  'Sets or clears products.image_url. Accepts a seeded /products path or this product''s public product-photos URL.';

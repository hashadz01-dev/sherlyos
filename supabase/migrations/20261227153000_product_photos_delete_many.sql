-- storage.remove() checks SELECT under storage.object.delete_many.
-- The first product-photos SELECT policy named object.delete, so managers
-- could upload a pack photo but could not remove the stored file afterwards.

drop policy if exists product_photos_select on storage.objects;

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

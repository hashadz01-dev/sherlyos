/**
 * Employee profile photos — private storage bucket + RLS.
 * Paths stored on public.employees.photo_path (object name within this bucket).
 */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'employee-photos',
  'employee-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists employee_photos_select on storage.objects;
drop policy if exists employee_photos_insert on storage.objects;
drop policy if exists employee_photos_update on storage.objects;
drop policy if exists employee_photos_delete on storage.objects;

create policy employee_photos_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'employee-photos'
    and (
      app_private.has_permission('employees.read')
      or app_private.has_permission('employees.manage')
    )
  );

create policy employee_photos_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'employee-photos'
    and app_private.has_permission('employees.manage')
  );

create policy employee_photos_update
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'employee-photos'
    and app_private.has_permission('employees.manage')
  )
  with check (
    bucket_id = 'employee-photos'
    and app_private.has_permission('employees.manage')
  );

create policy employee_photos_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'employee-photos'
    and app_private.has_permission('employees.manage')
  );

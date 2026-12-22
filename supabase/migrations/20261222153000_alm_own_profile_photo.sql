-- Signed-in employees can read and replace only their own profile photo.
-- HR with employees.read / employees.manage keeps the existing company-wide access.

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
      or (storage.foldername(name))[1] = public.leave_get_my_employee_id()::text
    )
  );

create policy employee_photos_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'employee-photos'
    and (
      app_private.has_permission('employees.manage')
      or (storage.foldername(name))[1] = public.leave_get_my_employee_id()::text
    )
  );

create policy employee_photos_update
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'employee-photos'
    and (
      app_private.has_permission('employees.manage')
      or (storage.foldername(name))[1] = public.leave_get_my_employee_id()::text
    )
  )
  with check (
    bucket_id = 'employee-photos'
    and (
      app_private.has_permission('employees.manage')
      or (storage.foldername(name))[1] = public.leave_get_my_employee_id()::text
    )
  );

create policy employee_photos_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'employee-photos'
    and (
      app_private.has_permission('employees.manage')
      or (storage.foldername(name))[1] = public.leave_get_my_employee_id()::text
    )
  );

-- Persist the caller's own photo path. Null clears the photo.
create or replace function public.alm_set_my_profile_photo(p_photo_path text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_id uuid;
  previous_path text;
  clean_path text := nullif(btrim(coalesce(p_photo_path, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  if not (
    app_private.has_permission('leave.read')
    or app_private.has_permission('attendance.read')
  ) then
    raise exception 'Not allowed to update profile' using errcode = '42501';
  end if;

  select public.leave_get_my_employee_id() into my_id;
  if my_id is null then
    raise exception 'HR profile is not linked.' using errcode = '42501';
  end if;

  if clean_path is not null then
    -- Object name must stay inside this employee's folder and match the upload name.
    if clean_path !~ ('^' || my_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
      raise exception 'Photo path is invalid.' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from storage.objects
      where bucket_id = 'employee-photos'
        and name = clean_path
    ) then
      raise exception 'Photo upload was not found.' using errcode = '23514';
    end if;
  end if;

  select e.photo_path into previous_path
  from public.employees e
  where e.id = my_id
  for update;

  update public.employees
  set
    photo_path = clean_path,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = my_id;

  if not found then
    raise exception 'HR profile is not linked.' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    my_id,
    'employee.self_photo',
    jsonb_build_object('photo_path', clean_path)
  );

  return previous_path;
end;
$$;

comment on function public.alm_set_my_profile_photo(text) is
  'Own ALM profile photo: store or clear employees.photo_path for the signed-in employee and return the previous path.';

revoke all on function public.alm_set_my_profile_photo(text) from public, anon;
grant execute on function public.alm_set_my_profile_photo(text) to authenticated;

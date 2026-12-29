-- Driver and Helper selfies wait for Accounts. A punch is written only after verification,
-- using the selfie time so the attendance day stays the time the person recorded it.

insert into public.permissions (code, description)
values (
  'attendance.verify',
  'Verify Driver and Helper delivery attendance selfies before they count as punches.'
)
on conflict (code) do update
set description = excluded.description;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'attendance.verify'
where roles.code in ('accounts', 'admin', 'developer')
on conflict do nothing;

alter table public.delivery_attendance_marks
  add column if not exists status text not null default 'pending',
  add column if not exists verified_by uuid references auth.users (id) on delete set null,
  add column if not exists verified_at timestamptz,
  add column if not exists review_note text;

alter table public.delivery_attendance_marks
  drop constraint if exists delivery_attendance_status_check;

alter table public.delivery_attendance_marks
  add constraint delivery_attendance_status_check
  check (status in ('pending', 'verified', 'rejected'));

-- Marks that already wrote a punch stay attendance. New marks stay pending until Accounts decides.
update public.delivery_attendance_marks
set status = 'verified'
where punch_id is not null
  and status = 'pending';

alter table public.delivery_attendance_marks
  drop constraint if exists delivery_attendance_one_kind_per_day;

drop index if exists public.delivery_attendance_one_open_kind;

-- A rejected selfie can be taken again. Pending and verified still allow only one In and one Out.
create unique index delivery_attendance_one_open_kind
  on public.delivery_attendance_marks (employee_id, work_date, kind)
  where status in ('pending', 'verified');

drop policy if exists delivery_attendance_select on storage.objects;

create policy delivery_attendance_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'delivery-attendance'
    and (
      app_private.has_permission('attendance.read')
      or app_private.has_permission('attendance.verify')
      or (storage.foldername(name))[1] = app_private.delivery_crew_employee_id()::text
    )
  );

create or replace function app_private.delivery_attendance_mark_json(marks public.delivery_attendance_marks)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', marks.id,
    'kind', marks.kind,
    'status', marks.status,
    'captured_at', marks.captured_at,
    'latitude', marks.latitude,
    'longitude', marks.longitude,
    'accuracy_m', marks.accuracy_m,
    'place_label', marks.place_label,
    'photo_path', marks.photo_path,
    'review_note', marks.review_note
  );
$$;

revoke all on function app_private.delivery_attendance_mark_json(public.delivery_attendance_marks) from public, anon, authenticated;

create or replace function public.delivery_attendance_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  crew_id uuid;
  work_day date := (timezone('Asia/Kolkata', now()))::date;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  crew_id := app_private.delivery_crew_employee_id();

  return jsonb_build_object(
    'can_record', crew_id is not null,
    'employee_id', crew_id,
    'work_date', work_day,
    'marks', coalesce(
      (
        select jsonb_agg(app_private.delivery_attendance_mark_json(marks) order by marks.captured_at)
        from public.delivery_attendance_marks marks
        where marks.employee_id = crew_id
          and marks.work_date = work_day
          and marks.status in ('pending', 'verified', 'rejected')
      ),
      '[]'::jsonb
    )
  );
end;
$$;

create or replace function public.list_delivery_attendance(
  p_employee_id uuid,
  p_work_date date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  crew_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  crew_id := app_private.delivery_crew_employee_id();
  if not app_private.has_permission('attendance.read')
    and not app_private.has_permission('attendance.verify')
    and (crew_id is null or crew_id <> p_employee_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(app_private.delivery_attendance_mark_json(marks) order by marks.captured_at)
      from public.delivery_attendance_marks marks
      where marks.employee_id = p_employee_id
        and marks.work_date = p_work_date
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.record_delivery_attendance(
  p_kind text,
  p_photo_path text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_place_label text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  crew_id uuid;
  work_day date := (timezone('Asia/Kolkata', now()))::date;
  captured timestamptz := pg_catalog.clock_timestamp();
  saved public.delivery_attendance_marks;
  clean_path text := nullif(btrim(coalesce(p_photo_path, '')), '');
  clean_place text := nullif(btrim(coalesce(p_place_label, '')), '');
begin
  crew_id := app_private.delivery_crew_employee_id();
  if crew_id is null then
    raise exception 'only a driver or helper can record delivery attendance' using errcode = '42501';
  end if;

  if p_kind is null or p_kind not in ('in', 'out') then
    raise exception 'choose in or out' using errcode = '23514';
  end if;
  if clean_path is null or clean_path not like crew_id::text || '/%' then
    raise exception 'selfie photo is required' using errcode = '23514';
  end if;
  if p_latitude is null or p_longitude is null
    or p_latitude < -90 or p_latitude > 90
    or p_longitude < -180 or p_longitude > 180 then
    raise exception 'location is required' using errcode = '23514';
  end if;

  -- Out can be sent while In is still waiting. Accounts verifies In first.
  if p_kind = 'out' and not exists (
    select 1
    from public.delivery_attendance_marks
    where employee_id = crew_id
      and work_date = work_day
      and kind = 'in'
      and status in ('pending', 'verified')
  ) then
    raise exception 'record delivery attendance in before out' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.delivery_attendance_marks
    where employee_id = crew_id
      and work_date = work_day
      and kind = p_kind
      and status in ('pending', 'verified')
  ) then
    raise exception 'delivery attendance % is already sent for today', p_kind
      using errcode = '23514';
  end if;

  insert into public.delivery_attendance_marks (
    employee_id,
    work_date,
    kind,
    status,
    captured_at,
    latitude,
    longitude,
    accuracy_m,
    place_label,
    photo_path
  )
  values (
    crew_id,
    work_day,
    p_kind,
    'pending',
    captured,
    p_latitude,
    p_longitude,
    p_accuracy_m,
    clean_place,
    clean_path
  )
  returning * into saved;

  return app_private.delivery_attendance_mark_json(saved);
end;
$$;

create or replace function public.count_pending_delivery_attendance()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('attendance.verify') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return (
    select count(*)::integer
    from public.delivery_attendance_marks
    where status = 'pending'
  );
end;
$$;

create or replace function public.list_delivery_attendance_reviews(p_work_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('attendance.verify') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_work_date is null then
    raise exception 'choose a date' using errcode = '23514';
  end if;

  return coalesce(
    (
      select jsonb_agg(row_json order by pending_rank, captured_at)
      from (
        select
          app_private.delivery_attendance_mark_json(marks)
            || jsonb_build_object(
              'employee_id', employees.id,
              'employee_code', employees.employee_code,
              'full_name', employees.full_name,
              'designation', employees.designation,
              'work_date', marks.work_date,
              'verified_at', marks.verified_at
            ) as row_json,
          case when marks.status = 'pending' then 0 else 1 end as pending_rank,
          marks.captured_at
        from public.delivery_attendance_marks marks
        join public.employees on employees.id = marks.employee_id
        where marks.work_date = p_work_date
      ) listed
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.verify_delivery_attendance(p_mark_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mark public.delivery_attendance_marks;
  punch_row public.attendance_punches;
begin
  if auth.uid() is null or not app_private.has_permission('attendance.verify') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into mark
  from public.delivery_attendance_marks
  where id = p_mark_id
  for update;

  if mark.id is null then
    raise exception 'delivery attendance was not found' using errcode = '23514';
  end if;
  if mark.status <> 'pending' then
    raise exception 'this delivery attendance is already decided' using errcode = '23514';
  end if;
  if mark.kind = 'out' and not exists (
    select 1
    from public.delivery_attendance_marks
    where employee_id = mark.employee_id
      and work_date = mark.work_date
      and kind = 'in'
      and status = 'verified'
  ) then
    raise exception 'verify delivery attendance in before out' using errcode = '23514';
  end if;

  insert into public.attendance_punches (
    device_serial,
    device_user_id,
    employee_id,
    punched_at,
    punch_state,
    verify_mode,
    raw
  )
  values (
    'DELIVERY-ATTENDANCE',
    mark.employee_id::text,
    mark.employee_id,
    mark.captured_at,
    mark.kind,
    'selfie',
    jsonb_build_object(
      'latitude', mark.latitude,
      'longitude', mark.longitude,
      'photo_path', mark.photo_path,
      'verified_by', auth.uid()
    )
  )
  returning * into punch_row;

  update public.delivery_attendance_marks
  set
    status = 'verified',
    punch_id = punch_row.id,
    verified_by = auth.uid(),
    verified_at = pg_catalog.clock_timestamp(),
    review_note = null
  where id = mark.id
  returning * into mark;

  return app_private.delivery_attendance_mark_json(mark);
end;
$$;

create or replace function public.reject_delivery_attendance(
  p_mark_id uuid,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mark public.delivery_attendance_marks;
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if auth.uid() is null or not app_private.has_permission('attendance.verify') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if clean_note is not null and char_length(clean_note) > 200 then
    raise exception 'keep the rejection note within 200 characters' using errcode = '23514';
  end if;

  select * into mark
  from public.delivery_attendance_marks
  where id = p_mark_id
  for update;

  if mark.id is null then
    raise exception 'delivery attendance was not found' using errcode = '23514';
  end if;
  if mark.status <> 'pending' then
    raise exception 'this delivery attendance is already decided' using errcode = '23514';
  end if;

  update public.delivery_attendance_marks
  set
    status = 'rejected',
    verified_by = auth.uid(),
    verified_at = pg_catalog.clock_timestamp(),
    review_note = clean_note
  where id = mark.id
  returning * into mark;

  -- An Out cannot wait after its In was sent back.
  if mark.kind = 'in' then
    update public.delivery_attendance_marks
    set
      status = 'rejected',
      verified_by = auth.uid(),
      verified_at = pg_catalog.clock_timestamp(),
      review_note = coalesce(review_note, 'In selfie was rejected')
    where employee_id = mark.employee_id
      and work_date = mark.work_date
      and kind = 'out'
      and status = 'pending';
  end if;

  return app_private.delivery_attendance_mark_json(mark);
end;
$$;

revoke all on function public.count_pending_delivery_attendance() from public, anon, service_role;
revoke all on function public.list_delivery_attendance_reviews(date) from public, anon, service_role;
revoke all on function public.verify_delivery_attendance(uuid) from public, anon, service_role;
revoke all on function public.reject_delivery_attendance(uuid, text) from public, anon, service_role;

grant execute on function public.count_pending_delivery_attendance() to authenticated;
grant execute on function public.list_delivery_attendance_reviews(date) to authenticated;
grant execute on function public.verify_delivery_attendance(uuid) to authenticated;
grant execute on function public.reject_delivery_attendance(uuid, text) to authenticated;

notify pgrst, 'reload schema';

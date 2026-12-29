-- Driver and Helper delivery attendance: a geo-tagged selfie recorded from ALM Dash.
-- Each mark also writes a punch on the DELIVERY-ATTENDANCE serial so the existing
-- day calendar, KPIs, and LOP rules can read it with the other punches.

-- Inactive so attendance-sync does not poll eTimeTrack with this serial.
insert into public.attendance_devices (serial_number, device_name, location, is_active)
values ('DELIVERY-ATTENDANCE', 'Delivery attendance', 'Delivery', false)
on conflict (serial_number) do update
set
  device_name = excluded.device_name,
  location = excluded.location,
  is_active = false;

create table if not exists public.delivery_attendance_marks (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  work_date date not null,
  kind text not null,
  captured_at timestamptz not null default pg_catalog.clock_timestamp(),
  latitude double precision not null,
  longitude double precision not null,
  accuracy_m double precision,
  place_label text,
  photo_path text not null,
  punch_id uuid references public.attendance_punches (id) on delete set null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint delivery_attendance_kind_check check (kind in ('in', 'out')),
  constraint delivery_attendance_lat_check check (latitude between -90 and 90),
  constraint delivery_attendance_lng_check check (longitude between -180 and 180),
  constraint delivery_attendance_photo_check check (char_length(btrim(photo_path)) between 3 and 240),
  constraint delivery_attendance_one_kind_per_day unique (employee_id, work_date, kind)
);

create index if not exists delivery_attendance_marks_day_idx
  on public.delivery_attendance_marks (employee_id, work_date, captured_at);

alter table public.delivery_attendance_marks enable row level security;
revoke all on table public.delivery_attendance_marks from public, anon, authenticated;

comment on table public.delivery_attendance_marks is
  'Driver and Helper selfie attendance with geo tag. Direct table access is closed; RPCs own reads and writes.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'delivery-attendance',
  'delivery-attendance',
  false,
  5242880,
  array['image/jpeg']::text[]
)
on conflict (id) do update
set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function app_private.delivery_crew_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select employees.id
  from public.employees
  where employees.auth_user_id = auth.uid()
    and employees.status = 'active'
    and lower(btrim(employees.designation)) in ('driver', 'helper')
  limit 1;
$$;

drop policy if exists delivery_attendance_select on storage.objects;
drop policy if exists delivery_attendance_insert on storage.objects;
drop policy if exists delivery_attendance_delete on storage.objects;

create policy delivery_attendance_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'delivery-attendance'
    and (
      app_private.has_permission('attendance.read')
      or (storage.foldername(name))[1] = app_private.delivery_crew_employee_id()::text
    )
  );

create policy delivery_attendance_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'delivery-attendance'
    and (storage.foldername(name))[1] = app_private.delivery_crew_employee_id()::text
  );

-- A failed save removes the uploaded selfie so the day is not left with an orphan file.
create policy delivery_attendance_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'delivery-attendance'
    and (storage.foldername(name))[1] = app_private.delivery_crew_employee_id()::text
  );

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
        select jsonb_agg(
          jsonb_build_object(
            'id', marks.id,
            'kind', marks.kind,
            'captured_at', marks.captured_at,
            'latitude', marks.latitude,
            'longitude', marks.longitude,
            'accuracy_m', marks.accuracy_m,
            'place_label', marks.place_label,
            'photo_path', marks.photo_path
          )
          order by marks.captured_at
        )
        from public.delivery_attendance_marks marks
        where marks.employee_id = crew_id
          and marks.work_date = work_day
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
    and (crew_id is null or crew_id <> p_employee_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', marks.id,
          'kind', marks.kind,
          'captured_at', marks.captured_at,
          'latitude', marks.latitude,
          'longitude', marks.longitude,
          'accuracy_m', marks.accuracy_m,
          'place_label', marks.place_label,
          'photo_path', marks.photo_path
        )
        order by marks.captured_at
      )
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
  punch_row public.attendance_punches;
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

  if p_kind = 'out' and not exists (
    select 1
    from public.delivery_attendance_marks
    where employee_id = crew_id
      and work_date = work_day
      and kind = 'in'
  ) then
    raise exception 'record delivery attendance in before out' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.delivery_attendance_marks
    where employee_id = crew_id
      and work_date = work_day
      and kind = p_kind
  ) then
    raise exception 'delivery attendance % is already recorded for today', p_kind
      using errcode = '23514';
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
    crew_id::text,
    crew_id,
    captured,
    p_kind,
    'selfie',
    jsonb_build_object(
      'latitude', p_latitude,
      'longitude', p_longitude,
      'photo_path', clean_path
    )
  )
  returning * into punch_row;

  insert into public.delivery_attendance_marks (
    employee_id,
    work_date,
    kind,
    captured_at,
    latitude,
    longitude,
    accuracy_m,
    place_label,
    photo_path,
    punch_id
  )
  values (
    crew_id,
    work_day,
    p_kind,
    captured,
    p_latitude,
    p_longitude,
    p_accuracy_m,
    clean_place,
    clean_path,
    punch_row.id
  )
  returning * into saved;

  return jsonb_build_object(
    'id', saved.id,
    'kind', saved.kind,
    'captured_at', saved.captured_at,
    'latitude', saved.latitude,
    'longitude', saved.longitude,
    'accuracy_m', saved.accuracy_m,
    'place_label', saved.place_label,
    'photo_path', saved.photo_path
  );
end;
$$;

revoke all on function app_private.delivery_crew_employee_id() from public, anon;
-- Storage policies run as the signed-in user and must be able to call this helper.
grant execute on function app_private.delivery_crew_employee_id() to authenticated;

revoke all on function public.delivery_attendance_context() from public, anon, service_role;
revoke all on function public.list_delivery_attendance(uuid, date) from public, anon, service_role;
revoke all on function public.record_delivery_attendance(text, text, double precision, double precision, double precision, text) from public, anon, service_role;

grant execute on function public.delivery_attendance_context() to authenticated;
grant execute on function public.list_delivery_attendance(uuid, date) to authenticated;
grant execute on function public.record_delivery_attendance(text, text, double precision, double precision, double precision, text) to authenticated;

notify pgrst, 'reload schema';

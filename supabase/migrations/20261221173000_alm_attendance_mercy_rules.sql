-- Configurable ALM punch mercy and LOP windows. Defaults: 15-minute mercy,
-- 2 shared monthly mercies, then a further 15 minutes of half LOP.

create table if not exists public.alm_attendance_rules (
  id smallint primary key default 1,
  mercy_minutes integer not null default 15,
  monthly_mercy_count integer not null default 2,
  half_lop_extra_minutes integer not null default 15,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  constraint alm_attendance_rules_singleton check (id = 1),
  constraint alm_attendance_rules_mercy_minutes_check check (
    mercy_minutes between 0 and 180
  ),
  constraint alm_attendance_rules_monthly_mercy_count_check check (
    monthly_mercy_count between 0 and 31
  ),
  constraint alm_attendance_rules_half_lop_extra_check check (
    half_lop_extra_minutes between 0 and 180
  )
);

comment on table public.alm_attendance_rules is
  'Company punch mercy: minutes of grace, monthly mercy count shared by in/out, and extra minutes that become half LOP before full LOP.';

insert into public.alm_attendance_rules (id)
values (1)
on conflict (id) do nothing;

alter table public.alm_attendance_rules enable row level security;

revoke all on public.alm_attendance_rules from public, anon, authenticated;
grant select on public.alm_attendance_rules to authenticated;

create policy alm_attendance_rules_read
  on public.alm_attendance_rules
  for select
  to authenticated
  using (
    app_private.has_permission('attendance.read')
    or app_private.has_permission('leave.read')
    or app_private.has_permission('leave.apply')
  );

create or replace function public.alm_get_attendance_rules()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  rules public.alm_attendance_rules;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  if not (
    app_private.has_permission('attendance.read')
    or app_private.has_permission('leave.read')
    or app_private.has_permission('leave.apply')
  ) then
    raise exception 'Not allowed to read attendance rules' using errcode = '42501';
  end if;

  select * into rules from public.alm_attendance_rules where id = 1;
  if rules.id is null then
    insert into public.alm_attendance_rules (id) values (1)
    returning * into rules;
  end if;

  return jsonb_build_object(
    'mercy_minutes', rules.mercy_minutes,
    'monthly_mercy_count', rules.monthly_mercy_count,
    'half_lop_extra_minutes', rules.half_lop_extra_minutes
  );
end;
$$;

create or replace function public.alm_update_attendance_rules(
  p_mercy_minutes integer,
  p_monthly_mercy_count integer,
  p_half_lop_extra_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  if not app_private.has_permission('attendance.manage') then
    raise exception 'Not allowed to update attendance rules' using errcode = '42501';
  end if;

  if p_mercy_minutes is null or p_mercy_minutes < 0 or p_mercy_minutes > 180 then
    raise exception 'Mercy minutes must be between 0 and 180.' using errcode = '23514';
  end if;
  if p_monthly_mercy_count is null or p_monthly_mercy_count < 0 or p_monthly_mercy_count > 31 then
    raise exception 'Monthly mercy count must be between 0 and 31.' using errcode = '23514';
  end if;
  if p_half_lop_extra_minutes is null or p_half_lop_extra_minutes < 0 or p_half_lop_extra_minutes > 180 then
    raise exception 'Half LOP extra minutes must be between 0 and 180.' using errcode = '23514';
  end if;

  insert into public.alm_attendance_rules (
    id,
    mercy_minutes,
    monthly_mercy_count,
    half_lop_extra_minutes,
    updated_at,
    updated_by
  )
  values (
    1,
    p_mercy_minutes,
    p_monthly_mercy_count,
    p_half_lop_extra_minutes,
    timezone('utc', now()),
    auth.uid()
  )
  on conflict (id) do update
    set mercy_minutes = excluded.mercy_minutes,
        monthly_mercy_count = excluded.monthly_mercy_count,
        half_lop_extra_minutes = excluded.half_lop_extra_minutes,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;

  return public.alm_get_attendance_rules();
end;
$$;

revoke all on function public.alm_get_attendance_rules() from public, anon;
grant execute on function public.alm_get_attendance_rules() to authenticated;

revoke all on function public.alm_update_attendance_rules(integer, integer, integer) from public, anon;
grant execute on function public.alm_update_attendance_rules(integer, integer, integer) to authenticated;

-- Mark employees who do not use a phone / staff app. Default false.
-- Profile checkbox writes through set_employee_non_phone_user so ticking
-- does not require the full Edit profile form.

alter table public.employees
  add column if not exists is_non_phone_user boolean not null default false;

comment on column public.employees.is_non_phone_user is
  'True when this employee is a non-phone user (no personal phone / staff app).';

-- Match other HR columns so PostgREST can select the new field.
grant select (is_non_phone_user) on public.employees to authenticated;
grant insert (is_non_phone_user) on public.employees to authenticated;
grant update (is_non_phone_user) on public.employees to authenticated;

create or replace function public.set_employee_non_phone_user(
  p_employee_id uuid,
  p_is_non_phone_user boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.has_permission('employees.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_employee_id is null then
    raise exception 'employee is required' using errcode = '23514';
  end if;

  update public.employees
  set
    is_non_phone_user = coalesce(p_is_non_phone_user, false),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = p_employee_id;

  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    p_employee_id,
    'employee.non_phone_user',
    jsonb_build_object('is_non_phone_user', coalesce(p_is_non_phone_user, false))
  );
end;
$$;

revoke all on function public.set_employee_non_phone_user(uuid, boolean) from public, anon;
grant execute on function public.set_employee_non_phone_user(uuid, boolean) to authenticated;

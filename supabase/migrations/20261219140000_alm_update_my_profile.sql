-- Signed-in employees can update their own contact and personal fields.
-- HR-controlled columns (designation, department, shift, exit, notes) stay locked.

create or replace function public.alm_update_my_profile(
  p_full_name text,
  p_phone text default null,
  p_email text default null,
  p_date_of_birth date default null,
  p_gender text default null,
  p_emergency_contact_name text default null,
  p_emergency_contact_phone text default null,
  p_address text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  my_id uuid;
  name_clean text := nullif(btrim(coalesce(p_full_name, '')), '');
  phone_clean text := nullif(btrim(coalesce(p_phone, '')), '');
  email_clean text := nullif(btrim(coalesce(p_email, '')), '');
  gender_clean text := nullif(lower(btrim(coalesce(p_gender, ''))), '');
  emergency_name_clean text := nullif(btrim(coalesce(p_emergency_contact_name, '')), '');
  emergency_phone_clean text := nullif(btrim(coalesce(p_emergency_contact_phone, '')), '');
  address_clean text := nullif(btrim(coalesce(p_address, '')), '');
  today_ist date := (timezone('Asia/Kolkata', now()))::date;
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

  if name_clean is null then
    raise exception 'Name is required.' using errcode = '23514';
  end if;

  if email_clean is not null and email_clean !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address.' using errcode = '23514';
  end if;

  if gender_clean is not null
     and gender_clean not in ('female', 'male', 'other', 'undisclosed') then
    raise exception 'Gender is invalid.' using errcode = '23514';
  end if;

  if p_date_of_birth is not null and p_date_of_birth > today_ist then
    raise exception 'Date of birth cannot be in the future.' using errcode = '23514';
  end if;

  update public.employees
  set
    full_name = name_clean,
    phone = phone_clean,
    email = email_clean,
    date_of_birth = p_date_of_birth,
    gender = gender_clean,
    emergency_contact_name = emergency_name_clean,
    emergency_contact_phone = emergency_phone_clean,
    address = address_clean,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id = my_id;

  if not found then
    raise exception 'HR profile is not linked.' using errcode = '42501';
  end if;

  perform app_private.write_employee_event(
    my_id,
    'employee.self_update',
    jsonb_build_object('full_name', name_clean)
  );
end;
$$;

comment on function public.alm_update_my_profile(text, text, text, date, text, text, text, text) is
  'Own ALM profile update: name, phone, email, date of birth, gender, emergency contact, and address.';

revoke all on function public.alm_update_my_profile(text, text, text, date, text, text, text, text)
  from public, anon;
grant execute on function public.alm_update_my_profile(text, text, text, date, text, text, text, text)
  to authenticated;

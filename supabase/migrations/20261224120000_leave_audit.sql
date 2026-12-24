-- Leave audit: read-only history of applications sent for review and who decided them.
-- Admin sees every row. Rani Maijo sees field-designation leave plus her own.
-- Other signed-in staff see only their own applications.

create or replace function public.leave_list_audit(
  p_from date default null,
  p_to date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  my_id uuid;
  field_approver boolean := false;
  admin_actor boolean := false;
  see_all boolean := false;
  ist_today date := (timezone('Asia/Kolkata', now()))::date;
  range_from date;
  range_to date;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;

  -- Default window is the current IST month so the audit page always has a range.
  range_from := coalesce(
    p_from,
    date_trunc('month', ist_today::timestamp)::date
  );
  range_to := coalesce(
    p_to,
    (date_trunc('month', ist_today::timestamp) + interval '1 month - 1 day')::date
  );
  if range_to < range_from then
    raise exception 'To date must be on or after From date' using errcode = '22023';
  end if;

  admin_actor := app_private.leave_actor_is_admin();
  select public.leave_get_my_employee_id() into my_id;
  field_approver := my_id is not null
    and my_id = (app_private.leave_field_approver()).id;
  -- Admin / holiday managers can read the company-wide leave trail.
  see_all := admin_actor
    or app_private.has_permission('leave.approve')
    or app_private.has_permission('leave.manage');

  if not see_all and not field_approver and my_id is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(row_json order by row_json ->> 'created_at' desc)
    from (
      select jsonb_build_object(
        'id', a.id,
        'employee_id', a.employee_id,
        'employee_name', e.full_name,
        'employee_code', e.employee_code,
        'designation', e.designation,
        'department', e.department,
        'from_date', a.from_date,
        'to_date', a.to_date,
        'days', a.days,
        'reason', a.reason,
        'status', a.status,
        'created_at', a.created_at,
        -- Routing stays the same chain as leave_decide: Rani for field, Admin otherwise.
        'approver_name', app_private.leave_approver_payload(e.id) ->> 'name',
        'approver_route', app_private.leave_approver_payload(e.id) ->> 'route',
        'reviewed_by', a.reviewed_by,
        'reviewed_by_name', coalesce(
          nullif(btrim(reviewer_emp.full_name), ''),
          nullif(btrim(reviewer_profile.full_name), '')
        ),
        'reviewed_at', a.reviewed_at,
        'review_note', a.review_note
      ) as row_json
      from public.leave_applications a
      join public.employees e on e.id = a.employee_id
      left join public.employees reviewer_emp
        on reviewer_emp.auth_user_id = a.reviewed_by
      left join public.profiles reviewer_profile
        on reviewer_profile.id = a.reviewed_by
      where a.from_date <= range_to
        and a.to_date >= range_from
        and (
          see_all
          or (field_approver and app_private.leave_is_field_designation(e.designation))
          or a.employee_id is not distinct from my_id
        )
    ) queued
  ), '[]'::jsonb);
end;
$$;

comment on function public.leave_list_audit(date, date) is
  'Read-only leave trail for ALM Overview. Admin sees all; field approver sees field leave; others see own rows.';

revoke all on function public.leave_list_audit(date, date) from public, anon;
grant execute on function public.leave_list_audit(date, date) to authenticated;

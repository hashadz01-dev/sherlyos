-- Read-only commission and batta rows for the owner Overview.
-- The entries table is closed to direct client reads.
-- This function does not insert, update, or call commission_batta_month.

create or replace function public.list_owner_commission_entries(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to open Commission & Batta.' using errcode = '42501';
  end if;
  if not (
    app_private.has_permission('commission_batta.read')
    or app_private.has_permission('commission_batta.manage')
    or app_private.has_permission('reports.read')
  ) then
    raise exception 'You cannot view Commission & Batta.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or (p_to - p_from) > 92 then
    raise exception 'period must be 1 to 93 inclusive days' using errcode = '22023';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'entry_type', commission_batta_entries.entry_type,
          'payable_amount', commission_batta_entries.payable_amount,
          'occurred_on', commission_batta_entries.occurred_on,
          'created_at', commission_batta_entries.created_at,
          'year_month', commission_batta_entries.year_month
        )
        order by commission_batta_entries.occurred_on, commission_batta_entries.id
      )
      from public.commission_batta_entries
      where commission_batta_entries.occurred_on >= p_from
        and commission_batta_entries.occurred_on <= p_to
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_owner_commission_entries(date, date)
  from public, anon, service_role;
grant execute on function public.list_owner_commission_entries(date, date)
  to authenticated;

comment on function public.list_owner_commission_entries(date, date) is
  'Read-only commission, overtime, and batta rows for a date range. Does not recalculate the month.';

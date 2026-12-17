-- Employee-wise Commission & Batta view needs the employee id on each line
-- and the photo used by the staff picker.

create or replace function public.commission_batta_month(p_year_month text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.commission_batta_require(false);
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'year_month', p_year_month,
    'can_manage', app_private.has_permission('commission_batta.manage'),
    'totals', jsonb_build_object(
      'sales', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'sales'), 0),
      'collection', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'collection'), 0),
      'delivery', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'delivery'), 0),
      'overtime', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'overtime'), 0),
      'batta', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'batta'), 0),
      'negative_sales', coalesce((select sum(amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'sales' and amount < 0), 0)
    ),
    'employees', coalesce((
      select jsonb_agg(row_json order by row_json ->> 'employee_name')
      from (
        select jsonb_build_object(
          'employee_id', employee_id,
          'employee_name', employee_name,
          'sales', coalesce(sum(payable_amount) filter (where entry_type = 'sales'), 0),
          'collection', coalesce(sum(payable_amount) filter (where entry_type = 'collection'), 0),
          'delivery', coalesce(sum(payable_amount) filter (where entry_type = 'delivery'), 0),
          'overtime', coalesce(sum(payable_amount) filter (where entry_type = 'overtime'), 0),
          'batta', coalesce(sum(payable_amount) filter (where entry_type = 'batta'), 0),
          'payable', coalesce(sum(payable_amount), 0)
        ) as row_json
        from public.commission_batta_entries
        where year_month = p_year_month
        group by employee_id, employee_name
      ) grouped
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'employee_id', employee_id,
        'employee_name', employee_name,
        'entry_type', entry_type,
        'amount', amount,
        'payable_amount', payable_amount,
        'detail', detail
      ) order by employee_name, entry_type)
      from public.commission_batta_entries
      where year_month = p_year_month
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.commission_batta_list_employees()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.commission_batta_require(false);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', employees.id,
      'full_name', employees.full_name,
      'employee_code', employees.employee_code,
      'designation', employees.designation,
      'photo_path', employees.photo_path
    ) order by employees.full_name)
    from public.employees
    where employees.status = 'active'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.commission_batta_month(text) from public, anon;
revoke all on function public.commission_batta_list_employees() from public, anon;
grant execute on function public.commission_batta_month(text) to authenticated;
grant execute on function public.commission_batta_list_employees() to authenticated;

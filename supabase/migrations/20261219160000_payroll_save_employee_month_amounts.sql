-- Persist manual month amounts from the employee salary-statement screen
-- onto the open company payroll run for that month.

create or replace function app_private.payroll_ensure_company_month_run(p_year_month text)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  ym text := btrim(p_year_month);
  start_d date;
  end_d date;
  period public.payroll_periods;
  run public.payroll_runs;
  emp record;
  pay public.payroll_employee_pay;
  stat public.employee_statutory;
  bank_last4 text;
begin
  if ym !~ '^\d{4}-\d{2}$' then
    raise exception 'year_month must be YYYY-MM' using errcode = '22023';
  end if;

  start_d := (ym || '-01')::date;
  end_d := (start_d + interval '1 month - 1 day')::date;

  insert into public.payroll_periods (year_month, period_start, period_end, created_by)
  values (ym, start_d, end_d, auth.uid())
  on conflict (year_month) do nothing;

  select * into period from public.payroll_periods where year_month = ym;
  if period.status <> 'open' then
    raise exception 'period is locked' using errcode = 'P0001';
  end if;

  select * into run
  from public.payroll_runs
  where period_id = period.id
    and branch_id is null
  order by created_at desc
  limit 1;

  if run.id is null then
    begin
      insert into public.payroll_runs (period_id, branch_id, status, created_by, updated_by)
      values (period.id, null, 'open', auth.uid(), auth.uid())
      returning * into run;
    exception
      when unique_violation then
        select * into run
        from public.payroll_runs
        where period_id = period.id
          and branch_id is null
        order by created_at desc
        limit 1;
    end;

    -- Snapshot every active employee so later month saves have a line to write.
    for emp in
      select e.*, b.name as branch_name
      from public.employees e
      left join public.branches b on b.id = e.branch_id
      where e.status = 'active'
      order by e.full_name
    loop
      select * into pay
      from public.payroll_employee_pay p
      where p.employee_id = emp.id
        and p.effective_from <= period.period_end
        and (p.effective_to is null or p.effective_to >= period.period_end)
      order by p.effective_from desc
      limit 1;

      select * into stat from public.employee_statutory s where s.employee_id = emp.id;
      bank_last4 := case
        when stat.bank_account_number is null or length(btrim(stat.bank_account_number)) < 4 then null
        else right(btrim(stat.bank_account_number), 4)
      end;

      insert into public.payroll_run_lines (
        run_id, employee_id, employee_code, full_name, designation,
        branch_id, branch_name, bank_last4,
        pf_applicable, esi_applicable, pt_applicable,
        basic, da, hra, travel, food
      )
      values (
        run.id, emp.id, emp.employee_code, emp.full_name, emp.designation,
        emp.branch_id, emp.branch_name, bank_last4,
        coalesce(stat.pf_applicable, false),
        coalesce(stat.esi_applicable, false),
        coalesce(stat.pt_applicable, false),
        coalesce(pay.basic, coalesce(stat.basic_salary_ref, 0)),
        coalesce(pay.da, 0),
        coalesce(pay.hra, 0),
        coalesce(pay.travel, 0),
        coalesce(pay.food, 0)
      )
      on conflict (run_id, employee_id) do nothing;
    end loop;

    update public.payroll_runs
    set employee_count = (
      select count(*)::integer from public.payroll_run_lines where run_id = run.id
    )
    where id = run.id
    returning * into run;
  end if;

  return run;
end;
$$;

create or replace function public.payroll_get_employee_month_amounts(
  p_employee_id uuid,
  p_year_month text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  line public.payroll_run_lines;
begin
  perform app_private.payroll_require('payroll.access');

  select payroll_runs.* into run
  from public.payroll_runs
  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
  where payroll_periods.year_month = btrim(p_year_month)
    and payroll_runs.branch_id is null
  order by payroll_runs.created_at desc
  limit 1;

  if run.id is null then
    return null;
  end if;

  select * into line
  from public.payroll_run_lines
  where run_id = run.id
    and employee_id = p_employee_id;

  if line.id is null then
    return jsonb_build_object(
      'run_id', run.id,
      'run_status', run.status,
      'year_month', btrim(p_year_month)
    );
  end if;

  return jsonb_build_object(
    'run_id', run.id,
    'run_status', run.status,
    'year_month', btrim(p_year_month),
    'line_id', line.id,
    'sales_commission', line.sales_commission,
    'collection_commission', line.collection_commission,
    'delivery_commission', line.delivery_commission,
    'cleaning', line.cleaning,
    'overtime', line.overtime,
    'batta', line.batta,
    'milk_unloading', line.milk_unloading,
    'lop', line.lop,
    'travel', line.travel,
    'food', line.food
  );
end;
$$;

create or replace function public.payroll_save_employee_month_amounts(
  p_employee_id uuid,
  p_year_month text,
  p_sales_commission numeric,
  p_lop numeric,
  p_cleaning numeric,
  p_overtime numeric,
  p_batta numeric,
  p_milk_unloading numeric,
  p_travel numeric default null,
  p_food numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  line public.payroll_run_lines;
  pay public.payroll_employee_pay;
begin
  perform app_private.payroll_require('payroll.employees.manage');

  if not exists (
    select 1 from public.employees e
    where e.id = p_employee_id and e.status = 'active'
  ) then
    raise exception 'employee not found or inactive' using errcode = 'P0001';
  end if;

  if coalesce(p_sales_commission, 0) < 0
     or coalesce(p_lop, 0) < 0
     or coalesce(p_cleaning, 0) < 0
     or coalesce(p_overtime, 0) < 0
     or coalesce(p_batta, 0) < 0
     or coalesce(p_milk_unloading, 0) < 0
     or coalesce(p_travel, 0) < 0
     or coalesce(p_food, 0) < 0 then
    raise exception 'month amounts must be zero or positive' using errcode = '22023';
  end if;

  run := app_private.payroll_ensure_company_month_run(p_year_month);
  if run.status <> 'open' then
    raise exception 'manual amounts can only change while the run is open' using errcode = 'P0001';
  end if;

  select * into line
  from public.payroll_run_lines
  where run_id = run.id
    and employee_id = p_employee_id
  for update;

  if line.id is null then
    -- Employee joined after the run opened; add a snapshot line before writing amounts.
    insert into public.payroll_run_lines (
      run_id, employee_id, employee_code, full_name, designation,
      pf_applicable, esi_applicable, pt_applicable,
      basic, da, hra, travel, food
    )
    select
      run.id, e.id, e.employee_code, e.full_name, e.designation,
      coalesce(s.pf_applicable, false),
      coalesce(s.esi_applicable, false),
      coalesce(s.pt_applicable, false),
      coalesce(p.basic, coalesce(s.basic_salary_ref, 0)),
      coalesce(p.da, 0),
      coalesce(p.hra, 0),
      coalesce(p.travel, 0),
      coalesce(p.food, 0)
    from public.employees e
    left join public.employee_statutory s on s.employee_id = e.id
    left join public.payroll_employee_pay p
      on p.employee_id = e.id and p.effective_to is null
    where e.id = p_employee_id
    returning * into line;
  end if;

  select * into pay
  from public.payroll_employee_pay p
  where p.employee_id = p_employee_id
    and p.effective_to is null
  order by p.effective_from desc
  limit 1;

  update public.payroll_run_lines
  set
    -- Keep the run snapshot aligned with the package shown on the pay page.
    basic = coalesce(pay.basic, basic),
    da = coalesce(pay.da, da),
    hra = coalesce(pay.hra, hra),
    travel = coalesce(p_travel, travel),
    food = coalesce(p_food, food),
    -- Combined Sales Commission is stored on the sales head so compute does not double-count.
    sales_commission = round(coalesce(p_sales_commission, 0), 2),
    collection_commission = 0,
    delivery_commission = 0,
    lop = round(coalesce(p_lop, 0), 2),
    cleaning = round(coalesce(p_cleaning, 0), 2),
    overtime = round(coalesce(p_overtime, 0), 2),
    batta = round(coalesce(p_batta, 0), 2),
    milk_unloading = round(coalesce(p_milk_unloading, 0), 2)
  where id = line.id
  returning * into line;

  perform app_private.payroll_append_event(
    run.id,
    'save_employee_month_amounts',
    jsonb_build_object(
      'employee_id', p_employee_id,
      'sales_commission', line.sales_commission,
      'lop', line.lop
    )
  );

  return public.payroll_get_employee_month_amounts(p_employee_id, p_year_month);
end;
$$;

revoke all on function public.payroll_get_employee_month_amounts(uuid, text) from public, anon;
grant execute on function public.payroll_get_employee_month_amounts(uuid, text) to authenticated;

revoke all on function public.payroll_save_employee_month_amounts(
  uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric
) from public, anon;
grant execute on function public.payroll_save_employee_month_amounts(
  uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric
) to authenticated;

comment on function public.payroll_save_employee_month_amounts(
  uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric
) is
  'Save manual salary-statement month amounts for one employee onto the open company payroll run.';

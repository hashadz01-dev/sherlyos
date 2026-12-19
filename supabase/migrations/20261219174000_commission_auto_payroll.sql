-- Commission & Batta amounts write themselves onto payroll columns.
-- Opening Commission, payroll overview, employee pay, or calculate refreshes
-- sales, collection, delivery, and overtime on the company month run.

create or replace function app_private.commission_batta_write_payroll(p_year_month text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  ym text := btrim(p_year_month);
  period public.payroll_periods;
  run public.payroll_runs;
  updated_count integer := 0;
begin
  if ym !~ '^\d{4}-\d{2}$' then
    raise exception 'year_month must be YYYY-MM' using errcode = '22023';
  end if;

  perform app_private.commission_batta_sync_month(ym);

  select * into period from public.payroll_periods where year_month = ym;

  select payroll_runs.* into run
  from public.payroll_runs
  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
  where payroll_periods.year_month = ym
    and payroll_runs.branch_id is null
  order by payroll_runs.created_at desc
  limit 1;

  -- First open of the month creates the company run while the period is still open.
  if run.id is null and (period.id is null or period.status = 'open') then
    run := app_private.payroll_ensure_company_month_run(ym);
  end if;

  if run.id is null then
    return 0;
  end if;

  -- After Admin receives the month, commission changes stay off the locked chain.
  if run.status not in ('open', 'locked', 'computed') then
    return 0;
  end if;

  update public.payroll_run_lines line
  set
    sales_commission = coalesce(totals.sales, 0),
    collection_commission = coalesce(totals.collection, 0),
    delivery_commission = coalesce(totals.delivery, 0),
    overtime = coalesce(totals.overtime, 0)
  from (
    select
      employee_id,
      sum(payable_amount) filter (where entry_type = 'sales') as sales,
      sum(payable_amount) filter (where entry_type = 'collection') as collection,
      sum(payable_amount) filter (where entry_type = 'delivery') as delivery,
      sum(payable_amount) filter (where entry_type = 'overtime') as overtime
    from public.commission_batta_entries
    where year_month = ym
      and employee_id is not null
      and entry_type <> 'batta'
    group by employee_id
  ) totals
  where line.run_id = run.id
    and line.employee_id = totals.employee_id;

  get diagnostics updated_count = row_count;

  update public.payroll_run_lines line
  set
    sales_commission = 0,
    collection_commission = 0,
    delivery_commission = 0,
    overtime = 0
  where line.run_id = run.id
    and not exists (
      select 1
      from public.commission_batta_entries entries
      where entries.year_month = ym
        and entries.employee_id = line.employee_id
        and entries.entry_type <> 'batta'
    );

  -- Calculated months keep stored nets in step with the refreshed commission columns.
  select * into run from public.payroll_runs where id = run.id;
  if run.status = 'computed' then
    perform set_config('sherlys.payroll_internal_compute', 'on', true);
    perform public.payroll_compute_run(run.id);
  end if;

  return updated_count;
end;
$$;

create or replace function public.payroll_compute_run(p_run_id uuid)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  period public.payroll_periods;
  policy public.payroll_statutory_policies;
  line public.payroll_run_lines;
  emp_type text;
  temporary boolean;
  statutory_staff boolean;
  earnings numeric;
  gross numeric;
  pf_base numeric;
  esi_base numeric;
  pf_amt numeric;
  esi_amt numeric;
  esi_er numeric;
  pf_er numeric;
  pt_amt numeric;
  welfare_amt numeric;
  advance_amt numeric;
  outstanding numeric;
  deductions numeric;
  net numeric;
  flags jsonb;
  hash_src text := '';
  query_reason text;
begin
  -- Commission sync refreshes a calculated month without a separate Compute click.
  if current_setting('sherlys.payroll_internal_compute', true) is distinct from 'on' then
    perform app_private.payroll_require('payroll.compute');
  elsif auth.uid() is null then
    raise exception 'Sign in to compute payroll.' using errcode = '42501';
  end if;

  select * into run from public.payroll_runs where id = p_run_id for update;
  if run.id is null then
    raise exception 'run not found' using errcode = 'P0001';
  end if;
  if run.status not in ('locked', 'computed') then
    raise exception 'run must be locked (or recomputed from computed)' using errcode = 'P0001';
  end if;

  select * into period from public.payroll_periods where id = run.period_id;
  policy := app_private.payroll_active_policy(period.period_end);

  delete from public.payroll_run_line_items i
  using public.payroll_run_lines l
  where i.run_line_id = l.id and l.run_id = p_run_id;

  delete from public.payroll_queries where run_id = p_run_id and status = 'open';

  for line in
    select * from public.payroll_run_lines where run_id = p_run_id order by full_name
  loop
    select e.employment_type into emp_type
    from public.employees e
    where e.id = line.employee_id;

    temporary := lower(btrim(coalesce(emp_type, ''))) = 'temporary';
    statutory_staff := (not temporary) and (
      line.pf_applicable or line.esi_applicable or line.pt_applicable
    );

    earnings := line.basic + line.da + line.hra + line.travel + line.food
      + line.sales_commission + line.collection_commission + line.delivery_commission
      + line.cleaning + line.incentive + line.overtime
      + line.batta + line.milk_unloading;
    gross := greatest(earnings - line.lop, 0);

    if temporary or not line.pf_applicable then
      pf_base := 0;
      pf_amt := 0;
      pf_er := 0;
    else
      pf_base := least(greatest(line.basic + line.da - line.lop, 0), policy.pf_wage_ceiling);
      pf_amt := app_private.payroll_round_amount(pf_base * policy.pf_employee_rate, policy.rounding);
      pf_er := app_private.payroll_round_amount(pf_base * policy.pf_employer_rate, policy.rounding);
    end if;

    if temporary or not line.esi_applicable then
      esi_base := 0;
      esi_amt := 0;
      esi_er := 0;
    else
      esi_base := greatest(
        line.basic + line.da + line.hra + line.travel
          + line.sales_commission + line.collection_commission + line.delivery_commission
          - line.lop,
        0
      );
      esi_amt := ceil(esi_base * policy.esi_employee_rate);
      esi_er := ceil(esi_base * policy.esi_employer_rate);
    end if;

    pt_amt := case
      when temporary or not line.pt_applicable then 0
      else coalesce(nullif(policy.pt_amount, 0), 125)
    end;
    welfare_amt := case when statutory_staff then policy.welfare_amount else 0 end;

    select coalesce(sum(a.outstanding), 0) into outstanding
    from public.payroll_advances a
    where a.employee_id = line.employee_id and a.status = 'open';

    advance_amt := least(coalesce(line.advance_request, 0), outstanding);
    if line.advance_request > 0 and outstanding = 0 then
      advance_amt := 0;
    end if;

    deductions := pf_amt + esi_amt + pt_amt + welfare_amt + advance_amt + line.other_deduction;
    net := gross - deductions;

    flags := '[]'::jsonb;
    if line.bank_last4 is null then
      flags := flags || jsonb_build_array('missing_bank');
    end if;
    if line.lop > 0 and coalesce(line.notes, '') = '' then
      flags := flags || jsonb_build_array('lop_without_note');
    end if;
    if (not temporary) and line.pf_applicable and pf_amt = 0 and gross > 0 then
      flags := flags || jsonb_build_array('pf_zero_with_flag');
    end if;

    update public.payroll_run_lines
    set
      gross_amount = round(gross, 2),
      deduction_amount = round(deductions, 2),
      net_amount = round(net, 2),
      flags = flags
    where id = line.id;

    insert into public.payroll_run_line_items (run_line_id, component_code, amount, calc_note)
    values
      (line.id, 'basic', line.basic, 'package'),
      (line.id, 'da', line.da, 'package'),
      (line.id, 'hra', line.hra, 'package'),
      (line.id, 'travel', line.travel, 'package'),
      (line.id, 'food', line.food, 'package'),
      (line.id, 'sales_commission', line.sales_commission, 'commission batta'),
      (line.id, 'collection_commission', line.collection_commission, 'commission batta'),
      (line.id, 'delivery_commission', line.delivery_commission, 'commission batta'),
      (line.id, 'cleaning', line.cleaning, 'manual'),
      (line.id, 'incentive', line.incentive, 'manual'),
      (line.id, 'overtime', line.overtime, 'commission batta'),
      (line.id, 'batta', line.batta, 'commission batta'),
      (line.id, 'milk_unloading', line.milk_unloading, 'manual'),
      (line.id, 'lop', line.lop, 'manual'),
      (line.id, 'pf', pf_amt, format('base %s x %s', pf_base, policy.pf_employee_rate)),
      (line.id, 'esi', esi_amt, format('base %s x %s', esi_base, policy.esi_employee_rate)),
      (line.id, 'pt', pt_amt, 'policy'),
      (line.id, 'welfare', welfare_amt, 'policy'),
      (line.id, 'advance', advance_amt, format('outstanding %s', outstanding)),
      (line.id, 'pf_employer', pf_er, 'employer'),
      (line.id, 'esi_employer', esi_er, 'employer');

    hash_src := hash_src || line.employee_id::text || ':' || round(net, 2)::text || ';';

    for query_reason in
      select jsonb_array_elements_text(flags)
    loop
      insert into public.payroll_queries (run_id, run_line_id, reason_code, detail, created_by)
      values (
        p_run_id, line.id, query_reason,
        format('%s — %s', line.full_name, query_reason),
        auth.uid()
      );
    end loop;
  end loop;

  update public.payroll_runs
  set
    status = 'computed',
    run_hash = encode(sha256(convert_to(hash_src, 'UTF8')), 'hex'),
    employee_count = (select count(*)::integer from public.payroll_run_lines where run_id = p_run_id),
    gross_total = (select coalesce(sum(gross_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    deduction_total = (select coalesce(sum(deduction_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    net_total = (select coalesce(sum(net_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid(),
    version = version + 1
  where id = p_run_id
  returning * into run;

  perform app_private.payroll_append_event(
    p_run_id,
    'compute_payroll_run',
    jsonb_build_object('run_hash', run.run_hash, 'net_total', run.net_total)
  );

  return run;
end;
$$;

create or replace function public.payroll_sync_commission_month(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_count integer;
begin
  perform app_private.payroll_require('payroll.access');
  updated_count := app_private.commission_batta_write_payroll(p_year_month);
  return jsonb_build_object(
    'year_month', btrim(p_year_month),
    'updated_lines', updated_count
  );
end;
$$;

create or replace function public.commission_batta_month(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  month_end date;
begin
  perform app_private.commission_batta_require(false);
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  perform app_private.commission_batta_sync_month(p_year_month);
  perform app_private.commission_batta_enrich_month(p_year_month);
  -- Payroll columns follow the same live commission amounts.
  perform app_private.commission_batta_write_payroll(p_year_month);
  month_end := ((p_year_month || '-01')::date + interval '1 month - 1 day')::date;

  return jsonb_build_object(
    'year_month', p_year_month,
    'can_manage', app_private.has_permission('commission_batta.manage'),
    'totals', jsonb_build_object(
      'sales', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'sales'), 0),
      'collection', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'collection'), 0),
      'delivery', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'delivery'), 0),
      'overtime', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'overtime'), 0),
      'batta', 0,
      'negative_sales', coalesce((
        select -sum(greatest(claw_sum - clear_sum, 0))
        from (
          select
            plans.id,
            coalesce((
              select sum(claw.clawback_amount)
              from public.sales_commission_clawbacks claw
              where claw.plan_id = plans.id
                and (claw.created_at at time zone 'Asia/Kolkata')::date <= month_end
            ), 0) as claw_sum,
            coalesce((
              select sum(clearing.amount)
              from public.sales_commission_clearings clearing
              where clearing.plan_id = plans.id
                and (clearing.created_at at time zone 'Asia/Kolkata')::date <= month_end
            ), 0) as clear_sum
          from public.sales_commission_plans plans
        ) outstanding
      ), 0)
    ),
    'employees', coalesce((
      select jsonb_agg(row_json order by row_json ->> 'employee_name')
      from (
        select jsonb_build_object(
          'employee_id', grouped.employee_id,
          'employee_name', grouped.employee_name,
          'sales', grouped.sales,
          'collection', grouped.collection,
          'delivery', grouped.delivery,
          'overtime', grouped.overtime,
          'batta', 0,
          'negative', coalesce((
            select -greatest(
              coalesce((
                select sum(claw.clawback_amount)
                from public.sales_commission_clawbacks claw
                join public.sales_commission_plans plans on plans.id = claw.plan_id
                where plans.salesperson_id = employees.auth_user_id
                  and (claw.created_at at time zone 'Asia/Kolkata')::date <= month_end
              ), 0)
              - coalesce((
                select sum(clearing.amount)
                from public.sales_commission_clearings clearing
                join public.sales_commission_plans plans on plans.id = clearing.plan_id
                where plans.salesperson_id = employees.auth_user_id
                  and (clearing.created_at at time zone 'Asia/Kolkata')::date <= month_end
              ), 0),
              0
            )
            from public.employees
            where employees.id = grouped.employee_id
          ), 0),
          'payable', grouped.payable
        ) as row_json
        from (
          select
            employee_id,
            employee_name,
            coalesce(sum(payable_amount) filter (where entry_type = 'sales'), 0) as sales,
            coalesce(sum(payable_amount) filter (where entry_type = 'collection'), 0) as collection,
            coalesce(sum(payable_amount) filter (where entry_type = 'delivery'), 0) as delivery,
            coalesce(sum(payable_amount) filter (where entry_type = 'overtime'), 0) as overtime,
            coalesce(sum(payable_amount) filter (where entry_type in ('sales', 'collection', 'delivery', 'overtime')), 0) as payable
          from public.commission_batta_entries
          where year_month = p_year_month
            and entry_type <> 'batta'
          group by employee_id, employee_name
        ) grouped
      ) rows
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'employee_id', employee_id,
        'employee_name', employee_name,
        'entry_type', entry_type,
        'amount', amount,
        'payable_amount', payable_amount,
        'detail', detail,
        'occurred_on', occurred_on,
        'occurred_at', occurred_at,
        'party_name', party_name,
        'source_amount', source_amount,
        'source_kind', source_kind,
        'link_path', link_path
      ) order by occurred_on nulls last, employee_name, entry_type)
      from public.commission_batta_entries
      where year_month = p_year_month
        and entry_type <> 'batta'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.commission_batta_apply_payroll(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_count integer;
begin
  perform app_private.commission_batta_require(true);
  perform app_private.payroll_require('payroll.employees.manage');
  updated_count := app_private.commission_batta_write_payroll(p_year_month);
  return jsonb_build_object(
    'updated_lines', updated_count,
    'year_month', p_year_month
  );
end;
$$;

create or replace function public.payroll_get_employee_month_amounts(
  p_employee_id uuid,
  p_year_month text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  line public.payroll_run_lines;
begin
  perform app_private.payroll_require('payroll.access');
  perform app_private.commission_batta_write_payroll(p_year_month);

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

create or replace function public.payroll_month_chain(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ym text := btrim(p_year_month);
  run public.payroll_runs;
  period public.payroll_periods;
  candidates jsonb;
begin
  perform app_private.payroll_require('payroll.access');

  if ym !~ '^\d{4}-\d{2}$' then
    raise exception 'year_month must be YYYY-MM' using errcode = '22023';
  end if;

  perform app_private.commission_batta_write_payroll(ym);

  select * into period from public.payroll_periods where year_month = ym;

  if period.id is not null then
    select * into run
    from public.payroll_runs
    where period_id = period.id
      and branch_id is null
    order by created_at desc
    limit 1;
  end if;

  candidates := app_private.payroll_accounts_staff_candidates();

  return jsonb_build_object(
    'year_month', ym,
    'run', case when run.id is null then null else jsonb_build_object(
      'id', run.id,
      'status', run.status,
      'employee_count', run.employee_count,
      'gross_total', run.gross_total,
      'deduction_total', run.deduction_total,
      'net_total', run.net_total,
      'disbursed_reference', run.disbursed_reference,
      'verifier_user_id', run.verifier_user_id,
      'cash_accountant_user_id', run.cash_accountant_user_id,
      'verifier_name', (select full_name from public.profiles where id = run.verifier_user_id),
      'cash_accountant_name', (select full_name from public.profiles where id = run.cash_accountant_user_id)
    ) end,
    'lines', case when run.id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', line.id,
        'employee_id', line.employee_id,
        'full_name', line.full_name,
        'employee_code', line.employee_code,
        'designation', line.designation,
        'gross_amount', line.gross_amount,
        'deduction_amount', line.deduction_amount,
        'net_amount', line.net_amount
      ) order by line.full_name)
      from public.payroll_run_lines line
      where line.run_id = run.id
    ), '[]'::jsonb) end,
    'verifier_candidates', candidates,
    'cash_candidates', candidates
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

  if coalesce(p_lop, 0) < 0
     or coalesce(p_cleaning, 0) < 0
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
    lop = round(coalesce(p_lop, 0), 2),
    cleaning = round(coalesce(p_cleaning, 0), 2),
    batta = round(coalesce(p_batta, 0), 2),
    milk_unloading = round(coalesce(p_milk_unloading, 0), 2)
  where id = line.id
  returning * into line;

  -- Sales, collection, delivery, and overtime stay owned by Commission & Batta.
  perform app_private.commission_batta_write_payroll(p_year_month);

  perform app_private.payroll_append_event(
    run.id,
    'save_employee_month_amounts',
    jsonb_build_object(
      'employee_id', p_employee_id,
      'lop', line.lop
    )
  );

  return public.payroll_get_employee_month_amounts(p_employee_id, p_year_month);
end;
$$;

create or replace function public.payroll_calculate_month(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
begin
  perform app_private.payroll_require('payroll.compute');

  perform app_private.commission_batta_write_payroll(p_year_month);

  select payroll_runs.* into run
  from public.payroll_runs
  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
  where payroll_periods.year_month = btrim(p_year_month)
    and payroll_runs.branch_id is null
  order by payroll_runs.created_at desc
  limit 1;

  if run.id is null then
    run := app_private.payroll_ensure_company_month_run(p_year_month);
  end if;
  if run.status not in ('open', 'locked', 'computed') then
    raise exception 'payroll can be calculated only before verification' using errcode = 'P0001';
  end if;

  if run.status = 'open' then
    run := public.payroll_lock_run(run.id);
  end if;

  run := public.payroll_compute_run(run.id);
  return public.payroll_month_chain(p_year_month);
end;
$$;

revoke all on function app_private.commission_batta_write_payroll(text)
  from public, anon, authenticated, service_role;

revoke all on function public.payroll_compute_run(uuid) from public, anon;
grant execute on function public.payroll_compute_run(uuid) to authenticated;

revoke all on function public.payroll_sync_commission_month(text) from public, anon;
grant execute on function public.payroll_sync_commission_month(text) to authenticated;

revoke all on function public.payroll_save_employee_month_amounts(
  uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric
) from public, anon;
grant execute on function public.payroll_save_employee_month_amounts(
  uuid, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric
) to authenticated;

revoke all on function public.commission_batta_month(text) from public, anon;
grant execute on function public.commission_batta_month(text) to authenticated;

revoke all on function public.commission_batta_apply_payroll(text) from public, anon;
grant execute on function public.commission_batta_apply_payroll(text) to authenticated;

revoke all on function public.payroll_get_employee_month_amounts(uuid, text) from public, anon;
grant execute on function public.payroll_get_employee_month_amounts(uuid, text) to authenticated;

revoke all on function public.payroll_month_chain(text) from public, anon;
grant execute on function public.payroll_month_chain(text) to authenticated;

revoke all on function public.payroll_calculate_month(text) from public, anon;
grant execute on function public.payroll_calculate_month(text) to authenticated;

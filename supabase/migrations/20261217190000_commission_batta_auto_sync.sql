-- Commission & Batta amounts follow operational deliveries, receipts and punches.
-- Opening the month view or applying to payroll rebuilds the month from those
-- sources. Accounts does not run a separate Recalculate step.

update public.permissions
set description = 'Change commission rates, record extra batta, and apply totals to payroll.'
where code = 'commission_batta.manage';

-- Rebuild one month from live operational rows. Callers must already have
-- passed Commission & Batta permission checks.
create or replace function app_private.commission_batta_sync_month(p_year_month text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.commission_batta_settings;
  month_start date;
  month_end date;
  plan_row public.sales_commission_plans;
  earned_month numeric(14, 2);
  claw_month numeric(14, 2);
  payable numeric(14, 2);
  emp public.employees;
  receipt public.shop_payment_receipts;
  salespeople uuid[];
  person uuid;
  share numeric(14, 2);
  dispatch_row public.stock_dispatch_requests;
  invoice_total numeric(14, 2);
  shop_rule public.commission_shop_rules;
  rate_pct numeric(8, 4);
  pool numeric(14, 2);
  crew uuid[];
  crew_count integer;
  idx integer;
  profile_id uuid;
  paid_share numeric(14, 2);
  allocated numeric(14, 2);
  day_row record;
  shift_end time;
  ot_start timestamptz;
  ot_hours numeric(14, 4);
  role_code text;
  hourly numeric(14, 2);
  batta_amount numeric(14, 2);
begin
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  -- One rebuild at a time so concurrent month views do not race the delete.
  perform pg_advisory_xact_lock(hashtext('commission_batta:' || p_year_month));

  month_start := (p_year_month || '-01')::date;
  month_end := (month_start + interval '1 month - 1 day')::date;
  select * into settings from public.commission_batta_settings where id;

  delete from public.commission_batta_entries where year_month = p_year_month;

  -- Sales commission credited in this month, after returns raised in this month.
  -- Negative balance stays off payroll; later positive commission clears it on the sales ledger.
  for plan_row in
    select * from public.sales_commission_plans
  loop
    select coalesce(sum(ledger.commission_amount), 0)
      into earned_month
    from public.sales_commission_ledger ledger
    where ledger.plan_id = plan_row.id
      and (ledger.delivered_at at time zone 'Asia/Kolkata')::date between month_start and month_end;

    select coalesce(sum(claw.clawback_amount), 0)
      into claw_month
    from public.sales_commission_clawbacks claw
    where claw.plan_id = plan_row.id
      and (claw.created_at at time zone 'Asia/Kolkata')::date between month_start and month_end;

    if earned_month = 0 and claw_month = 0 then
      continue;
    end if;

    payable := greatest(earned_month - claw_month, 0);
    select * into emp
    from public.employees
    where auth_user_id = plan_row.salesperson_id
    limit 1;

    insert into public.commission_batta_entries (
      year_month, employee_id, profile_id, employee_name, entry_type,
      amount, payable_amount, source_kind, source_id, detail
    ) values (
      p_year_month,
      emp.id,
      plan_row.salesperson_id,
      coalesce(emp.full_name, (select full_name from public.profiles where id = plan_row.salesperson_id), 'Salesperson'),
      'sales',
      earned_month - claw_month,
      payable,
      'sales_plan',
      plan_row.id::text,
      format('Earned %s, returns %s', earned_month, claw_month)
    );
  end loop;

  -- Collection commission from posted shop receipts, split across active shop salespeople.
  for receipt in
    select * from public.shop_payment_receipts
    where received_on between month_start and month_end
  loop
    select coalesce(array_agg(assignment.salesperson_id), '{}'::uuid[])
      into salespeople
    from public.shop_salesperson_assignments assignment
    where assignment.shop_id = receipt.shop_id
      and assignment.is_active
      and assignment.revoked_at is null;

    if coalesce(array_length(salespeople, 1), 0) = 0 then
      continue;
    end if;

    share := round(receipt.amount * settings.collection_rate_pct / 100.0 / array_length(salespeople, 1), 2);
    foreach person in array salespeople
    loop
      select * into emp from public.employees where auth_user_id = person limit 1;
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail
      ) values (
        p_year_month, emp.id, person,
        coalesce(emp.full_name, (select full_name from public.profiles where id = person), 'Salesperson'),
        'collection', share, share, 'shop_receipt', receipt.id::text || ':' || person::text,
        format('%s%% of receipt %s', settings.collection_rate_pct, receipt.receipt_number)
      );
    end loop;
  end loop;

  -- Delivery commission and route batta from delivered dispatches with a reviewed invoice.
  for dispatch_row in
    select * from public.stock_dispatch_requests
    where status = 'delivered'
      and (delivered_at at time zone 'Asia/Kolkata')::date between month_start and month_end
  loop
    invoice_total := null;
    person := null;
    select invoice_notes.grand_total, invoice_notes.shop_id
      into invoice_total, person
    from public.invoice_notes
    where invoice_notes.dispatch_id = dispatch_row.id
      and invoice_notes.status = 'reviewed'
    order by invoice_notes.reviewed_at desc nulls last
    limit 1;

    if person is null then
      select orders.shop_id into person from public.orders where orders.id = dispatch_row.order_id;
    end if;

    select * into shop_rule from public.commission_shop_rules where shop_id = person;
    rate_pct := case
      when coalesce(shop_rule.unloading_mode, 'full') = 'supported' then settings.delivery_supported_rate_pct
      else settings.delivery_full_rate_pct
    end;

    crew := app_private.commission_dispatch_crew(dispatch_row.id);
    crew_count := coalesce(array_length(crew, 1), 0);
    if crew_count = 0 then
      continue;
    end if;

    if invoice_total is not null then
      pool := round(invoice_total * rate_pct / 100.0, 2);
      allocated := 0;
      idx := 1;
      foreach profile_id in array crew
      loop
        if idx = crew_count then
          share := pool - allocated;
        else
          share := round(pool / crew_count, 2);
          allocated := allocated + share;
        end if;
        select * into emp from public.employees where auth_user_id = profile_id limit 1;
        -- Immigrant crew stay in the divisor; their share is not paid.
        paid_share := case when coalesce(emp.is_immigrant_worker, false) then 0 else share end;
        insert into public.commission_batta_entries (
          year_month, employee_id, profile_id, employee_name, entry_type,
          amount, payable_amount, source_kind, source_id, detail
        ) values (
          p_year_month, emp.id, profile_id,
          coalesce(emp.full_name, (select full_name from public.profiles where id = profile_id), 'Crew'),
          'delivery', share, paid_share, 'dispatch', dispatch_row.id::text || ':' || profile_id::text,
          format('%s%% of invoice, split across %s crew', rate_pct, crew_count)
        );
        idx := idx + 1;
      end loop;
    end if;

    -- Batta once per delivered dispatch for driver and helper crew.
    foreach profile_id in array crew
    loop
      select * into emp from public.employees where auth_user_id = profile_id limit 1;
      role_code := app_private.commission_role(emp.designation);
      if role_code is null then
        continue;
      end if;
      if coalesce(shop_rule.route_band, 'short') = 'long' then
        batta_amount := case when role_code = 'driver' then settings.batta_long_driver else settings.batta_long_helper end;
      else
        batta_amount := case when role_code = 'driver' then settings.batta_short_driver else settings.batta_short_helper end;
      end if;
      paid_share := case when coalesce(emp.is_immigrant_worker, false) then 0 else batta_amount end;
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail
      ) values (
        p_year_month, emp.id, profile_id,
        coalesce(emp.full_name, 'Crew'),
        'batta', batta_amount, paid_share, 'dispatch_batta', dispatch_row.id::text || ':' || profile_id::text,
        format('%s route %s batta', coalesce(shop_rule.route_band, 'short'), role_code)
      );
    end loop;
  end loop;

  -- Overtime from punch out time. OT starts after shift end plus the unpaid grace.
  for day_row in
    select
      summary.employee_id,
      summary.work_date,
      summary.last_punch_at,
      summary.punch_count
    from public.attendance_daily_summary summary
    where summary.work_date between month_start and month_end
      and summary.punch_count >= 2
  loop
    select * into emp from public.employees where id = day_row.employee_id;
    role_code := app_private.commission_role(emp.designation);
    if role_code is null then
      continue;
    end if;

    -- Lulu/More style shops pay extra batta instead of OT for that delivery day.
    if exists (
      select 1
      from public.stock_dispatch_requests exempt_dispatch
      join public.orders on orders.id = exempt_dispatch.order_id
      join public.commission_shop_rules rules on rules.shop_id = orders.shop_id
      where exempt_dispatch.status = 'delivered'
        and (exempt_dispatch.delivered_at at time zone 'Asia/Kolkata')::date = day_row.work_date
        and rules.ot_exempt
        and emp.auth_user_id = any (app_private.commission_dispatch_crew(exempt_dispatch.id))
    ) then
      continue;
    end if;

    select employee_shifts.end_time into shift_end
    from public.employee_shifts
    where employee_shifts.employee_id = emp.id
      and employee_shifts.is_current
    limit 1;
    shift_end := coalesce(shift_end, time '17:30');

    ot_start := ((day_row.work_date + shift_end) at time zone 'Asia/Kolkata')
      + make_interval(mins => settings.ot_grace_minutes);
    ot_hours := greatest(extract(epoch from (day_row.last_punch_at - ot_start)) / 3600.0, 0);
    if ot_hours <= 0 then
      continue;
    end if;

    hourly := case when role_code = 'driver' then settings.ot_driver_hourly else settings.ot_helper_hourly end;
    paid_share := round(ot_hours * hourly, 2);
    insert into public.commission_batta_entries (
      year_month, employee_id, profile_id, employee_name, entry_type,
      amount, payable_amount, source_kind, source_id, detail
    ) values (
      p_year_month, emp.id, emp.auth_user_id, emp.full_name,
      'overtime', paid_share, paid_share, 'punch_day', emp.id::text || ':' || day_row.work_date::text,
      format('%s hours after %s', round(ot_hours, 2), to_char(ot_start at time zone 'Asia/Kolkata', 'HH24:MI'))
    );
  end loop;
end;
$$;

revoke all on function app_private.commission_batta_sync_month(text)
  from public, anon, authenticated, service_role;

-- Month read rebuilds from operations, then returns the employee-wise totals.
create or replace function public.commission_batta_month(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.commission_batta_require(false);
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  perform app_private.commission_batta_sync_month(p_year_month);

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

-- Kept so older clients still work. The month view no longer exposes this step.
create or replace function public.commission_batta_recalculate(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.commission_batta_require(true);
  return public.commission_batta_month(p_year_month);
end;
$$;

create or replace function public.commission_batta_apply_payroll(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  updated_count integer := 0;
begin
  perform app_private.commission_batta_require(true);
  perform app_private.payroll_require('payroll.employees.manage');
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  -- Apply uses the same live operational amounts the month screen shows.
  perform app_private.commission_batta_sync_month(p_year_month);

  select payroll_runs.* into run
  from public.payroll_runs
  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
  where payroll_periods.year_month = p_year_month
    and payroll_runs.status = 'open'
    and payroll_runs.branch_id is null
  order by payroll_runs.created_at desc
  limit 1;

  if run.id is null then
    raise exception 'Open a company payroll run for this month before applying Commission & Batta.'
      using errcode = '22023';
  end if;

  update public.payroll_run_lines line
  set
    sales_commission = coalesce(totals.sales, 0),
    collection_commission = coalesce(totals.collection, 0),
    delivery_commission = coalesce(totals.delivery, 0),
    overtime = coalesce(totals.overtime, 0),
    batta = coalesce(totals.batta, 0)
  from (
    select
      employee_id,
      sum(payable_amount) filter (where entry_type = 'sales') as sales,
      sum(payable_amount) filter (where entry_type = 'collection') as collection,
      sum(payable_amount) filter (where entry_type = 'delivery') as delivery,
      sum(payable_amount) filter (where entry_type = 'overtime') as overtime,
      sum(payable_amount) filter (where entry_type = 'batta') as batta
    from public.commission_batta_entries
    where year_month = p_year_month
      and employee_id is not null
    group by employee_id
  ) totals
  where line.run_id = run.id
    and line.employee_id = totals.employee_id;

  get diagnostics updated_count = row_count;

  -- Employees with no calculated amount stay at zero for these heads.
  update public.payroll_run_lines line
  set
    sales_commission = 0,
    collection_commission = 0,
    delivery_commission = 0,
    overtime = 0,
    batta = 0
  where line.run_id = run.id
    and not exists (
      select 1
      from public.commission_batta_entries entries
      where entries.year_month = p_year_month
        and entries.employee_id = line.employee_id
    );

  return jsonb_build_object('run_id', run.id, 'updated_lines', updated_count, 'year_month', p_year_month);
end;
$$;

revoke all on function public.commission_batta_month(text) from public, anon;
revoke all on function public.commission_batta_recalculate(text) from public, anon;
revoke all on function public.commission_batta_apply_payroll(text) from public, anon;
grant execute on function public.commission_batta_month(text) to authenticated;
grant execute on function public.commission_batta_recalculate(text) to authenticated;
grant execute on function public.commission_batta_apply_payroll(text) to authenticated;

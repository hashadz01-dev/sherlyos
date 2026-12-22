-- Month view keeps commission and batta on separate tabs.
-- Batta is rebuilt from delivered dispatches. Payroll commission columns stay unchanged.

create or replace function app_private.commission_batta_sync_batta(p_year_month text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.commission_batta_settings;
  month_start date;
  month_end date;
  dispatch_row public.stock_dispatch_requests;
  target_shop uuid;
  shop_rule_row public.commission_shop_rules;
  shop_name text;
  crew uuid[];
  profile_id uuid;
  emp public.employees;
  role_code text;
  batta_amount numeric(14, 2);
  paid_share numeric(14, 2);
begin
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  month_start := (p_year_month || '-01')::date;
  month_end := (month_start + interval '1 month - 1 day')::date;
  select * into settings from public.commission_batta_settings where id;

  -- Route batta is paid once per delivered dispatch for each driver and helper.
  for dispatch_row in
    select * from public.stock_dispatch_requests
    where status = 'delivered'
      and (delivered_at at time zone 'Asia/Kolkata')::date between month_start and month_end
  loop
    target_shop := null;
    select invoice_notes.shop_id
      into target_shop
    from public.invoice_notes
    where invoice_notes.dispatch_id = dispatch_row.id
      and invoice_notes.status = 'reviewed'
    order by invoice_notes.reviewed_at desc nulls last
    limit 1;

    if target_shop is null then
      select orders.shop_id into target_shop from public.orders where orders.id = dispatch_row.order_id;
    end if;

    select shops.name into shop_name from public.shops where shops.id = target_shop;
    select * into shop_rule_row
    from public.commission_shop_rules rules
    where rules.shop_id = target_shop;
    crew := app_private.commission_dispatch_crew(dispatch_row.id);
    if coalesce(array_length(crew, 1), 0) = 0 then
      continue;
    end if;

    foreach profile_id in array crew
    loop
      select * into emp from public.employees where auth_user_id = profile_id limit 1;
      role_code := app_private.commission_role(emp.designation);
      if role_code is null then
        continue;
      end if;

      if coalesce(shop_rule_row.route_band, 'short') = 'long' then
        batta_amount := case
          when role_code = 'driver' then settings.batta_long_driver
          else settings.batta_long_helper
        end;
      else
        batta_amount := case
          when role_code = 'driver' then settings.batta_short_driver
          else settings.batta_short_helper
        end;
      end if;

      -- Immigrant crew keep the batta line, and the payable amount stays zero.
      paid_share := case when coalesce(emp.is_immigrant_worker, false) then 0 else batta_amount end;
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, profile_id,
        coalesce(emp.full_name, (select full_name from public.profiles where id = profile_id), 'Crew'),
        'batta', batta_amount, paid_share, 'dispatch_batta',
        dispatch_row.id::text || ':' || profile_id::text,
        format('%s route %s batta', coalesce(shop_rule_row.route_band, 'short'), role_code),
        (dispatch_row.delivered_at at time zone 'Asia/Kolkata')::date,
        coalesce(shop_name, 'Shop'),
        batta_amount
      );
    end loop;
  end loop;
end;
$$;

revoke all on function app_private.commission_batta_sync_batta(text)
  from public, anon, authenticated, service_role;

create or replace function app_private.commission_batta_enrich_month(p_year_month text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Sales lines open the order that was delivered and invoiced.
  update public.commission_batta_entries entries
  set link_path = case
    when ledger.order_id is not null then '/orders/' || ledger.order_id::text
    when ledger.dispatch_id is not null then '/dispatch/' || ledger.dispatch_id::text
    when ledger.invoice_note_id is not null then '/invoices/' || ledger.invoice_note_id::text
    else null
  end
  from public.sales_commission_ledger ledger
  where entries.year_month = p_year_month
    and entries.source_kind = 'sales_ledger'
    and entries.source_id = ledger.id::text;

  -- Collection lines open the shop ledger that received the payment.
  update public.commission_batta_entries entries
  set link_path = '/masters/shops/' || receipt.shop_id::text
  from public.shop_payment_receipts receipt
  where entries.year_month = p_year_month
    and entries.source_kind = 'shop_receipt'
    and split_part(entries.source_id, ':', 1) = receipt.id::text;

  -- Delivery lines open the delivered dispatch already shown in operations.
  update public.commission_batta_entries entries
  set link_path = '/dispatch/' || split_part(entries.source_id, ':', 1)
  where entries.year_month = p_year_month
    and entries.source_kind = 'dispatch';

  -- Batta lines open the same delivered dispatch.
  update public.commission_batta_entries entries
  set link_path = '/dispatch/' || split_part(entries.source_id, ':', 1)
  where entries.year_month = p_year_month
    and entries.source_kind = 'dispatch_batta';

  -- Returned or cancelled sales open the order when the return is tied to one.
  update public.commission_batta_entries entries
  set link_path = case
    when damage.order_id is not null then '/orders/' || damage.order_id::text
    when damage.dispatch_id is not null then '/dispatch/' || damage.dispatch_id::text
    else '/damage/' || damage.id::text
  end
  from public.sales_commission_clawbacks claw
  join public.damage_reports damage on damage.id = claw.damage_report_id
  where entries.year_month = p_year_month
    and entries.source_kind = 'sales_clawback'
    and entries.source_id = claw.id::text;

  -- A clearing opens the later sale that reduced the cancelled commission.
  update public.commission_batta_entries entries
  set link_path = case
    when ledger.order_id is not null then '/orders/' || ledger.order_id::text
    when ledger.dispatch_id is not null then '/dispatch/' || ledger.dispatch_id::text
    else null
  end
  from public.sales_commission_clearings clearing
  join public.sales_commission_ledger ledger on ledger.id = clearing.credit_ledger_id
  where entries.year_month = p_year_month
    and entries.source_kind = 'sales_clearing'
    and entries.source_id = clearing.id::text;

  -- Overtime has a punch-out time. Shop does not belong on this head.
  update public.commission_batta_entries entries
  set occurred_at = to_char(summary.last_punch_at at time zone 'Asia/Kolkata', 'HH24:MI'),
      party_name = null,
      link_path = null
  from public.attendance_daily_summary summary
  where entries.year_month = p_year_month
    and entries.source_kind = 'punch_day'
    and entries.source_id = summary.employee_id::text || ':' || summary.work_date::text;
end;
$$;

revoke all on function app_private.commission_batta_enrich_month(text)
  from public, anon, authenticated, service_role;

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
  -- Commission rebuild clears the month, so batta is written again before payroll reads.
  perform app_private.commission_batta_sync_batta(ym);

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

revoke all on function app_private.commission_batta_write_payroll(text)
  from public, anon, authenticated, service_role;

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

  -- Payroll refresh rebuilds commission and batta for the same month.
  perform app_private.commission_batta_write_payroll(p_year_month);
  perform app_private.commission_batta_enrich_month(p_year_month);
  month_end := ((p_year_month || '-01')::date + interval '1 month - 1 day')::date;

  return jsonb_build_object(
    'year_month', p_year_month,
    'can_manage', app_private.has_permission('commission_batta.manage'),
    'totals', jsonb_build_object(
      'sales', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'sales'), 0),
      'collection', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'collection'), 0),
      'delivery', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'delivery'), 0),
      'overtime', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'overtime'), 0),
      'batta', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'batta'), 0),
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
          'batta', grouped.batta,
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
            coalesce(sum(payable_amount) filter (where entry_type = 'batta'), 0) as batta,
            coalesce(sum(payable_amount) filter (where entry_type in ('sales', 'collection', 'delivery', 'overtime')), 0) as payable
          from public.commission_batta_entries
          where year_month = p_year_month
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
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.commission_batta_month(text) from public, anon;
grant execute on function public.commission_batta_month(text) to authenticated;

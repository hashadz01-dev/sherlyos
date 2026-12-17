-- Commission detail lines keep the shop, date and source amount for each head.
-- Cancelled sales commission stays negative and later credits clear it before payroll.

alter table public.commission_batta_entries
  add column if not exists occurred_on date,
  add column if not exists party_name text,
  add column if not exists source_amount numeric(14, 2);

alter table public.commission_batta_entries
  drop constraint if exists commission_batta_entries_type;

alter table public.commission_batta_entries
  add constraint commission_batta_entries_type check (
    entry_type in ('sales', 'collection', 'delivery', 'overtime', 'batta', 'negative')
  );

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
  ledger_row public.sales_commission_ledger;
  claw_row public.sales_commission_clawbacks;
  clearing_row public.sales_commission_clearings;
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
  shop_name text;
  cleared_amount numeric(14, 2);
  outstanding_before numeric(14, 2);
  employee_name text;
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

  -- One sales line per credited invoice. Later credits clear earlier cancellations first.
  for plan_row in
    select * from public.sales_commission_plans
  loop
    select * into emp
    from public.employees
    where auth_user_id = plan_row.salesperson_id
    limit 1;
    employee_name := coalesce(
      emp.full_name,
      (select full_name from public.profiles where id = plan_row.salesperson_id),
      'Salesperson'
    );

    select greatest(
      coalesce((
        select sum(claw.clawback_amount)
        from public.sales_commission_clawbacks claw
        where claw.plan_id = plan_row.id
          and (claw.created_at at time zone 'Asia/Kolkata')::date < month_start
      ), 0)
      - coalesce((
        select sum(clearing.amount)
        from public.sales_commission_clearings clearing
        where clearing.plan_id = plan_row.id
          and (clearing.created_at at time zone 'Asia/Kolkata')::date < month_start
      ), 0),
      0
    ) into outstanding_before;

    if outstanding_before > 0 then
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, plan_row.salesperson_id, employee_name,
        'negative', -outstanding_before, 0, 'negative_opening', plan_row.id::text || ':opening',
        'Carried cancelled commission still to clear',
        month_start, null, outstanding_before
      );
    end if;

    for ledger_row in
      select * from public.sales_commission_ledger ledger
      where ledger.plan_id = plan_row.id
        and (ledger.delivered_at at time zone 'Asia/Kolkata')::date between month_start and month_end
      order by ledger.delivered_at, ledger.id
    loop
      select coalesce(sum(clearing.amount), 0)
        into cleared_amount
      from public.sales_commission_clearings clearing
      where clearing.credit_ledger_id = ledger_row.id;

      select shops.name into shop_name
      from public.invoice_notes
      join public.shops on shops.id = invoice_notes.shop_id
      where invoice_notes.id = ledger_row.invoice_note_id;

      if shop_name is null then
        select shops.name into shop_name
        from public.orders
        join public.shops on shops.id = orders.shop_id
        where orders.id = ledger_row.order_id;
      end if;

      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, plan_row.salesperson_id, employee_name,
        'sales',
        ledger_row.commission_amount,
        greatest(ledger_row.commission_amount - cleared_amount, 0),
        'sales_ledger',
        ledger_row.id::text,
        case
          when cleared_amount > 0 then format('Cleared %s against cancelled commission', cleared_amount)
          else format('Sale commission at %s%%', ledger_row.rate_pct_applied)
        end,
        (ledger_row.delivered_at at time zone 'Asia/Kolkata')::date,
        coalesce(shop_name, 'Shop'),
        ledger_row.invoice_amount
      );
    end loop;

    for claw_row in
      select * from public.sales_commission_clawbacks claw
      where claw.plan_id = plan_row.id
        and (claw.created_at at time zone 'Asia/Kolkata')::date between month_start and month_end
      order by claw.created_at, claw.id
    loop
      select shops.name into shop_name from public.shops where shops.id = claw_row.shop_id;
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, plan_row.salesperson_id, employee_name,
        'negative', -claw_row.clawback_amount, 0, 'sales_clawback', claw_row.id::text,
        'Cancelled commission from shop return',
        (claw_row.created_at at time zone 'Asia/Kolkata')::date,
        coalesce(shop_name, 'Shop'),
        claw_row.returned_value
      );
    end loop;

    for clearing_row in
      select * from public.sales_commission_clearings clearing
      where clearing.plan_id = plan_row.id
        and (clearing.created_at at time zone 'Asia/Kolkata')::date between month_start and month_end
      order by clearing.created_at, clearing.id
    loop
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, plan_row.salesperson_id, employee_name,
        'negative', clearing_row.amount, 0, 'sales_clearing', clearing_row.id::text,
        'Later commission cleared cancelled commission',
        (clearing_row.created_at at time zone 'Asia/Kolkata')::date,
        null,
        clearing_row.amount
      );
    end loop;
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

    select shops.name into shop_name from public.shops where shops.id = receipt.shop_id;
    share := round(receipt.amount * settings.collection_rate_pct / 100.0 / array_length(salespeople, 1), 2);
    foreach person in array salespeople
    loop
      select * into emp from public.employees where auth_user_id = person limit 1;
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, person,
        coalesce(emp.full_name, (select full_name from public.profiles where id = person), 'Salesperson'),
        'collection', share, share, 'shop_receipt', receipt.id::text || ':' || person::text,
        format('%s%% of receipt %s', settings.collection_rate_pct, receipt.receipt_number),
        receipt.received_on, coalesce(shop_name, 'Shop'), receipt.amount
      );
    end loop;
  end loop;

  -- Delivery commission from delivered dispatches with a reviewed invoice.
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

    select shops.name into shop_name from public.shops where shops.id = person;
    select * into shop_rule from public.commission_shop_rules where shop_id = person;
    rate_pct := case
      when coalesce(shop_rule.unloading_mode, 'full') = 'supported' then settings.delivery_supported_rate_pct
      else settings.delivery_full_rate_pct
    end;

    crew := app_private.commission_dispatch_crew(dispatch_row.id);
    crew_count := coalesce(array_length(crew, 1), 0);
    if crew_count = 0 or invoice_total is null then
      continue;
    end if;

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
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, profile_id,
        coalesce(emp.full_name, (select full_name from public.profiles where id = profile_id), 'Crew'),
        'delivery', share, paid_share, 'dispatch', dispatch_row.id::text || ':' || profile_id::text,
        format('%s%% of invoice, split across %s crew', rate_pct, crew_count),
        (dispatch_row.delivered_at at time zone 'Asia/Kolkata')::date,
        coalesce(shop_name, 'Shop'),
        invoice_total
      );
      idx := idx + 1;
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

    -- Shops marked OT exempt skip overtime for that delivery day.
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
      amount, payable_amount, source_kind, source_id, detail,
      occurred_on, party_name, source_amount
    ) values (
      p_year_month, emp.id, emp.auth_user_id, emp.full_name,
      'overtime', paid_share, paid_share, 'punch_day', emp.id::text || ':' || day_row.work_date::text,
      format(
        'Punch out %s, %s hours after %s',
        to_char(day_row.last_punch_at at time zone 'Asia/Kolkata', 'HH24:MI'),
        round(ot_hours, 2),
        to_char(ot_start at time zone 'Asia/Kolkata', 'HH24:MI')
      ),
      day_row.work_date,
      emp.full_name,
      round(ot_hours, 2)
    );
  end loop;
end;
$$;

revoke all on function app_private.commission_batta_sync_month(text)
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

  perform app_private.commission_batta_sync_month(p_year_month);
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
        'party_name', party_name,
        'source_amount', source_amount
      ) order by occurred_on nulls last, employee_name, entry_type)
      from public.commission_batta_entries
      where year_month = p_year_month
        and entry_type <> 'batta'
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.commission_batta_month(text) from public, anon;
grant execute on function public.commission_batta_month(text) to authenticated;

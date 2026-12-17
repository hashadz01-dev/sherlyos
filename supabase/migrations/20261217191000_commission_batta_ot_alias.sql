-- The overtime exemption lookup must not reuse the dispatch_row variable name.
-- PostgreSQL treats that as an ambiguous column and the month rebuild fails.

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

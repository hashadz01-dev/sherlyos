-- Commission & Batta: configurable sales, collection, delivery, OT and batta.
-- Amounts are calculated from sales commission, shop receipts, delivered
-- dispatches and punch attendance, then applied to an open payroll run.
-- Extra batta above the configured amount is paid by Accounts outside salary.

insert into public.permissions (code, description)
values
  ('commission_batta.read', 'View commission, overtime and batta calculations.'),
  ('commission_batta.manage', 'Change commission rates, recalculate a month, record extra batta, and apply totals to payroll.')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code in ('commission_batta.read', 'commission_batta.manage')
where roles.code in ('admin', 'accounts')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Configurable rates. One current row; Accounts can change the values later.
-- ---------------------------------------------------------------------------

create table public.commission_batta_settings (
  id boolean primary key default true,
  collection_rate_pct numeric(8, 4) not null default 0.6,
  delivery_full_rate_pct numeric(8, 4) not null default 0.31,
  delivery_supported_rate_pct numeric(8, 4) not null default 0.09,
  ot_grace_minutes integer not null default 30,
  ot_driver_hourly numeric(14, 2) not null default 325,
  ot_helper_hourly numeric(14, 2) not null default 275,
  batta_long_driver numeric(14, 2) not null default 775,
  batta_long_helper numeric(14, 2) not null default 525,
  batta_short_driver numeric(14, 2) not null default 775,
  batta_short_helper numeric(14, 2) not null default 325,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint commission_batta_settings_singleton check (id),
  constraint commission_batta_settings_rates check (
    collection_rate_pct >= 0
    and delivery_full_rate_pct >= 0
    and delivery_supported_rate_pct >= 0
    and ot_grace_minutes >= 0
    and ot_driver_hourly >= 0
    and ot_helper_hourly >= 0
    and batta_long_driver >= 0
    and batta_long_helper >= 0
    and batta_short_driver >= 0
    and batta_short_helper >= 0
  )
);

insert into public.commission_batta_settings (id) values (true);

comment on table public.commission_batta_settings is
  'Current Commission & Batta rates. Sales brand targets stay on sales commission plans.';

-- Shop rules: supported unloading, long/short route, and OT exemption (Lulu/More style).
create table public.commission_shop_rules (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  unloading_mode text not null default 'full',
  route_band text not null default 'short',
  ot_exempt boolean not null default false,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint commission_shop_rules_unloading check (unloading_mode in ('full', 'supported')),
  constraint commission_shop_rules_route check (route_band in ('short', 'long'))
);

create table public.commission_batta_entries (
  id uuid primary key default gen_random_uuid(),
  year_month text not null,
  employee_id uuid references public.employees (id) on delete restrict,
  profile_id uuid references public.profiles (id) on delete restrict,
  employee_name text not null,
  entry_type text not null,
  amount numeric(14, 2) not null,
  payable_amount numeric(14, 2) not null,
  source_kind text not null,
  source_id text not null,
  detail text,
  created_at timestamptz not null default timezone('utc', now()),
  constraint commission_batta_entries_month check (year_month ~ '^\d{4}-\d{2}$'),
  constraint commission_batta_entries_type check (
    entry_type in ('sales', 'collection', 'delivery', 'overtime', 'batta')
  ),
  constraint commission_batta_entries_unique unique (year_month, entry_type, source_kind, source_id, employee_name)
);

create index commission_batta_entries_month_idx
  on public.commission_batta_entries (year_month, entry_type);

create table public.commission_extra_batta (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete restrict,
  amount numeric(14, 2) not null,
  paid_on date not null,
  voucher_ref text,
  reason text not null,
  recorded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint commission_extra_batta_amount check (amount > 0),
  constraint commission_extra_batta_reason check (
    char_length(btrim(reason)) between 2 and 300 and reason = btrim(reason)
  )
);

alter table public.commission_batta_settings enable row level security;
alter table public.commission_shop_rules enable row level security;
alter table public.commission_batta_entries enable row level security;
alter table public.commission_extra_batta enable row level security;

revoke all on table public.commission_batta_settings from public, anon, authenticated;
revoke all on table public.commission_shop_rules from public, anon, authenticated;
revoke all on table public.commission_batta_entries from public, anon, authenticated;
revoke all on table public.commission_extra_batta from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Payroll columns for the calculated month amounts
-- ---------------------------------------------------------------------------

alter table public.payroll_run_lines
  add column if not exists collection_commission numeric(14, 2) not null default 0,
  add column if not exists delivery_commission numeric(14, 2) not null default 0,
  add column if not exists overtime numeric(14, 2) not null default 0;

alter table public.payroll_run_lines
  drop constraint if exists payroll_run_lines_amounts_nonneg;

alter table public.payroll_run_lines
  add constraint payroll_run_lines_amounts_nonneg check (
    basic >= 0 and da >= 0 and hra >= 0 and travel >= 0 and food >= 0
    and sales_commission >= 0 and collection_commission >= 0 and delivery_commission >= 0
    and cleaning >= 0 and incentive >= 0 and overtime >= 0
    and batta >= 0 and milk_unloading >= 0 and lop >= 0
    and advance_request >= 0 and other_deduction >= 0
  );

insert into public.payroll_pay_components (code, label, kind, calc_mode, sort_order)
values
  ('collection_commission', 'Collection commission', 'earning', 'manual', 62),
  ('delivery_commission', 'Delivery commission', 'earning', 'manual', 64),
  ('overtime', 'Overtime', 'earning', 'manual', 85)
on conflict (code) do nothing;

create or replace function app_private.commission_batta_require(p_manage boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to open Commission & Batta.' using errcode = '42501';
  end if;
  if p_manage then
    if not app_private.has_permission('commission_batta.manage') then
      raise exception 'You cannot change Commission & Batta.' using errcode = '42501';
    end if;
  elsif not (
    app_private.has_permission('commission_batta.read')
    or app_private.has_permission('commission_batta.manage')
  ) then
    raise exception 'You cannot view Commission & Batta.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.commission_batta_require(boolean)
  from public, anon, authenticated, service_role;

create or replace function app_private.commission_role(p_designation text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(btrim(coalesce(p_designation, ''))) = 'driver' then 'driver'
    when lower(btrim(coalesce(p_designation, ''))) = 'helper' then 'helper'
    else null
  end;
$$;

revoke all on function app_private.commission_role(text)
  from public, anon, authenticated, service_role;

-- Active crew profile ids for one dispatch, primary first.
create or replace function app_private.commission_dispatch_crew(p_dispatch uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(crew.assignee order by crew.ord, crew.assigned_at), '{}'::uuid[])
  from (
    select
      stock_dispatch_assignments.assignee,
      case
        when stock_dispatch_assignments.assignee = header.assigned_to then 0
        else 1
      end as ord,
      stock_dispatch_assignments.assigned_at
    from public.stock_dispatch_requests header
    join public.stock_dispatch_assignments
      on stock_dispatch_assignments.dispatch_id = header.id
     and stock_dispatch_assignments.unassigned_at is null
    where header.id = p_dispatch
    union
    select header.assigned_to, 0, header.assigned_at
    from public.stock_dispatch_requests header
    where header.id = p_dispatch
      and header.assigned_to is not null
      and not exists (
        select 1
        from public.stock_dispatch_assignments
        where stock_dispatch_assignments.dispatch_id = header.id
          and stock_dispatch_assignments.unassigned_at is null
      )
  ) crew;
$$;

revoke all on function app_private.commission_dispatch_crew(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.commission_batta_get_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  settings public.commission_batta_settings;
begin
  perform app_private.commission_batta_require(false);
  select * into settings from public.commission_batta_settings where id;
  return jsonb_build_object(
    'collection_rate_pct', settings.collection_rate_pct,
    'delivery_full_rate_pct', settings.delivery_full_rate_pct,
    'delivery_supported_rate_pct', settings.delivery_supported_rate_pct,
    'ot_grace_minutes', settings.ot_grace_minutes,
    'ot_driver_hourly', settings.ot_driver_hourly,
    'ot_helper_hourly', settings.ot_helper_hourly,
    'batta_long_driver', settings.batta_long_driver,
    'batta_long_helper', settings.batta_long_helper,
    'batta_short_driver', settings.batta_short_driver,
    'batta_short_helper', settings.batta_short_helper,
    'can_manage', app_private.has_permission('commission_batta.manage')
  );
end;
$$;

create or replace function public.commission_batta_save_settings(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.commission_batta_require(true);
  update public.commission_batta_settings
  set
    collection_rate_pct = coalesce((p_payload ->> 'collection_rate_pct')::numeric, collection_rate_pct),
    delivery_full_rate_pct = coalesce((p_payload ->> 'delivery_full_rate_pct')::numeric, delivery_full_rate_pct),
    delivery_supported_rate_pct = coalesce((p_payload ->> 'delivery_supported_rate_pct')::numeric, delivery_supported_rate_pct),
    ot_grace_minutes = coalesce((p_payload ->> 'ot_grace_minutes')::integer, ot_grace_minutes),
    ot_driver_hourly = coalesce((p_payload ->> 'ot_driver_hourly')::numeric, ot_driver_hourly),
    ot_helper_hourly = coalesce((p_payload ->> 'ot_helper_hourly')::numeric, ot_helper_hourly),
    batta_long_driver = coalesce((p_payload ->> 'batta_long_driver')::numeric, batta_long_driver),
    batta_long_helper = coalesce((p_payload ->> 'batta_long_helper')::numeric, batta_long_helper),
    batta_short_driver = coalesce((p_payload ->> 'batta_short_driver')::numeric, batta_short_driver),
    batta_short_helper = coalesce((p_payload ->> 'batta_short_helper')::numeric, batta_short_helper),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where id;
  return public.commission_batta_get_settings();
end;
$$;

create or replace function public.commission_batta_list_shops()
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
      'shop_id', shops.id,
      'name', shops.name,
      'unloading_mode', coalesce(rules.unloading_mode, 'full'),
      'route_band', coalesce(rules.route_band, 'short'),
      'ot_exempt', coalesce(rules.ot_exempt, false)
    ) order by shops.name)
    from public.shops
    left join public.commission_shop_rules rules on rules.shop_id = shops.id
    where shops.is_active
  ), '[]'::jsonb);
end;
$$;

create or replace function public.commission_batta_save_shop_rule(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop uuid;
  v_unloading text := coalesce(p_payload ->> 'unloading_mode', 'full');
  v_route text := coalesce(p_payload ->> 'route_band', 'short');
  v_ot boolean := coalesce((p_payload ->> 'ot_exempt')::boolean, false);
begin
  perform app_private.commission_batta_require(true);
  v_shop := (p_payload ->> 'shop_id')::uuid;
  if not exists (select 1 from public.shops where id = v_shop) then
    raise exception 'Choose a shop.' using errcode = '22023';
  end if;
  if v_unloading not in ('full', 'supported') or v_route not in ('short', 'long') then
    raise exception 'Choose a valid unloading mode and route.' using errcode = '22023';
  end if;
  insert into public.commission_shop_rules (shop_id, unloading_mode, route_band, ot_exempt, updated_by)
  values (v_shop, v_unloading, v_route, v_ot, auth.uid())
  on conflict (shop_id) do update
    set unloading_mode = excluded.unloading_mode,
        route_band = excluded.route_band,
        ot_exempt = excluded.ot_exempt,
        updated_at = timezone('utc', now()),
        updated_by = auth.uid();
  return public.commission_batta_list_shops();
end;
$$;

create or replace function public.commission_batta_recalculate(p_year_month text)
returns jsonb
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
  perform app_private.commission_batta_require(true);
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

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
      from public.stock_dispatch_requests dispatch_row
      join public.orders on orders.id = dispatch_row.order_id
      join public.commission_shop_rules rules on rules.shop_id = orders.shop_id
      where dispatch_row.status = 'delivered'
        and (dispatch_row.delivered_at at time zone 'Asia/Kolkata')::date = day_row.work_date
        and rules.ot_exempt
        and emp.auth_user_id = any (app_private.commission_dispatch_crew(dispatch_row.id))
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

  return public.commission_batta_month(p_year_month);
end;
$$;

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

create or replace function public.commission_batta_list_extra()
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
      'id', extra.id,
      'employee_id', extra.employee_id,
      'employee_name', employees.full_name,
      'amount', extra.amount,
      'paid_on', extra.paid_on,
      'voucher_ref', extra.voucher_ref,
      'reason', extra.reason
    ) order by extra.paid_on desc, extra.created_at desc)
    from public.commission_extra_batta extra
    join public.employees on employees.id = extra.employee_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.commission_batta_record_extra(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee uuid;
  v_amount numeric(14, 2);
  v_paid date;
  v_reason text;
begin
  perform app_private.commission_batta_require(true);
  v_employee := (p_payload ->> 'employee_id')::uuid;
  v_amount := (p_payload ->> 'amount')::numeric;
  v_paid := (p_payload ->> 'paid_on')::date;
  v_reason := btrim(coalesce(p_payload ->> 'reason', ''));
  if v_employee is null or not exists (select 1 from public.employees where id = v_employee and status = 'active') then
    raise exception 'Choose an active employee.' using errcode = '22023';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'Enter an extra batta amount greater than zero.' using errcode = '22023';
  end if;
  if v_paid is null then
    raise exception 'Enter the paid date.' using errcode = '22023';
  end if;
  if char_length(v_reason) < 2 then
    raise exception 'Enter why the extra batta was approved.' using errcode = '22023';
  end if;

  insert into public.commission_extra_batta (employee_id, amount, paid_on, voucher_ref, reason, recorded_by)
  values (
    v_employee,
    v_amount,
    v_paid,
    nullif(btrim(coalesce(p_payload ->> 'voucher_ref', '')), ''),
    v_reason,
    auth.uid()
  );
  return public.commission_batta_list_extra();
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
      'designation', employees.designation
    ) order by employees.full_name)
    from public.employees
    where employees.status = 'active'
  ), '[]'::jsonb);
end;
$$;

-- Payroll compute includes the new earning heads.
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
  perform app_private.payroll_require('payroll.compute');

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
    earnings := line.basic + line.da + line.hra + line.travel + line.food
      + line.sales_commission + line.collection_commission + line.delivery_commission
      + line.cleaning + line.incentive + line.overtime
      + line.batta + line.milk_unloading;
    gross := greatest(earnings - line.lop, 0);

    pf_base := least(gross, policy.pf_wage_ceiling);
    if not line.pf_applicable then
      pf_base := 0;
      pf_amt := 0;
      pf_er := 0;
    else
      pf_amt := app_private.payroll_round_amount(pf_base * policy.pf_employee_rate, policy.rounding);
      pf_er := app_private.payroll_round_amount(pf_base * policy.pf_employer_rate, policy.rounding);
    end if;

    esi_base := gross;
    if not line.esi_applicable or gross > policy.esi_wage_ceiling then
      esi_base := 0;
      esi_amt := 0;
      esi_er := 0;
    else
      esi_amt := app_private.payroll_round_amount(esi_base * policy.esi_employee_rate, policy.rounding);
      esi_er := app_private.payroll_round_amount(esi_base * policy.esi_employer_rate, policy.rounding);
    end if;

    pt_amt := case when line.pt_applicable then policy.pt_amount else 0 end;
    welfare_amt := policy.welfare_amount;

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
    if line.pf_applicable and pf_amt = 0 and gross > 0 then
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

drop function if exists public.payroll_update_run_line(
  uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text
);

create or replace function public.payroll_update_run_line(
  p_line_id uuid,
  p_sales_commission numeric default null,
  p_cleaning numeric default null,
  p_incentive numeric default null,
  p_batta numeric default null,
  p_milk_unloading numeric default null,
  p_lop numeric default null,
  p_advance_request numeric default null,
  p_other_deduction numeric default null,
  p_notes text default null,
  p_collection_commission numeric default null,
  p_delivery_commission numeric default null,
  p_overtime numeric default null
)
returns public.payroll_run_lines
language plpgsql
security definer
set search_path = ''
as $$
declare
  line public.payroll_run_lines;
  run public.payroll_runs;
begin
  perform app_private.payroll_require('payroll.employees.manage');

  select * into line from public.payroll_run_lines where id = p_line_id;
  if line.id is null then
    raise exception 'run line not found' using errcode = 'P0001';
  end if;

  select * into run from public.payroll_runs where id = line.run_id;
  if run.status <> 'open' then
    raise exception 'manual amounts can only change while the run is open' using errcode = 'P0001';
  end if;

  update public.payroll_run_lines
  set
    sales_commission = coalesce(p_sales_commission, sales_commission),
    collection_commission = coalesce(p_collection_commission, collection_commission),
    delivery_commission = coalesce(p_delivery_commission, delivery_commission),
    cleaning = coalesce(p_cleaning, cleaning),
    incentive = coalesce(p_incentive, incentive),
    overtime = coalesce(p_overtime, overtime),
    batta = coalesce(p_batta, batta),
    milk_unloading = coalesce(p_milk_unloading, milk_unloading),
    lop = coalesce(p_lop, lop),
    advance_request = coalesce(p_advance_request, advance_request),
    other_deduction = coalesce(p_other_deduction, other_deduction),
    notes = coalesce(nullif(btrim(p_notes), ''), notes)
  where id = p_line_id
  returning * into line;

  return line;
end;
$$;

revoke all on function public.commission_batta_get_settings() from public, anon;
revoke all on function public.commission_batta_save_settings(jsonb) from public, anon;
revoke all on function public.commission_batta_list_shops() from public, anon;
revoke all on function public.commission_batta_save_shop_rule(jsonb) from public, anon;
revoke all on function public.commission_batta_recalculate(text) from public, anon;
revoke all on function public.commission_batta_month(text) from public, anon;
revoke all on function public.commission_batta_apply_payroll(text) from public, anon;
revoke all on function public.commission_batta_list_extra() from public, anon;
revoke all on function public.commission_batta_record_extra(jsonb) from public, anon;
revoke all on function public.commission_batta_list_employees() from public, anon;
revoke all on function public.payroll_compute_run(uuid) from public, anon;
revoke all on function public.payroll_update_run_line(
  uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, numeric, numeric, numeric
) from public, anon;

grant execute on function public.commission_batta_get_settings() to authenticated;
grant execute on function public.commission_batta_save_settings(jsonb) to authenticated;
grant execute on function public.commission_batta_list_shops() to authenticated;
grant execute on function public.commission_batta_save_shop_rule(jsonb) to authenticated;
grant execute on function public.commission_batta_recalculate(text) to authenticated;
grant execute on function public.commission_batta_month(text) to authenticated;
grant execute on function public.commission_batta_apply_payroll(text) to authenticated;
grant execute on function public.commission_batta_list_extra() to authenticated;
grant execute on function public.commission_batta_record_extra(jsonb) to authenticated;
grant execute on function public.commission_batta_list_employees() to authenticated;
grant execute on function public.payroll_compute_run(uuid) to authenticated;
grant execute on function public.payroll_update_run_line(
  uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, numeric, numeric, numeric
) to authenticated;

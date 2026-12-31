-- Owner Overview: two read-only functions.
-- Leaves get_operations_dashboard and get_operations_dashboard_period unchanged.
-- Days are Asia/Kolkata. Callers need reports.read.
-- Does not call commission_batta_month.
-- Money spent is petty cash expenses plus recurring cost payments.
-- Commission, overtime, and batta are calculated amounts, not paid spending.

create or replace function app_private.owner_overview_guard(p_from date, p_to date)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not app_private.has_permission('reports.read') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or (p_to - p_from) > 92 then
    raise exception 'period must be 1 to 93 inclusive days' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.owner_overview_guard(date, date)
  from public, anon, authenticated, service_role;

-- IST midnight for a civil day, so delivered_at and posted_at can use existing indexes.
create or replace function app_private.owner_ist_start(p_day date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (p_day::timestamp at time zone 'Asia/Kolkata');
$$;

revoke all on function app_private.owner_ist_start(date)
  from public, anon, authenticated, service_role;

create or replace function app_private.owner_money_visible()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('collections.read')
    and app_private.can_monitor_all_collections();
$$;

revoke all on function app_private.owner_money_visible()
  from public, anon, authenticated, service_role;

-- Same shop set as list_shop_collections view "all": a fully delivered order.
create or replace function app_private.owner_collection_shop_ids()
returns table (shop_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select shops.id
  from public.shops
  where app_private.can_access_collection_shop(shops.id)
    and exists (
      select 1
      from public.orders
      join public.stock_dispatch_requests
        on stock_dispatch_requests.order_id = orders.id
      where orders.shop_id = shops.id
        and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
    );
$$;

revoke all on function app_private.owner_collection_shop_ids()
  from public, anon, authenticated, service_role;

-- Route choice matches list_shop_collections: active route, visit sequence, then name.
create or replace function app_private.owner_shop_route(p_shop_id uuid)
returns table (route_id uuid, route_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select sales_routes.id, sales_routes.name
  from public.shop_sales_route_memberships
  join public.sales_routes
    on sales_routes.id = shop_sales_route_memberships.route_id
  where shop_sales_route_memberships.shop_id = p_shop_id
    and sales_routes.is_active
  order by shop_sales_route_memberships.visit_sequence, sales_routes.name
  limit 1;
$$;

revoke all on function app_private.owner_shop_route(uuid)
  from public, anon, authenticated, service_role;

-- Sundays and closed holidays are not attendance days. office_working holidays still expect punches.
create or replace function app_private.owner_attendance_expected(p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select extract(dow from p_day) <> 0
    and not exists (
      select 1
      from public.holidays
      where holidays.starts_on <= p_day
        and holidays.ends_on >= p_day
        and holidays.office_working is not true
    );
$$;

revoke all on function app_private.owner_attendance_expected(date)
  from public, anon, authenticated, service_role;

-- Most common current start, otherwise 09:00. Ties take the earlier clock.
create or replace function app_private.owner_general_shift_start()
returns time
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select employee_shifts.start_time
      from public.employee_shifts
      where employee_shifts.is_current
      group by employee_shifts.start_time
      order by count(*) desc, employee_shifts.start_time
      limit 1
    ),
    time '09:00'
  );
$$;

revoke all on function app_private.owner_general_shift_start()
  from public, anon, authenticated, service_role;

-- Present, leave, and the three missing-punch labels for one IST day.
-- A past working day with no punches is no records. Today stays not in yet.
create or replace function app_private.owner_staff_day(p_day date, p_today date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  staff_total integer;
  present integer;
  on_leave integer;
  on_leave_without_punch integer;
  punch_rows integer;
  expected boolean;
  missing integer;
begin
  select count(*)
  into staff_total
  from public.employees
  where employees.status = 'active'
    and btrim(coalesce(employees.designation, '')) <> 'Owner';

  -- Same person on Office and Godown counts once.
  select count(*)
  into punch_rows
  from (
    select 1
    from public.attendance_device_user_daily
    where attendance_device_user_daily.work_date = p_day
    group by coalesce(
      attendance_device_user_daily.employee_id::text,
      'u:' || attendance_device_user_daily.device_user_id
    )
  ) merged;

  if exists (
    select 1
    from public.attendance_device_user_daily
    where attendance_device_user_daily.work_date = p_day
      and attendance_device_user_daily.employee_id is not null
  ) then
    select count(distinct attendance_device_user_daily.employee_id)
    into present
    from public.attendance_device_user_daily
    join public.employees
      on employees.id = attendance_device_user_daily.employee_id
    where attendance_device_user_daily.work_date = p_day
      and employees.status = 'active'
      and btrim(coalesce(employees.designation, '')) <> 'Owner';
  else
    select count(distinct attendance_device_user_daily.device_user_id)
    into present
    from public.attendance_device_user_daily
    where attendance_device_user_daily.work_date = p_day;
  end if;
  present := coalesce(present, 0);

  select count(distinct leave_applications.employee_id)
  into on_leave
  from public.leave_applications
  join public.employees on employees.id = leave_applications.employee_id
  where leave_applications.status = 'approved'
    and leave_applications.from_date <= p_day
    and leave_applications.to_date >= p_day
    and employees.status = 'active'
    and btrim(coalesce(employees.designation, '')) <> 'Owner';
  on_leave := coalesce(on_leave, 0);

  select count(distinct leave_applications.employee_id)
  into on_leave_without_punch
  from public.leave_applications
  join public.employees on employees.id = leave_applications.employee_id
  where leave_applications.status = 'approved'
    and leave_applications.from_date <= p_day
    and leave_applications.to_date >= p_day
    and employees.status = 'active'
    and btrim(coalesce(employees.designation, '')) <> 'Owner'
    and not exists (
      select 1
      from public.attendance_device_user_daily
      where attendance_device_user_daily.employee_id = employees.id
        and attendance_device_user_daily.work_date = p_day
    );
  on_leave_without_punch := coalesce(on_leave_without_punch, 0);

  expected := app_private.owner_attendance_expected(p_day);
  missing := case
    when not expected then 0
    else greatest(staff_total - present - on_leave_without_punch, 0)
  end;

  return pg_catalog.jsonb_build_object(
    'day', p_day,
    'off', not expected,
    'present', present,
    'on_leave', on_leave,
    'staff', staff_total,
    'no_punch', case
      when not expected then 0
      when punch_rows = 0 and p_day <> p_today then 0
      when p_day = p_today then 0
      else missing
    end,
    'not_in_yet', case
      when expected and p_day = p_today and not (punch_rows = 0 and p_day <> p_today) then missing
      else 0
    end,
    'no_records', case
      when expected and punch_rows = 0 and p_day <> p_today then staff_total
      else 0
    end
  );
end;
$$;

revoke all on function app_private.owner_staff_day(date, date)
  from public, anon, authenticated, service_role;

create or replace function public.get_owner_overview(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span integer;
  prev_from date;
  prev_to date;
  chart_from date;
  today date := (pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()))::date;
  range_start timestamptz;
  range_end timestamptz;
  prev_start timestamptz;
  prev_end timestamptz;
  chart_start timestamptz;
  dual_write boolean;
  money jsonb := pg_catalog.jsonb_build_object('visible', false);
  orders jsonb := pg_catalog.jsonb_build_object('visible', false);
  delivery jsonb := pg_catalog.jsonb_build_object('visible', false);
  stock jsonb := pg_catalog.jsonb_build_object('visible', false);
  staff jsonb := pg_catalog.jsonb_build_object('visible', false);
  vehicles jsonb := pg_catalog.jsonb_build_object('visible', false);
  attention jsonb := '[]'::jsonb;
  delivered numeric;
  delivered_prev numeric;
  missing_price integer := 0;
  missing_price_prev integer := 0;
  priced_count integer;
  collected numeric;
  collected_prev numeric;
  yet numeric;
  yet_shops integer;
  on_hand integer;
  free_cases integer;
  present integer;
  staff_total integer;
  on_leave integer;
  no_punch integer;
  not_in_yet integer;
  before_shift boolean := false;
  staff_day jsonb;
  spent numeric := 0;
  spend_visible boolean;
begin
  perform app_private.owner_overview_guard(p_from, p_to);

  span := (p_to - p_from) + 1;
  prev_to := p_from - 1;
  prev_from := prev_to - (span - 1);
  chart_from := case when span = 1 then p_to - 6 else p_from end;
  range_start := app_private.owner_ist_start(p_from);
  range_end := app_private.owner_ist_start(p_to + 1);
  prev_start := app_private.owner_ist_start(prev_from);
  prev_end := app_private.owner_ist_start(prev_to + 1);
  chart_start := app_private.owner_ist_start(chart_from);
  dual_write := app_private.stock_lots_dual_write_enabled();

  if app_private.owner_money_visible() then
    with period_dispatches as materialized (
      select
        stock_dispatch_requests.id,
        app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) as amount
      from public.stock_dispatch_requests
      where stock_dispatch_requests.delivered_at >= range_start
        and stock_dispatch_requests.delivered_at < range_end
        and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
        and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
    )
    select
      coalesce(sum(period_dispatches.amount) filter (where period_dispatches.amount is not null), 0),
      count(*) filter (where period_dispatches.amount is null),
      count(*) filter (where period_dispatches.amount is not null)
    into delivered, missing_price, priced_count
    from period_dispatches;

    with prev_dispatches as materialized (
      select app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) as amount
      from public.stock_dispatch_requests
      where stock_dispatch_requests.delivered_at >= prev_start
        and stock_dispatch_requests.delivered_at < prev_end
        and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
        and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
    )
    select
      coalesce(sum(prev_dispatches.amount) filter (where prev_dispatches.amount is not null), 0),
      count(*) filter (where prev_dispatches.amount is null)
    into delivered_prev, missing_price_prev
    from prev_dispatches;

    select coalesce(sum(shop_payment_receipts.amount), 0)
    into collected
    from public.shop_payment_receipts
    where shop_payment_receipts.received_on >= p_from
      and shop_payment_receipts.received_on <= p_to;

    select coalesce(sum(shop_payment_receipts.amount), 0)
    into collected_prev
    from public.shop_payment_receipts
    where shop_payment_receipts.received_on >= prev_from
      and shop_payment_receipts.received_on <= prev_to;

    -- One snapshot per Collection-board shop, not per shop in the master.
    with board as materialized (
      select app_private.shop_collection_snapshot(owner_collection_shop_ids.shop_id) as snapshot
      from app_private.owner_collection_shop_ids()
    )
    select
      coalesce(sum((board.snapshot ->> 'yet_to_collect')::numeric), 0),
      count(*) filter (
        where coalesce((board.snapshot ->> 'yet_to_collect')::numeric, 0) > 0
      )
    into yet, yet_shops
    from board;

    money := pg_catalog.jsonb_build_object(
      'visible', true,
      'delivered_value', delivered,
      'delivered_value_previous', delivered_prev,
      'deliveries_without_price', missing_price,
      'deliveries_without_price_previous', missing_price_prev,
      'priced_deliveries', priced_count,
      'collected', collected,
      'collected_previous', collected_prev,
      'yet_to_collect', yet,
      'shops_owing', yet_shops,
      'chart_from', chart_from,
      'chart_says_seven_days', span = 1,
      'chart', (
        with days as (
          select generate_series(chart_from, p_to, interval '1 day')::date as day
        ),
        delivered_day as (
          select
            (pg_catalog.timezone('Asia/Kolkata', stock_dispatch_requests.delivered_at))::date as day,
            coalesce(sum(app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id))
              filter (
                where app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is not null
              ), 0) as amount
          from public.stock_dispatch_requests
          where stock_dispatch_requests.delivered_at >= chart_start
            and stock_dispatch_requests.delivered_at < range_end
            and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
            and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
          group by 1
        ),
        collected_day as (
          select
            shop_payment_receipts.received_on as day,
            coalesce(sum(shop_payment_receipts.amount), 0) as amount
          from public.shop_payment_receipts
          where shop_payment_receipts.received_on >= chart_from
            and shop_payment_receipts.received_on <= p_to
          group by 1
        ),
        running as (
          select
            days.day,
            sum(coalesce(delivered_day.amount, 0)) over (order by days.day) as delivered,
            sum(coalesce(collected_day.amount, 0)) over (order by days.day) as collected
          from days
          left join delivered_day on delivered_day.day = days.day
          left join collected_day on collected_day.day = days.day
        )
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'day', running.day,
              'delivered', running.delivered,
              'collected', running.collected
            )
            order by running.day
          ),
          '[]'::jsonb
        )
        from running
      )
    );
  end if;

  if app_private.report_can_view_orders() then
    orders := pg_catalog.jsonb_build_object(
      'visible', true,
      'steps', (
        with open_orders as materialized (
          select orders.id, orders.status
          from public.orders
          where orders.status in ('submitted', 'held', 'verified')
            and app_private.can_work_at_branch(orders.branch_id)
            and not exists (
              select 1
              from public.stock_dispatch_requests
              where stock_dispatch_requests.order_id = orders.id
                and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
            )
            and not exists (
              select 1
              from public.stock_dispatch_requests
              where stock_dispatch_requests.order_id = orders.id
                and stock_dispatch_requests.status = 'exception'
            )
        ),
        ranked as (
          select
            open_orders.id,
            case
              when open_orders.status in ('submitted', 'held') then 1
              -- Least advanced open shipment wins when an order has more than one.
              when exists (
                select 1
                from public.stock_dispatch_requests
                where stock_dispatch_requests.order_id = open_orders.id
                  and stock_dispatch_requests.status = 'preparing'
              ) then 5
              when exists (
                select 1
                from public.stock_dispatch_requests
                where stock_dispatch_requests.order_id = open_orders.id
                  and stock_dispatch_requests.status in ('dispatched', 'in_transit')
              ) then 6
              when exists (
                select 1
                from public.stock_picking_requests
                where stock_picking_requests.order_id = open_orders.id
                  and stock_picking_requests.status = 'ready_for_dispatch'
              )
              and not exists (
                select 1
                from public.stock_dispatch_requests
                where stock_dispatch_requests.order_id = open_orders.id
                  and stock_dispatch_requests.status <> 'cancelled'
              ) then 4
              when exists (
                select 1
                from public.stock_picking_requests
                where stock_picking_requests.order_id = open_orders.id
                  and stock_picking_requests.status in (
                    'pending_allocation', 'allocated', 'picking', 'picked', 'blocked'
                  )
              ) then 3
              else 2
            end as step
          from open_orders
        )
        select pg_catalog.jsonb_build_object(
          'to_verify', count(*) filter (where ranked.step = 1),
          'to_pack', count(*) filter (where ranked.step = 2),
          'packing', count(*) filter (where ranked.step = 3),
          'ready', count(*) filter (where ranked.step = 4),
          'loading', count(*) filter (where ranked.step = 5),
          'on_the_road', count(*) filter (where ranked.step = 6),
          'open', count(*)
        )
        from ranked
      )
    );
  end if;

  if app_private.report_can_view_dispatch() then
    delivery := (
      with outcomes as materialized (
        select
          stock_dispatch_requests.delivery_outcome,
          orders.submitted_at,
          stock_dispatch_requests.delivered_at
        from public.stock_dispatch_requests
        join public.orders on orders.id = stock_dispatch_requests.order_id
        where stock_dispatch_requests.delivery_outcome in ('delivered', 'partial', 'failed')
          and coalesce(
            stock_dispatch_requests.delivered_at,
            stock_dispatch_requests.attempted_at,
            stock_dispatch_requests.exception_at
          ) >= range_start
          and coalesce(
            stock_dispatch_requests.delivered_at,
            stock_dispatch_requests.attempted_at,
            stock_dispatch_requests.exception_at
          ) < range_end
          and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
      )
      select pg_catalog.jsonb_build_object(
        'visible', true,
        'delivered_count', count(*) filter (where outcomes.delivery_outcome = 'delivered'),
        'outcome_count', count(*),
        'full_rate', case
          when count(*) = 0 then null
          else round(
            count(*) filter (where outcomes.delivery_outcome = 'delivered')::numeric
              / count(*),
            4
          )
        end,
        'full_rate_reason', case
          when count(*) = 0 then 'No delivery outcome in this period.'
          else null
        end,
        'avg_days', (
          select round(
            avg(
              extract(epoch from (outcomes.delivered_at - outcomes.submitted_at)) / 86400.0
            )::numeric,
            1
          )
          from outcomes
          where outcomes.delivery_outcome = 'delivered'
            and outcomes.submitted_at is not null
            and outcomes.delivered_at is not null
        )
      )
      from outcomes
    );
  end if;

  if app_private.has_permission('vehicles.view') then
    vehicles := pg_catalog.jsonb_build_object(
      'visible', true,
      'out', (
        select count(distinct route_day_crew.vehicle_id)
        from public.route_day_crew
        join public.vehicles on vehicles.id = route_day_crew.vehicle_id
        where route_day_crew.delivery_date = today
          and route_day_crew.vehicle_id is not null
          and app_private.can_work_at_branch(vehicles.branch_id)
      ),
      'active', (
        select count(*)
        from public.vehicles
        where vehicles.is_active
          and app_private.can_work_at_branch(vehicles.branch_id)
      )
    );
  end if;

  if app_private.report_can_view_inventory() then
    select coalesce(sum(stock_balances.quantity), 0)
    into on_hand
    from public.stock_balances
    join public.crates on crates.id = stock_balances.crate_id
    join public.zones on zones.id = crates.zone_id
    where app_private.can_work_at_branch(zones.branch_id);

    if dual_write then
      select coalesce(
        sum(app_private.picking_available_cases(stock_lot_balances.lot_id, stock_lot_balances.crate_id)),
        0
      )
      into free_cases
      from public.stock_lot_balances
      join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
      join public.crates on crates.id = stock_lot_balances.crate_id
      join public.zones on zones.id = crates.zone_id
      where stock_lots.status = 'available'
        and app_private.can_work_at_branch(zones.branch_id);
    else
      free_cases := null;
    end if;

    stock := pg_catalog.jsonb_build_object(
      'visible', true,
      'on_hand', on_hand,
      'free', free_cases,
      'free_available', dual_write,
      'planned_capacity', 1200,
      'godowns', (
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'branch_id', godown.id,
              'code', godown.code,
              'name', godown.name,
              'on_hand', godown.on_hand,
              'free', godown.free,
              'reserved', godown.reserved,
              'on_hold', godown.on_hold,
              'not_sellable', case
                when godown.free is null then null
                else godown.on_hand - godown.free - godown.reserved - godown.on_hold
              end,
              'planned_capacity', 1200
            )
            order by godown.code
          ),
          '[]'::jsonb
        )
        from (
          select
            branches.id,
            branches.code,
            branches.name,
            coalesce((
              select sum(stock_balances.quantity)
              from public.stock_balances
              join public.crates on crates.id = stock_balances.crate_id
              join public.zones on zones.id = crates.zone_id
              where zones.branch_id = branches.id
            ), 0) as on_hand,
            case
              when dual_write then coalesce((
                select sum(
                  app_private.picking_available_cases(
                    stock_lot_balances.lot_id,
                    stock_lot_balances.crate_id
                  )
                )
                from public.stock_lot_balances
                join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
                join public.crates on crates.id = stock_lot_balances.crate_id
                join public.zones on zones.id = crates.zone_id
                where zones.branch_id = branches.id
                  and stock_lots.status = 'available'
              ), 0)
              else null
            end as free,
            coalesce((
              select sum(stock_reservations.reserved_cases)
              from public.stock_reservations
              where stock_reservations.branch_id = branches.id
                and stock_reservations.status = 'active'
            ), 0) as reserved,
            coalesce((
              select sum(least(held.cases, stock_balances.quantity))
              from (
                select
                  damage_stock_holds.crate_id,
                  damage_stock_holds.product_id,
                  sum(damage_stock_holds.quantity_cases) as cases
                from public.damage_stock_holds
                where damage_stock_holds.status = 'active'
                group by damage_stock_holds.crate_id, damage_stock_holds.product_id
              ) held
              join public.stock_balances
                on stock_balances.crate_id = held.crate_id
               and stock_balances.product_id = held.product_id
              join public.crates on crates.id = held.crate_id
              join public.zones on zones.id = crates.zone_id
              where zones.branch_id = branches.id
                and stock_balances.quantity > 0
            ), 0) as on_hold
          from public.branches
          where branches.is_active
            and app_private.can_work_at_branch(branches.id)
        ) godown
      )
    );
  end if;

  if app_private.has_permission('attendance.read') then
    staff_day := app_private.owner_staff_day(today, today);
    present := (staff_day ->> 'present')::integer;
    staff_total := (staff_day ->> 'staff')::integer;
    on_leave := (staff_day ->> 'on_leave')::integer;
    no_punch := (staff_day ->> 'no_punch')::integer;
    not_in_yet := (staff_day ->> 'not_in_yet')::integer;
    -- Lead sentence stays quiet until the general shift start on a working day.
    before_shift := app_private.owner_attendance_expected(today)
      and (pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()))::time
        < app_private.owner_general_shift_start();

    staff := pg_catalog.jsonb_build_object(
      'visible', true,
      'present', present,
      'staff', staff_total,
      'on_leave', on_leave,
      'no_punch', no_punch,
      'not_in_yet', not_in_yet,
      'before_shift', before_shift
    );
  end if;

  -- Paid spending only: petty cash expenses and recurring cost payments.
  spend_visible := app_private.petty_cash_can_read()
    or app_private.recurring_costs_can_read();

  if app_private.petty_cash_can_read() then
    spent := spent + coalesce((
      select sum(petty_cash_entries.amount)
      from public.petty_cash_entries
      where petty_cash_entries.entry_kind = 'expense'
        and petty_cash_entries.entry_date >= p_from
        and petty_cash_entries.entry_date <= p_to
    ), 0);
  end if;
  if app_private.recurring_costs_can_read() then
    spent := spent + coalesce((
      select sum(recurring_cost_payments.amount)
      from public.recurring_cost_payments
      where recurring_cost_payments.paid_on >= p_from
        and recurring_cost_payments.paid_on <= p_to
    ), 0);
  end if;
  attention := (
    with items as (
      select
        1 as rank,
        'expired'::text as key,
        'Expired cases on hand'::text as label,
        'Take off the racks'::text as detail,
        '/inventory/lots'::text as href,
        coalesce((
          select sum(stock_lot_balances.quantity)
          from public.stock_lot_balances
          join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
          where stock_lot_balances.quantity > 0
            and stock_lots.expiry_date is not null
            and stock_lots.expiry_date < today
            and app_private.can_work_at_branch(stock_lots.branch_id)
        ), 0)::integer as count
      where app_private.report_can_view_inventory()
      union all
      select
        2,
        'failed',
        'Failed deliveries',
        'Open the delivery run',
        '/delivery-runs',
        count(*)::integer
      from public.stock_dispatch_requests
      where stock_dispatch_requests.status = 'exception'
        and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
        and app_private.report_can_view_dispatch()
      union all
      select
        3,
        'to_pack',
        'Orders waiting to be packed',
        'Verified, nothing reserved',
        '/orders',
        coalesce((orders -> 'steps' ->> 'to_pack')::integer, 0)
      where app_private.report_can_view_orders()
      union all
      select
        4,
        'packing_blocked',
        'Packing blocked',
        'Open packing exceptions',
        '/picking/exceptions',
        count(*)::integer
      from public.stock_picking_requests
      where stock_picking_requests.status = 'blocked'
        and app_private.can_work_at_branch(stock_picking_requests.branch_id)
        and app_private.report_can_view_orders()
      union all
      select
        5,
        'damage',
        'Damage reports to verify',
        'Cases are held back from sale',
        '/damage/verification',
        count(*)::integer
      from public.damage_reports
      where damage_reports.status = 'submitted'
        and app_private.can_work_at_branch(damage_reports.godown_id)
        and app_private.has_permission('damage.read')
      union all
      select
        6,
        'no_proof',
        'Deliveries without proof',
        'On the road now',
        '/delivery-runs',
        count(*)::integer
      from public.stock_dispatch_requests
      where stock_dispatch_requests.status in ('dispatched', 'in_transit')
        and stock_dispatch_requests.stock_consumed
        and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
        and app_private.report_can_view_dispatch()
      union all
      select
        7,
        'no_price',
        'Deliveries with no price',
        'Left out of delivered value',
        '/collections',
        coalesce(missing_price, 0)
      where app_private.owner_money_visible()
      union all
      select
        8,
        'receipts',
        'Receipts to finish',
        'Stock is not added until posted',
        '/receiving?panel=verification',
        count(*)::integer
      from public.stock_receipts
      where stock_receipts.status in ('draft', 'submitted', 'held')
        and app_private.can_work_at_branch(stock_receipts.godown_id)
        and (
          app_private.has_permission('receiving.execute')
          or app_private.has_permission('receiving.verify')
          or app_private.has_permission('operations.monitor')
        )
      union all
      select
        9,
        'purchases',
        'Purchase requests',
        'Waiting for a decision',
        '/purchasing/approvals',
        count(*)::integer
      from public.pc_tickets
      where pc_tickets.status in ('submitted', 'under_review', 'on_hold')
        and app_private.has_permission('purchasing.approve')
      union all
      select
        10,
        'leave',
        'Leave to approve',
        'Waiting for a decision',
        '/alm/leave',
        count(*)::integer
      from public.leave_applications
      where leave_applications.status = 'pending'
        and (
          app_private.has_permission('leave.approve')
          or app_private.has_permission('leave.manage')
        )
      union all
      select
        11,
        'selfies',
        'Selfies to approve',
        'Delivery attendance',
        '/alm/attendance-verification',
        count(*)::integer
      from public.delivery_attendance_marks
      where delivery_attendance_marks.status = 'pending'
        and app_private.has_permission('attendance.verify')
    )
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'key', items.key,
          'label', items.label,
          'detail', items.detail,
          'href', items.href,
          'count', items.count
        )
        order by items.rank
      ),
      '[]'::jsonb
    )
    from items
    where items.count > 0
  );

  return pg_catalog.jsonb_build_object(
    'timezone', 'Asia/Kolkata',
    'from', p_from,
    'to', p_to,
    'previous_from', prev_from,
    'previous_to', prev_to,
    'money', money,
    'orders', orders,
    'delivery', delivery,
    'vehicles', vehicles,
    'stock', stock,
    'staff', staff,
    'spent', case
      when spend_visible then pg_catalog.jsonb_build_object(
        'visible', true,
        'amount', spent,
        'note', 'Without staff pay'
      )
      else pg_catalog.jsonb_build_object('visible', false)
    end,
    'attention', attention
  );
end;
$$;

revoke all on function public.get_owner_overview(date, date)
  from public, anon, service_role;
grant execute on function public.get_owner_overview(date, date) to authenticated;

create or replace function public.get_owner_overview_detail(
  p_tab text,
  p_from date,
  p_to date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  tab text := lower(btrim(coalesce(p_tab, '')));
  span integer;
  today date := (pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()))::date;
  range_start timestamptz;
  range_end timestamptz;
  chart_from date;
  month_key text := pg_catalog.to_char(
    (pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()))::date,
    'YYYY-MM'
  );
begin
  perform app_private.owner_overview_guard(p_from, p_to);
  if tab not in ('money', 'godown', 'staff', 'records') then
    raise exception 'tab must be money, godown, staff, or records' using errcode = '22023';
  end if;

  span := (p_to - p_from) + 1;
  range_start := app_private.owner_ist_start(p_from);
  range_end := app_private.owner_ist_start(p_to + 1);
  chart_from := case when span = 1 then p_to - 6 else p_from end;

  if tab = 'money' then
    return pg_catalog.jsonb_build_object(
      'tab', tab,
      'shops_visible', app_private.owner_money_visible(),
      'shops', case
        when app_private.owner_money_visible() then (
          with board as materialized (
            select
              shops.name,
              (app_private.shop_collection_snapshot(shops.id) ->> 'yet_to_collect')::numeric as yet
            from app_private.owner_collection_shop_ids()
            join public.shops on shops.id = owner_collection_shop_ids.shop_id
          ),
          owing as (
            select board.name, board.yet
            from board
            where board.yet > 0
            order by board.yet desc, board.name
          )
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object('name', top_shops.name, 'amount', top_shops.yet)
              order by top_shops.yet desc, top_shops.name
            ),
            '[]'::jsonb
          )
          from (
            select owing.name, owing.yet
            from owing
            limit 4
          ) top_shops
        )
        else null
      end,
      'shops_other', case
        when app_private.owner_money_visible() then (
          with board as materialized (
            select
              (app_private.shop_collection_snapshot(shops.id) ->> 'yet_to_collect')::numeric as yet
            from app_private.owner_collection_shop_ids()
            join public.shops on shops.id = owner_collection_shop_ids.shop_id
          )
          select coalesce(sum(rest.yet), 0)
          from (
            select board.yet
            from board
            where board.yet > 0
            order by board.yet desc
            offset 4
          ) rest
        )
        else null
      end,
      'routes_visible', app_private.owner_money_visible(),
      'routes', case
        when app_private.owner_money_visible() then (
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'name', coalesce(grouped.route_name, 'No route'),
                'amount', grouped.amount
              )
              order by grouped.amount desc
            ),
            '[]'::jsonb
          )
          from (
            select
              route.route_name,
              sum(app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id)) as amount
            from public.stock_dispatch_requests
            join public.orders on orders.id = stock_dispatch_requests.order_id
            left join lateral app_private.owner_shop_route(orders.shop_id) as route on true
            where stock_dispatch_requests.delivered_at >= range_start
              and stock_dispatch_requests.delivered_at < range_end
              and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
              and app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is not null
              and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
            group by route.route_name
          ) grouped
        )
        else null
      end,
      'items_visible', app_private.report_can_view_dispatch(),
      'items', case
        when app_private.report_can_view_dispatch() then (
          with sold as (
            select
              coalesce(products.name, 'Item') as name,
              sum(stock_dispatch_outcome_lines.delivered_cases) as cases
            from public.stock_dispatch_outcome_lines
            join public.stock_dispatch_requests
              on stock_dispatch_requests.id = stock_dispatch_outcome_lines.dispatch_id
            left join public.products
              on products.id = stock_dispatch_outcome_lines.product_id
            where stock_dispatch_requests.delivered_at >= range_start
              and stock_dispatch_requests.delivered_at < range_end
              and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
              and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
            group by 1
          ),
          ranked as (
            select
              sold.name,
              sold.cases,
              row_number() over (order by sold.cases desc, sold.name) as n
            from sold
          )
          select pg_catalog.jsonb_build_object(
            'top', coalesce((
              select pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object('name', ranked.name, 'cases', ranked.cases)
                order by ranked.cases desc, ranked.name
              )
              from ranked
              where ranked.n <= 5
            ), '[]'::jsonb),
            'other', coalesce((select sum(ranked.cases) from ranked where ranked.n > 5), 0)
          )
        )
        else null
      end,
      'spend_visible',
        app_private.petty_cash_can_read()
        or app_private.recurring_costs_can_read(),
      'spend', (
        with rows as (
          select
            coalesce(petty_cash_categories.name, petty_cash_entries.category_other, 'Petty cash') as name,
            petty_cash_entries.amount
          from public.petty_cash_entries
          left join public.petty_cash_categories
            on petty_cash_categories.id = petty_cash_entries.category_id
          where app_private.petty_cash_can_read()
            and petty_cash_entries.entry_kind = 'expense'
            and petty_cash_entries.entry_date >= p_from
            and petty_cash_entries.entry_date <= p_to
          union all
          select 'Recurring costs', recurring_cost_payments.amount
          from public.recurring_cost_payments
          where app_private.recurring_costs_can_read()
            and recurring_cost_payments.paid_on >= p_from
            and recurring_cost_payments.paid_on <= p_to
        )
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object('name', grouped.name, 'amount', grouped.amount)
            order by grouped.amount desc
          ),
          '[]'::jsonb
        )
        from (
          select rows.name, sum(rows.amount) as amount
          from rows
          group by rows.name
        ) grouped
      ),
      -- Calculated commission is not a payment, so these stay empty.
      'negative_commission', null,
      'commission_calculated_at', null
    );
  end if;

  if tab = 'godown' then
    return pg_catalog.jsonb_build_object(
      'tab', tab,
      'expiry_visible', app_private.report_can_view_inventory(),
      'expiry', case
        when app_private.report_can_view_inventory() then (
          select pg_catalog.jsonb_build_object(
            'expired', coalesce(sum(stock_lot_balances.quantity) filter (
              where stock_lots.expiry_date < today
            ), 0),
            'within_30', coalesce(sum(stock_lot_balances.quantity) filter (
              where stock_lots.expiry_date >= today
                and stock_lots.expiry_date <= today + 30
            ), 0),
            'days_31_60', coalesce(sum(stock_lot_balances.quantity) filter (
              where stock_lots.expiry_date > today + 30
                and stock_lots.expiry_date <= today + 60
            ), 0),
            'days_61_90', coalesce(sum(stock_lot_balances.quantity) filter (
              where stock_lots.expiry_date > today + 60
                and stock_lots.expiry_date <= today + 90
            ), 0),
            'over_90', coalesce(sum(stock_lot_balances.quantity) filter (
              where stock_lots.expiry_date > today + 90
            ), 0),
            'no_date', coalesce(sum(stock_lot_balances.quantity) filter (
              where stock_lots.expiry_date is null
            ), 0),
            'lot_on_hand', coalesce(sum(stock_lot_balances.quantity), 0)
          )
          from public.stock_lot_balances
          join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
          where stock_lot_balances.quantity > 0
            and app_private.can_work_at_branch(stock_lots.branch_id)
        )
        else null
      end,
      'flow_visible', app_private.report_can_view_inventory(),
      'flow_grouped', span = 30,
      'flow_says_seven_days', span = 1,
      'flow', case
        when app_private.report_can_view_inventory() then (
          with days as (
            select generate_series(chart_from, p_to, interval '1 day')::date as day
          ),
          moves as (
            select
              (pg_catalog.timezone('Asia/Kolkata', stock_transactions.posted_at))::date as day,
              stock_transactions.transaction_type,
              sum(stock_transactions.quantity) as cases
            from public.stock_transactions
            where stock_transactions.transaction_type in ('RECEIPT', 'DISPATCH')
              and stock_transactions.posted_at >= app_private.owner_ist_start(chart_from)
              and stock_transactions.posted_at < range_end
              and (
                exists (
                  select 1
                  from public.crates
                  join public.zones on zones.id = crates.zone_id
                  where crates.id = coalesce(
                    stock_transactions.destination_crate_id,
                    stock_transactions.source_crate_id
                  )
                    and app_private.can_work_at_branch(zones.branch_id)
                )
                or exists (
                  select 1
                  from public.stock_dispatch_requests
                  where stock_dispatch_requests.id = stock_transactions.dispatch_request_id
                    and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
                )
              )
            group by 1, 2
          ),
          daily as (
            select
              days.day,
              coalesce(sum(moves.cases) filter (where moves.transaction_type = 'RECEIPT'), 0) as received,
              coalesce(sum(moves.cases) filter (where moves.transaction_type = 'DISPATCH'), 0) as dispatched
            from days
            left join moves on moves.day = days.day
            group by days.day
          )
          select case
            when span = 30 then (
              select coalesce(
                pg_catalog.jsonb_agg(
                  pg_catalog.jsonb_build_object(
                    'label', grouped.label,
                    'received', grouped.received,
                    'dispatched', grouped.dispatched
                  )
                  order by grouped.bucket
                ),
                '[]'::jsonb
              )
              from (
                select
                  ((daily.day - chart_from) / 6) as bucket,
                  min(daily.day)::text || ' to ' || max(daily.day)::text as label,
                  sum(daily.received) as received,
                  sum(daily.dispatched) as dispatched
                from daily
                group by 1
              ) grouped
            )
            else (
              select coalesce(
                pg_catalog.jsonb_agg(
                  pg_catalog.jsonb_build_object(
                    'label', daily.day,
                    'received', daily.received,
                    'dispatched', daily.dispatched
                  )
                  order by daily.day
                ),
                '[]'::jsonb
              )
              from daily
            )
          end
        )
        else null
      end,
      'damage_visible', app_private.has_permission('damage.read'),
      'damage', case
        when app_private.has_permission('damage.read') then (
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'scenario', grouped.scenario,
                'cases', grouped.cases
              )
              order by grouped.cases desc
            ),
            '[]'::jsonb
          )
          from (
            select
              damage_reports.scenario,
              sum(damage_report_lines.quantity_cases) as cases
            from public.damage_reports
            join public.damage_report_lines
              on damage_report_lines.damage_report_id = damage_reports.id
            where damage_reports.status = 'verified'
              and damage_reports.verified_at >= range_start
              and damage_reports.verified_at < range_end
              and app_private.can_work_at_branch(damage_reports.godown_id)
            group by damage_reports.scenario
          ) grouped
        )
        else null
      end,
      'held_cases', case
        when app_private.has_permission('damage.read') then (
          select coalesce(sum(damage_stock_holds.quantity_cases), 0)
          from public.damage_stock_holds
          join public.damage_reports
            on damage_reports.id = damage_stock_holds.damage_report_id
          where damage_stock_holds.status in ('active', 'transferred')
            and app_private.can_work_at_branch(damage_reports.godown_id)
        )
        else null
      end,
      'quarantine_cases', case
        when app_private.has_permission('damage.read') then (
          select coalesce(sum(damage_stock_holds.quantity_cases), 0)
          from public.damage_stock_holds
          join public.damage_reports
            on damage_reports.id = damage_stock_holds.damage_report_id
          join public.crates on crates.id = damage_stock_holds.crate_id
          where damage_stock_holds.status in ('active', 'transferred')
            and crates.location_role = 'quarantine'
            and app_private.can_work_at_branch(damage_reports.godown_id)
        )
        else null
      end
    );
  end if;

  if tab = 'staff' then
    return pg_catalog.jsonb_build_object(
      'tab', tab,
      'attendance_visible', app_private.has_permission('attendance.read'),
      'attendance_says_seven_days', span = 1,
      'attendance', case
        when app_private.has_permission('attendance.read') then (
          with days as (
            select generate_series(chart_from, p_to, interval '1 day')::date as day
          )
          select coalesce(
            pg_catalog.jsonb_agg(
              app_private.owner_staff_day(days.day, today) - 'staff'
              order by days.day
            ),
            '[]'::jsonb
          )
          from days
        )
        else null
      end,
      'payroll_visible', app_private.has_permission('payroll.access'),
      'payroll', case
        when app_private.has_permission('payroll.access') then (
          select pg_catalog.jsonb_build_object(
            'year_month', month_key,
            'status', case
              when count(distinct month_runs.status) = 1 then min(month_runs.status)
              else 'mixed'
            end,
            'employee_count', coalesce(sum(month_runs.employee_count), 0),
            'net_total', coalesce(sum(month_runs.net_total), 0),
            'commission_total', case
              when app_private.has_permission('commission_batta.read')
                or app_private.has_permission('commission_batta.manage')
              then coalesce((
                select sum(commission_batta_entries.payable_amount)
                from public.commission_batta_entries
                where commission_batta_entries.year_month = month_key
                  and commission_batta_entries.entry_type in ('sales', 'collection', 'delivery')
              ), 0)
              else null
            end,
            'overtime_total', case
              when app_private.has_permission('commission_batta.read')
                or app_private.has_permission('commission_batta.manage')
              then coalesce((
                select sum(commission_batta_entries.payable_amount)
                from public.commission_batta_entries
                where commission_batta_entries.year_month = month_key
                  and commission_batta_entries.entry_type = 'overtime'
              ), 0)
              else null
            end,
            'batta_earned', case
              when app_private.has_permission('commission_batta.read')
                or app_private.has_permission('commission_batta.manage')
              then coalesce((
                select sum(commission_batta_entries.payable_amount)
                from public.commission_batta_entries
                where commission_batta_entries.year_month = month_key
                  and commission_batta_entries.entry_type = 'batta'
              ), 0)
              else null
            end,
            'batta_on_payroll', coalesce((
              select sum(payroll_run_lines.batta)
              from public.payroll_run_lines
              where payroll_run_lines.run_id in (
                select payroll_runs.id
                from public.payroll_runs
                join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
                where payroll_periods.year_month = month_key
              )
            ), 0),
            'batta_not_added', (
              (
                app_private.has_permission('commission_batta.read')
                or app_private.has_permission('commission_batta.manage')
              )
              and exists (
                select 1
                from public.commission_batta_entries
                where commission_batta_entries.year_month = month_key
                  and commission_batta_entries.entry_type = 'batta'
                  and commission_batta_entries.payable_amount <> 0
              )
              and not exists (
                select 1
                from public.payroll_run_lines
                where payroll_run_lines.run_id in (
                  select payroll_runs.id
                  from public.payroll_runs
                  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
                  where payroll_periods.year_month = month_key
                )
                  and payroll_run_lines.batta <> 0
              )
            ),
            'run_count', count(*)
          )
          from (
            select payroll_runs.id, payroll_runs.status, payroll_runs.employee_count, payroll_runs.net_total
            from public.payroll_runs
            join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
            where payroll_periods.year_month = month_key
          ) month_runs
          having count(*) > 0
        )
        else null
      end
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'tab', 'records',
    'expiry_rules', (
      select pg_catalog.jsonb_build_object(
        'with_rule', count(*) filter (
          where products.expiry_policy is not null
            and btrim(products.expiry_policy) <> ''
        ),
        'total', count(*)
      )
      from public.products
      where products.is_active
    ),
    'prices_visible',
      app_private.has_permission('products.price.read')
      or app_private.has_permission('products.price.manage'),
    'prices', case
      when app_private.has_permission('products.price.read')
        or app_private.has_permission('products.price.manage')
      then (
        select pg_catalog.jsonb_build_object(
          'with_price', count(distinct product_selling_prices.product_id),
          'total', (select count(*) from public.products where products.is_active)
        )
        from public.product_selling_prices
        where product_selling_prices.is_active
          and product_selling_prices.effective_from <= today
          and (
            product_selling_prices.effective_to is null
            or product_selling_prices.effective_to >= today
          )
      )
      else null
    end,
    'counts_visible', true,
    'counts', (
      select pg_catalog.jsonb_build_object(
        'counted', count(distinct stock_verifications.godown_id),
        'godowns', (
          select count(*)
          from public.branches
          where branches.is_active
            and app_private.can_work_at_branch(branches.id)
        )
      )
      from public.stock_verifications
      where stock_verifications.business_date = today
        and stock_verifications.status = 'closed'
        and app_private.can_work_at_branch(stock_verifications.godown_id)
    )
  );
end;
$$;

revoke all on function public.get_owner_overview_detail(text, date, date)
  from public, anon, service_role;
grant execute on function public.get_owner_overview_detail(text, date, date)
  to authenticated;

comment on function public.get_owner_overview(date, date) is
  'Read-only owner Overview first screen. IST days. Requires reports.read.';
comment on function public.get_owner_overview_detail(text, date, date) is
  'Read-only owner Overview tab. IST days. Requires reports.read.';

-- Accounts Overview: two read-only functions.
-- Leaves get_operations_dashboard, get_operations_dashboard_period, and
-- list_shop_collections unchanged. Days are Asia/Kolkata.
-- Callers need orders.verify. Does not call commission_batta_month.
-- Does not depend on get_owner_overview, which is not on every database yet.
-- Money spent is petty cash expenses plus recurring cost payments only.
-- Commission, overtime, and batta stay on the Pay tab. They are calculated, not paid.

create or replace function app_private.accounts_overview_guard(p_from date, p_to date)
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
  if not app_private.has_permission('orders.verify') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or (p_to - p_from) > 92 then
    raise exception 'period must be 1 to 93 inclusive days' using errcode = '22023';
  end if;
end;
$$;

revoke all on function app_private.accounts_overview_guard(date, date)
  from public, anon, authenticated, service_role;

-- IST midnight for a civil day, so delivered_at can use existing indexes.
create or replace function app_private.accounts_ist_start(p_day date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (p_day::timestamp at time zone 'Asia/Kolkata');
$$;

revoke all on function app_private.accounts_ist_start(date)
  from public, anon, authenticated, service_role;

create or replace function app_private.accounts_money_visible()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('collections.read')
    and app_private.can_monitor_all_collections();
$$;

revoke all on function app_private.accounts_money_visible()
  from public, anon, authenticated, service_role;

-- Same shop set as list_shop_collections: a fully delivered order, and the
-- collection shop access check. Snapshot is not run for shops with no delivery.
create or replace function app_private.accounts_collection_shop_ids()
returns table (shop_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select shops.id
  from public.shops
  where app_private.can_access_collection_shop(shops.id)
    and (
      app_private.can_monitor_all_collections()
      or app_private.salesperson_assigned_to_shop(shops.id)
    )
    and exists (
      select 1
      from public.orders
      join public.stock_dispatch_requests
        on stock_dispatch_requests.order_id = orders.id
      where orders.shop_id = shops.id
        and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
    );
$$;

revoke all on function app_private.accounts_collection_shop_ids()
  from public, anon, authenticated, service_role;

-- Route choice matches list_shop_collections: active route, visit sequence, then name.
create or replace function app_private.accounts_shop_route(p_shop_id uuid)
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

revoke all on function app_private.accounts_shop_route(uuid)
  from public, anon, authenticated, service_role;

-- Inclusive IST day age. A timestamp at 1:00 AM IST stays on that IST date.
create or replace function app_private.accounts_age_days(p_at timestamptz)
returns integer
language sql
stable
set search_path = ''
as $$
  select case
    when p_at is null then null
    else greatest(
      (pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()))::date
        - (pg_catalog.timezone('Asia/Kolkata', p_at))::date,
      0
    )
  end;
$$;

revoke all on function app_private.accounts_age_days(timestamptz)
  from public, anon, authenticated, service_role;

-- True when the Tally reference table is on this database.
create or replace function app_private.accounts_tally_ready()
returns boolean
language sql
stable
set search_path = ''
as $$
  select pg_catalog.to_regclass('public.tally_invoice_references') is not null;
$$;

revoke all on function app_private.accounts_tally_ready()
  from public, anon, authenticated, service_role;

-- A live Tally number. Read through dynamic SQL so this works when the table
-- is missing. When the table is missing, reviewed bills are treated as numbered
-- and are not counted as unfinished.
create or replace function app_private.accounts_note_has_tally(p_note_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  found boolean := false;
begin
  if p_note_id is null then
    return false;
  end if;
  if not app_private.accounts_tally_ready() then
    return true;
  end if;
  execute
    'select exists (
       select 1
       from public.tally_invoice_references
       where tally_invoice_references.invoice_note_id = $1
         and tally_invoice_references.removed_at is null
     )'
    into found
    using p_note_id;
  return coalesce(found, false);
end;
$$;

revoke all on function app_private.accounts_note_has_tally(uuid)
  from public, anon, authenticated, service_role;

-- Value dispatched cases the same way prepare_invoice_note does.
-- A missing selling price is named. Other gaps stay amount-unknown, not zero.
create or replace function app_private.accounts_dispatch_prepare_value(p_dispatch_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  dispatch public.stock_dispatch_requests;
  shop uuid;
  as_of date;
  grain record;
  product_row public.products;
  resolved record;
  total numeric := 0;
  priced integer := 0;
  missing text[] := '{}';
  unknown boolean := false;
begin
  select *
  into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = p_dispatch_id;

  if dispatch.id is null then
    return pg_catalog.jsonb_build_object(
      'amount', null,
      'no_price', false,
      'missing_prices', '[]'::jsonb
    );
  end if;

  select orders.shop_id
  into shop
  from public.orders
  where orders.id = dispatch.order_id;

  as_of := (dispatch.dispatched_at at time zone 'Asia/Kolkata')::date;

  for grain in
    select *
    from app_private.dispatch_return_source_grains(dispatch)
  loop
    select *
    into product_row
    from public.products
    where products.id = grain.product_id;

    if product_row.billing_unit is null or product_row.billed_units_per_case is null then
      unknown := true;
      continue;
    end if;

    begin
      select *
      into resolved
      from app_private.resolve_selling_price(
        grain.product_id,
        shop,
        as_of
      );
      total := total + pg_catalog.round(
        grain.dispatched_cases * product_row.billed_units_per_case * resolved.unit_amount,
        2
      );
      priced := priced + 1;
    exception
      when sqlstate '23514' then
        -- resolve_selling_price raises when that product has no price on the day.
        if sqlerrm like 'selling price is missing%' then
          missing := missing || (product_row.sku || ' · ' || product_row.name);
        else
          unknown := true;
        end if;
    end;
  end loop;

  if pg_catalog.cardinality(missing) > 0 then
    return pg_catalog.jsonb_build_object(
      'amount', case when priced > 0 then total else null end,
      'no_price', true,
      'missing_prices', pg_catalog.to_jsonb(missing)
    );
  end if;

  if unknown or priced = 0 then
    return pg_catalog.jsonb_build_object(
      'amount', null,
      'no_price', false,
      'missing_prices', '[]'::jsonb
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'amount', total,
    'no_price', false,
    'missing_prices', '[]'::jsonb
  );
end;
$$;

revoke all on function app_private.accounts_dispatch_prepare_value(uuid)
  from public, anon, authenticated, service_role;

-- One unfinished step per confirmed dispatch. A cancelled bill leaves no open
-- note, so the dispatch returns to Not prepared.
create or replace function app_private.accounts_unfinished_bills()
returns table (
  dispatch_id uuid,
  shop_id uuid,
  shop_name text,
  note_id uuid,
  step text,
  holder text,
  amount numeric,
  no_price boolean,
  wait_days integer,
  dispatched_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with confirmed as (
    select
      stock_dispatch_requests.id as dispatch_id,
      orders.shop_id,
      shops.name as shop_name,
      stock_dispatch_requests.dispatched_at
    from public.stock_dispatch_requests
    join public.orders on orders.id = stock_dispatch_requests.order_id
    join public.shops on shops.id = orders.shop_id
    where stock_dispatch_requests.stock_consumed
      and stock_dispatch_requests.posted_transaction_id is not null
      and stock_dispatch_requests.status in (
        'dispatched', 'in_transit', 'delivered', 'exception'
      )
      and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
  ),
  latest_open as (
    select distinct on (invoice_notes.dispatch_id)
      invoice_notes.dispatch_id,
      invoice_notes.id as note_id,
      invoice_notes.status,
      invoice_notes.grand_total
    from public.invoice_notes
    where invoice_notes.status in ('draft', 'submitted', 'reviewed')
    order by invoice_notes.dispatch_id, invoice_notes.created_at desc
  )
  select
    confirmed.dispatch_id,
    confirmed.shop_id,
    confirmed.shop_name,
    latest_open.note_id,
    case
      when latest_open.note_id is null then 'not_prepared'
      when latest_open.status = 'draft' then 'not_submitted'
      when latest_open.status = 'submitted' then 'to_review'
      else 'tally_number'
    end as step,
    case
      when latest_open.note_id is null or latest_open.status = 'draft' then 'Store Keeper'
      else 'Accounts'
    end as holder,
    case
      when latest_open.note_id is null then
        (app_private.accounts_dispatch_prepare_value(confirmed.dispatch_id) ->> 'amount')::numeric
      else latest_open.grand_total
    end as amount,
    (
      latest_open.note_id is null
      and coalesce(
        (app_private.accounts_dispatch_prepare_value(confirmed.dispatch_id) ->> 'no_price')::boolean,
        false
      )
    ) as no_price,
    app_private.accounts_age_days(confirmed.dispatched_at) as wait_days,
    confirmed.dispatched_at
  from confirmed
  left join latest_open on latest_open.dispatch_id = confirmed.dispatch_id
  where latest_open.note_id is null
     or latest_open.status in ('draft', 'submitted')
     or (
       latest_open.status = 'reviewed'
       and app_private.accounts_tally_ready()
       and not app_private.accounts_note_has_tally(latest_open.note_id)
     );
$$;

revoke all on function app_private.accounts_unfinished_bills()
  from public, anon, authenticated, service_role;

-- Allocate yet_to_collect onto fully delivered dispatches, newest first.
-- Payments therefore sit on the oldest delivery. Leftover, such as an opening
-- balance, has no delivery date. Groups must add up to yet to collect.
create or replace function app_private.accounts_shop_ageing()
returns table (
  shop_id uuid,
  yet_to_collect numeric,
  days_0_7 numeric,
  days_8_15 numeric,
  days_16_30 numeric,
  days_over_30 numeric,
  no_delivery_date numeric,
  oldest_unpaid_days integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with board as materialized (
    select
      accounts_collection_shop_ids.shop_id,
      coalesce(
        (app_private.shop_collection_snapshot(accounts_collection_shop_ids.shop_id)
          ->> 'yet_to_collect')::numeric,
        0
      ) as yet_to_collect
    from app_private.accounts_collection_shop_ids()
  ),
  owing as (
    select board.shop_id, board.yet_to_collect
    from board
    where board.yet_to_collect > 0
  ),
  deliveries as (
    select
      orders.shop_id,
      stock_dispatch_requests.delivered_at,
      app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) as amount
    from public.stock_dispatch_requests
    join public.orders on orders.id = stock_dispatch_requests.order_id
    join owing on owing.shop_id = orders.shop_id
    where app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
      and app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is not null
  ),
  ranked as (
    select
      deliveries.shop_id,
      deliveries.delivered_at,
      deliveries.amount,
      owing.yet_to_collect
        - coalesce(
          sum(deliveries.amount) over (
            partition by deliveries.shop_id
            order by deliveries.delivered_at desc nulls last, deliveries.amount desc
            rows between unbounded preceding and 1 preceding
          ),
          0
        ) as remaining_before
    from deliveries
    join owing on owing.shop_id = deliveries.shop_id
  ),
  allocated as (
    select
      ranked.shop_id,
      ranked.delivered_at,
      least(ranked.amount, greatest(ranked.remaining_before, 0)) as allocated
    from ranked
    where ranked.remaining_before > 0
  ),
  grouped as (
    select
      owing.shop_id,
      owing.yet_to_collect,
      coalesce(sum(allocated.allocated) filter (
        where app_private.accounts_age_days(allocated.delivered_at) between 0 and 7
      ), 0) as days_0_7,
      coalesce(sum(allocated.allocated) filter (
        where app_private.accounts_age_days(allocated.delivered_at) between 8 and 15
      ), 0) as days_8_15,
      coalesce(sum(allocated.allocated) filter (
        where app_private.accounts_age_days(allocated.delivered_at) between 16 and 30
      ), 0) as days_16_30,
      coalesce(sum(allocated.allocated) filter (
        where app_private.accounts_age_days(allocated.delivered_at) > 30
      ), 0) as days_over_30,
      max(app_private.accounts_age_days(allocated.delivered_at))
        filter (where allocated.allocated > 0) as oldest_unpaid_days
    from owing
    left join allocated on allocated.shop_id = owing.shop_id
    group by owing.shop_id, owing.yet_to_collect
  )
  select
    grouped.shop_id,
    grouped.yet_to_collect,
    grouped.days_0_7,
    grouped.days_8_15,
    grouped.days_16_30,
    grouped.days_over_30,
    greatest(
      grouped.yet_to_collect
        - grouped.days_0_7
        - grouped.days_8_15
        - grouped.days_16_30
        - grouped.days_over_30,
      0
    ) as no_delivery_date,
    grouped.oldest_unpaid_days
  from grouped;
$$;

revoke all on function app_private.accounts_shop_ageing()
  from public, anon, authenticated, service_role;

create or replace function public.get_accounts_overview(p_from date, p_to date)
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
  money jsonb := pg_catalog.jsonb_build_object('visible', false);
  bills jsonb := pg_catalog.jsonb_build_object('visible', false);
  petty jsonb := pg_catalog.jsonb_build_object('visible', false);
  spent jsonb := pg_catalog.jsonb_build_object('visible', false);
  ageing jsonb := pg_catalog.jsonb_build_object('visible', false);
  attention jsonb := '[]'::jsonb;
  delivered numeric;
  delivered_prev numeric;
  missing_price integer := 0;
  priced_count integer := 0;
  collected numeric;
  collected_prev numeric;
  yet numeric;
  yet_shops integer;
  spent_amount numeric := 0;
  spend_note text;
  negative_commission numeric := 0;
  company_account uuid;
  petty_balance numeric;
  unfinished integer := 0;
  waiting integer := 0;
begin
  perform app_private.accounts_overview_guard(p_from, p_to);

  span := (p_to - p_from) + 1;
  prev_to := p_from - 1;
  prev_from := prev_to - (span - 1);
  chart_from := case when span = 1 then p_to - 6 else p_from end;
  range_start := app_private.accounts_ist_start(p_from);
  range_end := app_private.accounts_ist_start(p_to + 1);
  prev_start := app_private.accounts_ist_start(prev_from);
  prev_end := app_private.accounts_ist_start(prev_to + 1);
  chart_start := app_private.accounts_ist_start(chart_from);

  if app_private.accounts_money_visible() then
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
    select coalesce(sum(prev_dispatches.amount) filter (where prev_dispatches.amount is not null), 0)
    into delivered_prev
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

    with board as materialized (
      select app_private.shop_collection_snapshot(accounts_collection_shop_ids.shop_id) as snapshot
      from app_private.accounts_collection_shop_ids()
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
      'yet_to_collect', yet,
      'shops_owing', yet_shops,
      'collected', collected,
      'collected_previous', collected_prev,
      'delivered_value', delivered,
      'delivered_value_previous', delivered_prev,
      'deliveries_without_price', missing_price,
      'priced_deliveries', priced_count,
      'chart_from', chart_from,
      'chart_says_seven_days', span = 1,
      'chart', (
        with days as (
          select generate_series(chart_from, p_to, interval '1 day')::date as day
        ),
        collected_day as (
          select
            shop_payment_receipts.received_on as day,
            coalesce(sum(shop_payment_receipts.amount) filter (
              where shop_payment_receipts.payment_method = 'cash'
            ), 0) as cash,
            coalesce(sum(shop_payment_receipts.amount) filter (
              where shop_payment_receipts.payment_method = 'upi'
            ), 0) as upi,
            coalesce(sum(shop_payment_receipts.amount) filter (
              where shop_payment_receipts.payment_method = 'bank'
            ), 0) as bank
          from public.shop_payment_receipts
          where shop_payment_receipts.received_on >= chart_from
            and shop_payment_receipts.received_on <= p_to
          group by 1
        )
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'day', days.day,
              'cash', coalesce(collected_day.cash, 0),
              'upi', coalesce(collected_day.upi, 0),
              'bank', coalesce(collected_day.bank, 0)
            )
            order by days.day
          ),
          '[]'::jsonb
        )
        from days
        left join collected_day on collected_day.day = days.day
      )
    );

    ageing := pg_catalog.jsonb_build_object(
      'visible', true,
      'days_0_7', coalesce((select sum(accounts_shop_ageing.days_0_7) from app_private.accounts_shop_ageing()), 0),
      'days_8_15', coalesce((select sum(accounts_shop_ageing.days_8_15) from app_private.accounts_shop_ageing()), 0),
      'days_16_30', coalesce((select sum(accounts_shop_ageing.days_16_30) from app_private.accounts_shop_ageing()), 0),
      'days_over_30', coalesce((select sum(accounts_shop_ageing.days_over_30) from app_private.accounts_shop_ageing()), 0),
      'no_delivery_date', coalesce((select sum(accounts_shop_ageing.no_delivery_date) from app_private.accounts_shop_ageing()), 0),
      'shops_0_7', coalesce((select count(*) from app_private.accounts_shop_ageing() where days_0_7 > 0), 0),
      'shops_8_15', coalesce((select count(*) from app_private.accounts_shop_ageing() where days_8_15 > 0), 0),
      'shops_16_30', coalesce((select count(*) from app_private.accounts_shop_ageing() where days_16_30 > 0), 0),
      'shops_over_30', coalesce((select count(*) from app_private.accounts_shop_ageing() where days_over_30 > 0), 0),
      'shops_no_date', coalesce((select count(*) from app_private.accounts_shop_ageing() where no_delivery_date > 0), 0)
    );
  end if;

  if app_private.has_permission('invoices.review') then
    select count(*) into unfinished from app_private.accounts_unfinished_bills();
    bills := pg_catalog.jsonb_build_object(
      'visible', true,
      'tally_ready', app_private.accounts_tally_ready(),
      'unfinished', unfinished,
      'steps', (
        with steps as (
          select *
          from (
            values
              ('not_prepared', 'Not prepared', 'Store Keeper', 1),
              ('not_submitted', 'Not submitted', 'Store Keeper', 2),
              ('to_review', 'To review', 'Accounts', 3),
              ('tally_number', 'Tally number', 'Accounts', 4)
          ) as step_list(step, label, holder, sort_order)
        ),
        counted as (
          select
            accounts_unfinished_bills.step,
            count(*)::integer as count,
            case
              when count(*) filter (where accounts_unfinished_bills.amount is not null) = 0
                then null
              else sum(accounts_unfinished_bills.amount) filter (
                where accounts_unfinished_bills.amount is not null
              )
            end as amount,
            count(*) filter (where accounts_unfinished_bills.no_price)::integer as no_price,
            count(*) filter (where accounts_unfinished_bills.amount is null)::integer as without_amount,
            max(accounts_unfinished_bills.wait_days) as oldest_wait_days
          from app_private.accounts_unfinished_bills()
          group by accounts_unfinished_bills.step
        )
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'step', steps.step,
              'label', steps.label,
              'holder', steps.holder,
              'count', coalesce(counted.count, 0),
              'amount', case
                when counted.step is null then 0
                else counted.amount
              end,
              'no_price', coalesce(counted.no_price, 0),
              'without_amount', coalesce(counted.without_amount, 0),
              'oldest_wait_days', counted.oldest_wait_days,
              'setup', case
                when steps.step = 'tally_number' then app_private.accounts_tally_ready()
                else true
              end
            )
            order by steps.sort_order
          ),
          '[]'::jsonb
        )
        from steps
        left join counted on counted.step = steps.step
      )
    );
  end if;

  if app_private.petty_cash_can_read() then
    select petty_cash_accounts.id
    into company_account
    from public.petty_cash_accounts
    where petty_cash_accounts.scope_kind = 'company'
      and petty_cash_accounts.is_active
    limit 1;
    if company_account is not null then
      petty_balance := app_private.petty_cash_balance(company_account);
    end if;
    petty := pg_catalog.jsonb_build_object(
      'visible', true,
      'balance', petty_balance
    );
  end if;

  if app_private.petty_cash_can_read()
     or app_private.recurring_costs_can_read() then
    if app_private.petty_cash_can_read() then
      spent_amount := spent_amount + coalesce((
        select sum(petty_cash_entries.amount)
        from public.petty_cash_entries
        where petty_cash_entries.entry_kind = 'expense'
          and petty_cash_entries.entry_date >= p_from
          and petty_cash_entries.entry_date <= p_to
      ), 0);
    end if;
    if app_private.recurring_costs_can_read() then
      spent_amount := spent_amount + coalesce((
        select sum(recurring_cost_payments.amount)
        from public.recurring_cost_payments
        where recurring_cost_payments.paid_on >= p_from
          and recurring_cost_payments.paid_on <= p_to
      ), 0);
    end if;
    -- Commission is calculated pay, not money already spent.
    spend_note := 'Without staff pay';
    spent := pg_catalog.jsonb_build_object(
      'visible', true,
      'amount', spent_amount,
      'note', spend_note,
      'negative_commission', null
    );
  end if;

  attention := (
    with items as (
      select
        'orders'::text as key,
        'Orders to verify'::text as label,
        'Packing cannot start before this'::text as detail,
        '/orders/verification'::text as href,
        count(*)::integer as count,
        max(app_private.accounts_age_days(orders.submitted_at)) as age_days
      from public.orders
      where orders.status = 'submitted'
        and app_private.has_permission('orders.verify')
      having count(*) > 0
      union all
      select
        'bills',
        'Bills to review',
        'Submitted bills waiting for Accounts',
        '/invoices',
        count(*)::integer,
        max(app_private.accounts_age_days(invoice_notes.submitted_at))
      from public.invoice_notes
      where invoice_notes.status = 'submitted'
        and app_private.has_permission('invoices.review')
      having count(*) > 0
      union all
      select
        'damage',
        'Damage reports to verify',
        case
          when coalesce((
            select sum(damage_stock_holds.quantity_cases)
            from public.damage_stock_holds
            join public.damage_reports as submitted_damage
              on submitted_damage.id = damage_stock_holds.damage_report_id
            where submitted_damage.status = 'submitted'
              and damage_stock_holds.status = 'active'
              and app_private.can_work_at_branch(submitted_damage.godown_id)
          ), 0) = 1 then '1 case is held back from sale'
          else coalesce((
            select sum(damage_stock_holds.quantity_cases)::text
            from public.damage_stock_holds
            join public.damage_reports as submitted_damage
              on submitted_damage.id = damage_stock_holds.damage_report_id
            where submitted_damage.status = 'submitted'
              and damage_stock_holds.status = 'active'
              and app_private.can_work_at_branch(submitted_damage.godown_id)
          ), '0') || ' cases are held back from sale'
        end,
        '/damage/verification',
        count(*)::integer,
        max(app_private.accounts_age_days(coalesce(damage_reports.submitted_at, damage_reports.created_at)))
      from public.damage_reports
      where damage_reports.status = 'submitted'
        and app_private.can_work_at_branch(damage_reports.godown_id)
        and app_private.has_permission('damage.inbound.verify')
      having count(*) > 0
      union all
      select
        'receipts',
        'Stock receipts to check',
        'Stock is not added until posted',
        '/receiving?panel=verification',
        count(*)::integer,
        max(app_private.accounts_age_days(coalesce(
          (
            select max(audit_logs.occurred_at)
            from public.audit_logs
            where audit_logs.action = 'submit_stock_receipt'
              and audit_logs.entity_table = 'stock_receipts'
              and audit_logs.entity_id = stock_receipts.id
          ),
          stock_receipts.updated_at
        )))
      from public.stock_receipts
      where stock_receipts.status = 'submitted'
        and stock_receipts.created_by is distinct from auth.uid()
        and app_private.can_work_at_branch(stock_receipts.godown_id)
        and app_private.has_permission('receiving.verify')
      having count(*) > 0
      union all
      select
        'po',
        case
          when count(*) = 1 then 'Purchase order from email'
          else 'Purchase orders from email'
        end,
        'Match it to a shop and items',
        '/emails?view=po',
        count(*)::integer,
        max(app_private.accounts_age_days(po_documents.created_at))
      from public.po_documents
      where po_documents.status in ('extracting', 'extracted', 'failed')
        and app_private.has_permission('po_intake.review')
      having count(*) > 0
      union all
      select
        'attendance',
        'Attendance selfies',
        'Delivery punches waiting for a check',
        '/alm/attendance-verification',
        count(*)::integer,
        max(app_private.accounts_age_days(delivery_attendance_marks.created_at))
      from public.delivery_attendance_marks
      where delivery_attendance_marks.status = 'pending'
        and app_private.has_permission('attendance.verify')
      having count(*) > 0
      union all
      select
        'no_price',
        'Deliveries with no price',
        'A bill cannot be prepared without a price',
        '/masters/prices',
        count(*)::integer,
        max(app_private.accounts_age_days(stock_dispatch_requests.delivered_at))
      from public.stock_dispatch_requests
      where app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
        and app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is null
        and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
        and app_private.has_permission('products.price.manage')
      having count(*) > 0
    )
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'key', items.key,
          'label', items.label,
          'detail', items.detail,
          'href', items.href,
          'count', items.count,
          'age_days', coalesce(items.age_days, 0)
        )
        order by items.age_days desc nulls last, items.count desc
      ),
      '[]'::jsonb
    )
    from items
  );

  select coalesce(sum((item ->> 'count')::integer), 0)
  into waiting
  from pg_catalog.jsonb_array_elements(attention) as item;

  return pg_catalog.jsonb_build_object(
    'timezone', 'Asia/Kolkata',
    'from', p_from,
    'to', p_to,
    'previous_from', prev_from,
    'previous_to', prev_to,
    'today', today,
    'money', money,
    'bills', bills,
    'petty', petty,
    'spent', spent,
    'ageing', ageing,
    'attention', attention,
    'waiting_count', waiting
  );
end;
$$;

revoke all on function public.get_accounts_overview(date, date)
  from public, anon, service_role;
grant execute on function public.get_accounts_overview(date, date)
  to authenticated;

create or replace function public.get_accounts_overview_detail(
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
  today date := (pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()))::date;
  month_key text := pg_catalog.to_char(pg_catalog.timezone('Asia/Kolkata', pg_catalog.now()), 'YYYY-MM');
  sales_from date;
  sales_start timestamptz;
  sales_end timestamptz;
  company_account uuid;
  payroll_run_id uuid;
  run_status text;
  run_net numeric;
  run_staff integer;
  batta_on_payroll numeric := 0;
  batta_earned numeric := 0;
begin
  perform app_private.accounts_overview_guard(p_from, p_to);
  if p_tab is null or p_tab not in ('shops', 'bills', 'spending', 'pay', 'stock') then
    raise exception 'tab must be shops, bills, spending, pay, or stock' using errcode = '22023';
  end if;

  -- Stock always uses the last 30 IST days, whatever the period button says.
  sales_from := today - 29;
  sales_start := app_private.accounts_ist_start(sales_from);
  sales_end := app_private.accounts_ist_start(today + 1);

  if p_tab = 'shops' then
    if not app_private.accounts_money_visible() then
      return pg_catalog.jsonb_build_object('tab', 'shops', 'visible', false, 'shops', '[]'::jsonb);
    end if;
    return pg_catalog.jsonb_build_object(
      'tab', 'shops',
      'visible', true,
      'shops', (
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'shop_id', shops.id,
              'shop_name', shops.name,
              'route_name', route.route_name,
              'owes', ageing.yet_to_collect,
              'oldest_unpaid_days', ageing.oldest_unpaid_days,
              'last_payment_on', last_pay.received_on,
              'last_payment_method', last_pay.payment_method,
              'days_0_7', ageing.days_0_7,
              'days_8_15', ageing.days_8_15,
              'days_16_30', ageing.days_16_30,
              'days_over_30', ageing.days_over_30,
              'no_delivery_date', ageing.no_delivery_date
            )
            order by ageing.yet_to_collect desc, shops.name
          ),
          '[]'::jsonb
        )
        from app_private.accounts_shop_ageing() as ageing
        join public.shops on shops.id = ageing.shop_id
        left join lateral app_private.accounts_shop_route(shops.id) as route on true
        left join lateral (
          select
            shop_payment_receipts.received_on,
            shop_payment_receipts.payment_method
          from public.shop_payment_receipts
          where shop_payment_receipts.shop_id = shops.id
          order by shop_payment_receipts.received_on desc, shop_payment_receipts.posted_at desc
          limit 1
        ) as last_pay on true
      )
    );
  end if;

  if p_tab = 'bills' then
    if not app_private.has_permission('invoices.review') then
      return pg_catalog.jsonb_build_object(
        'tab', 'bills',
        'visible', false,
        'bills', '[]'::jsonb,
        'blockers', null
      );
    end if;
    return pg_catalog.jsonb_build_object(
      'tab', 'bills',
      'visible', true,
      'tally_ready', app_private.accounts_tally_ready(),
      'bills', (
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'dispatch_id', unfinished.dispatch_id,
              'note_id', unfinished.note_id,
              'shop_name', unfinished.shop_name,
              'step', unfinished.step,
              'next_step', case unfinished.step
                when 'not_prepared' then 'Prepare bill'
                when 'not_submitted' then 'Submit bill'
                when 'to_review' then 'Review bill'
                else 'Add Tally number'
              end,
              'holder', unfinished.holder,
              'amount', unfinished.amount,
              'no_price', unfinished.no_price,
              'missing_prices', case
                when unfinished.no_price then
                  coalesce(
                    app_private.accounts_dispatch_prepare_value(unfinished.dispatch_id) -> 'missing_prices',
                    '[]'::jsonb
                  )
                else '[]'::jsonb
              end,
              'wait_days', unfinished.wait_days
            )
            order by unfinished.wait_days desc nulls last, unfinished.shop_name
          ),
          '[]'::jsonb
        )
        from app_private.accounts_unfinished_bills() as unfinished
      ),
      'blockers', pg_catalog.jsonb_build_object(
        'active_items', (select count(*) from public.products where products.is_active),
        'with_price', (
          select count(distinct product_selling_prices.product_id)
          from public.product_selling_prices
          join public.products on products.id = product_selling_prices.product_id
          where products.is_active
            and product_selling_prices.is_active
            and product_selling_prices.effective_from <= today
            and (
              product_selling_prices.effective_to is null
              or product_selling_prices.effective_to >= today
            )
        ),
        'with_hsn', (
          select count(*)
          from public.products
          where products.is_active
            and products.hsn_sac_code is not null
            and btrim(products.hsn_sac_code) <> ''
        )
      )
    );
  end if;

  if p_tab = 'spending' then
    if app_private.petty_cash_can_read() then
      select petty_cash_accounts.id
      into company_account
      from public.petty_cash_accounts
      where petty_cash_accounts.scope_kind = 'company'
        and petty_cash_accounts.is_active
      limit 1;
    end if;
    return pg_catalog.jsonb_build_object(
      'tab', 'spending',
      'petty_visible', app_private.petty_cash_can_read(),
      'petty_days', case
        when app_private.petty_cash_can_read() and company_account is not null then (
          with days as (
            select generate_series(today - 29, today, interval '1 day')::date as day
          )
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'day', days.day,
                'balance', coalesce((
                  select sum(app_private.petty_cash_signed_amount(
                    petty_cash_entries.entry_kind,
                    petty_cash_entries.amount
                  ))
                  from public.petty_cash_entries
                  where petty_cash_entries.account_id = company_account
                    and petty_cash_entries.entry_date <= days.day
                ), 0)
              )
              order by days.day
            ),
            '[]'::jsonb
          )
          from days
        )
        else null
      end,
      'spend_visible',
        app_private.petty_cash_can_read()
        or app_private.recurring_costs_can_read(),
      'spend', (
        with rows as (
          select
            coalesce(petty_cash_categories.name, 'Petty cash') as name,
            sum(petty_cash_entries.amount) as amount
          from public.petty_cash_entries
          left join public.petty_cash_categories
            on petty_cash_categories.id = petty_cash_entries.category_id
          where app_private.petty_cash_can_read()
            and petty_cash_entries.entry_kind = 'expense'
            and petty_cash_entries.entry_date >= p_from
            and petty_cash_entries.entry_date <= p_to
          group by 1
          union all
          select 'Recurring costs', sum(recurring_cost_payments.amount)
          from public.recurring_cost_payments
          where app_private.recurring_costs_can_read()
            and recurring_cost_payments.paid_on >= p_from
            and recurring_cost_payments.paid_on <= p_to
        )
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object('name', rows.name, 'amount', rows.amount)
            order by rows.amount desc
          ),
          '[]'::jsonb
        )
        from rows
        where rows.amount is not null and rows.amount <> 0
      ),
      'negative_commission', null,
      'recurring_visible', app_private.recurring_costs_can_read(),
      'recurring', case
        when app_private.recurring_costs_can_read() then (
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', upcoming.id,
                'name', upcoming.name,
                'amount', upcoming.amount,
                'next_due_date', upcoming.next_due_date,
                'late', upcoming.next_due_date < today
              )
              order by upcoming.next_due_date, upcoming.name
            ),
            '[]'::jsonb
          )
          from (
            select
              recurring_costs.id,
              recurring_costs.name,
              recurring_costs.amount,
              recurring_costs.next_due_date
            from public.recurring_costs
            where recurring_costs.status = 'active'
            order by recurring_costs.next_due_date, recurring_costs.name
            limit 5
          ) as upcoming
        )
        else null
      end
    );
  end if;

  if p_tab = 'pay' then
    if app_private.has_permission('payroll.access') then
      select payroll_runs.id, payroll_runs.status, payroll_runs.net_total, payroll_runs.employee_count
      into payroll_run_id, run_status, run_net, run_staff
      from public.payroll_runs
      join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
      where payroll_periods.year_month = month_key
        and payroll_runs.branch_id is null
      order by payroll_runs.created_at desc
      limit 1;
      if payroll_run_id is not null then
        select coalesce(sum(payroll_run_lines.batta), 0)
        into batta_on_payroll
        from public.payroll_run_lines
        where payroll_run_lines.run_id = payroll_run_id
          and payroll_run_lines.batta > 0;
      end if;
    end if;
    if app_private.has_permission('commission_batta.read')
       or app_private.has_permission('commission_batta.manage') then
      select coalesce(sum(commission_batta_entries.payable_amount), 0)
      into batta_earned
      from public.commission_batta_entries
      where commission_batta_entries.year_month = month_key
        and commission_batta_entries.entry_type = 'batta';
    end if;
    return pg_catalog.jsonb_build_object(
      'tab', 'pay',
      'year_month', month_key,
      'payroll_visible', app_private.has_permission('payroll.access'),
      'payroll', case
        when app_private.has_permission('payroll.access') then
          pg_catalog.jsonb_build_object(
            'status', coalesce(run_status, 'open'),
            'net_total', run_net,
            'staff_count', coalesce(run_staff, 0),
            'batta_not_added', batta_earned <> 0 and batta_on_payroll = 0,
            'batta_earned', batta_earned
          )
        else null
      end,
      'commission_visible',
        app_private.has_permission('commission_batta.read')
        or app_private.has_permission('commission_batta.manage'),
      'commission', case
        when app_private.has_permission('commission_batta.read')
          or app_private.has_permission('commission_batta.manage')
        then (
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object('name', named.name, 'amount', named.amount)
              order by named.amount desc
            ),
            '[]'::jsonb
          )
          from (
            select
              case commission_batta_entries.entry_type
                when 'sales' then 'Sales'
                when 'collection' then 'Collection'
                when 'delivery' then 'Delivery'
                when 'overtime' then 'Overtime'
                when 'batta' then 'Batta'
              end as name,
              sum(commission_batta_entries.payable_amount) as amount
            from public.commission_batta_entries
            where commission_batta_entries.year_month = month_key
              and commission_batta_entries.entry_type in (
                'sales', 'collection', 'delivery', 'overtime', 'batta'
              )
            group by 1
          ) as named
          where named.amount is not null and named.amount <> 0
        )
        else null
      end,
      'commission_calculated_at', case
        when app_private.has_permission('commission_batta.read')
          or app_private.has_permission('commission_batta.manage')
        then (
          select max(commission_batta_entries.created_at)
          from public.commission_batta_entries
          where commission_batta_entries.year_month = month_key
        )
        else null
      end
    );
  end if;

  -- stock
  if not app_private.has_permission('stock.read') then
    return pg_catalog.jsonb_build_object('tab', 'stock', 'visible', false, 'items', '[]'::jsonb);
  end if;

  return pg_catalog.jsonb_build_object(
    'tab', 'stock',
    'visible', true,
    'sales_from', sales_from,
    'sales_to', today,
    -- Named defaults from the Accounts manual. The page repeats them in one sentence.
    'delivery_days', 4,
    'safety_days', 5,
    'cover_days', 14,
    'round_to', 10,
    'items', (
      with free as (
        select
          stock_lots.product_id,
          coalesce(sum(
            app_private.picking_available_cases(
              stock_lot_balances.lot_id,
              stock_lot_balances.crate_id
            )
          ), 0) as free_cases
        from public.stock_lot_balances
        join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
        where app_private.can_work_at_branch(stock_lots.branch_id)
        group by stock_lots.product_id
      ),
      sold as (
        select
          stock_dispatch_outcome_lines.product_id,
          coalesce(sum(stock_dispatch_outcome_lines.delivered_cases), 0) as sold_cases,
          count(distinct stock_dispatch_outcome_lines.dispatch_id)
            filter (where stock_dispatch_outcome_lines.delivered_cases > 0) as delivery_count
        from public.stock_dispatch_outcome_lines
        join public.stock_dispatch_requests
          on stock_dispatch_requests.id = stock_dispatch_outcome_lines.dispatch_id
        where stock_dispatch_requests.delivered_at >= sales_start
          and stock_dispatch_requests.delivered_at < sales_end
          and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
        group by stock_dispatch_outcome_lines.product_id
      ),
      on_order as (
        select
          stock_refill_request_lines.product_id,
          coalesce(sum(
            greatest(
              stock_refill_request_lines.requested_cases
                - coalesce((
                  select sum(stock_receipt_lines.accepted_cases)
                  from public.stock_receipts
                  join public.stock_receipt_lines
                    on stock_receipt_lines.receipt_id = stock_receipts.id
                  where stock_receipts.refill_request_id = stock_refill_requests.id
                    and stock_receipts.status is distinct from 'cancelled'
                    and stock_receipt_lines.product_id = stock_refill_request_lines.product_id
                ), 0),
              0
            )
          ), 0) as on_order_cases
        from public.stock_refill_requests
        join public.stock_refill_request_lines
          on stock_refill_request_lines.refill_request_id = stock_refill_requests.id
        where stock_refill_requests.status = 'approved'
          and app_private.can_work_at_branch(stock_refill_requests.destination_godown_id)
        group by stock_refill_request_lines.product_id
      ),
      scored as (
        select
          products.id as product_id,
          products.name,
          products.sku,
          coalesce(free.free_cases, 0) as free_cases,
          coalesce(on_order.on_order_cases, 0) as on_order_cases,
          sold.sold_cases / 30.0 as sold_per_day,
          sold.delivery_count,
          case
            when sold.sold_cases / 30.0 > 0
            then (coalesce(free.free_cases, 0) + coalesce(on_order.on_order_cases, 0))
              / (sold.sold_cases / 30.0)
            else null
          end as lasts_days
        from public.products
        join sold on sold.product_id = products.id
        left join free on free.product_id = products.id
        left join on_order on on_order.product_id = products.id
        where products.is_active
          and sold.sold_cases > 0
      ),
      decided as (
        select
          scored.*,
          scored.delivery_count < 3 as too_few,
          (
            scored.delivery_count >= 3
            and (scored.free_cases + scored.on_order_cases) <= scored.sold_per_day * 9
          ) as should_buy,
          case
            when scored.delivery_count < 3 then null
            when (scored.free_cases + scored.on_order_cases) <= scored.sold_per_day * 9 then
              ceil(
                greatest(
                  scored.sold_per_day * 14 - scored.free_cases - scored.on_order_cases,
                  0
                ) / 10.0
              ) * 10
            else 0
          end as buy_cases
        from scored
      )
      select coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'product_id', ranked.product_id,
            'name', ranked.name,
            'sku', ranked.sku,
            'free_cases', ranked.free_cases,
            'on_order_cases', ranked.on_order_cases,
            'sold_per_day', ranked.sold_per_day,
            'delivery_count', ranked.delivery_count,
            'lasts_days', ranked.lasts_days,
            'too_few', ranked.too_few,
            'should_buy', ranked.should_buy,
            'buy_cases', ranked.buy_cases
          )
          order by ranked.should_buy desc, ranked.lasts_days nulls last, ranked.name
        ),
        '[]'::jsonb
      )
      from (
        select *
        from decided
        order by should_buy desc, lasts_days nulls last, name
        limit 10
      ) as ranked
    )
  );
end;
$$;

revoke all on function public.get_accounts_overview_detail(text, date, date)
  from public, anon, service_role;
grant execute on function public.get_accounts_overview_detail(text, date, date)
  to authenticated;

comment on function public.get_accounts_overview(date, date) is
  'Read-only Accounts Overview first screen. IST days. Requires orders.verify.';
comment on function public.get_accounts_overview_detail(text, date, date) is
  'Read-only Accounts Overview tab. IST days. Requires orders.verify.';

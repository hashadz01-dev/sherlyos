-- Sales Intelligence — read-only commercial volume reporting.
-- Metric: delivered carton cases from stock_dispatch_outcome_lines after POD.
-- Does not post stock, issue invoices, or change cutover flags.
-- Salesperson grain = orders.created_by (same as M4 order reports).
-- Route grain = primary sales_routes membership (lowest visit_sequence).

insert into public.permissions (code, description)
values (
  'sales.intelligence.read',
  'Read Sales Intelligence reports: salesperson, SKU, route, and shop delivered-case volume. Does not post stock or issue invoices.'
)
on conflict (code) do nothing;

-- Admin + Accounts own commercial oversight; GM sees the same volume story for ops planning.
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'sales.intelligence.read'
where roles.code in ('admin', 'accounts', 'godown_manager')
on conflict do nothing;

create or replace function app_private.sales_intelligence_can_view()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('sales.intelligence.read')
    or app_private.has_permission('operations.monitor')
    or app_private.has_permission('orders.verify');
$$;

revoke all on function app_private.sales_intelligence_can_view()
  from public, anon, authenticated, service_role;

comment on function app_private.sales_intelligence_can_view() is
  'Sales Intelligence hub and RPCs. Dedicated grant, monitor, or order verify.';

-- Line-level delivered facts in branch/date scope. One row per outcome line.
create or replace function app_private.sales_delivered_line_facts(
  filter_branch uuid default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null
)
returns table (
  dispatch_id uuid,
  order_id uuid,
  shop_id uuid,
  branch_id uuid,
  salesperson_id uuid,
  product_id uuid,
  route_id uuid,
  delivered_at timestamptz,
  dispatched_cases integer,
  delivered_cases integer,
  undelivered_cases integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    outcome.dispatch_id,
    header.order_id,
    orders.shop_id,
    header.branch_id,
    orders.created_by as salesperson_id,
    outcome.product_id,
    primary_route.route_id,
    header.delivered_at,
    outcome.dispatched_cases,
    outcome.delivered_cases,
    outcome.undelivered_cases
  from public.stock_dispatch_outcome_lines as outcome
  join public.stock_dispatch_requests as header
    on header.id = outcome.dispatch_id
  join public.orders
    on orders.id = header.order_id
  left join lateral (
    select memberships.route_id
    from public.shop_sales_route_memberships as memberships
    join public.sales_routes as routes
      on routes.id = memberships.route_id
     and routes.is_active
    where memberships.shop_id = orders.shop_id
    order by memberships.visit_sequence, routes.sort_order, routes.code
    limit 1
  ) as primary_route on true
  where header.stock_consumed
    and header.delivered_at is not null
    and app_private.can_work_at_branch(header.branch_id)
    and (filter_branch is null or header.branch_id = filter_branch)
    and (posted_from is null or header.delivered_at >= posted_from)
    and (posted_to is null or header.delivered_at < posted_to);
$$;

revoke all on function app_private.sales_delivered_line_facts(uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

comment on function app_private.sales_delivered_line_facts(uuid, timestamptz, timestamptz) is
  'POD outcome lines in authorized branches. Route is primary membership only.';

-- ---------------------------------------------------------------------------
-- Salesperson performance
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_salesperson_report(
  filter_branch uuid default null,
  filter_salesperson uuid default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paging record;
  total integer := 0;
  rows_json jsonb := '[]'::jsonb;
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.report_assert_branch(filter_branch);
  perform app_private.report_assert_window(posted_from, posted_to);
  select * into paging from app_private.report_clamp_page(page, page_size);

  with facts as (
    select *
    from app_private.sales_delivered_line_facts(filter_branch, posted_from, posted_to)
    where filter_salesperson is null
       or salesperson_id = filter_salesperson
  ),
  aggregated as (
    select
      facts.salesperson_id,
      coalesce(nullif(btrim(profiles.full_name), ''), profiles.email, 'Unknown') as salesperson_name,
      sum(facts.delivered_cases)::integer as delivered_cases,
      sum(facts.dispatched_cases)::integer as dispatched_cases,
      sum(facts.undelivered_cases)::integer as undelivered_cases,
      count(distinct facts.shop_id)::integer as shop_count,
      count(distinct facts.order_id)::integer as order_count,
      count(distinct facts.product_id)::integer as sku_count
    from facts
    left join public.profiles on profiles.id = facts.salesperson_id
    group by facts.salesperson_id, profiles.full_name, profiles.email
  ),
  counted as (
    select count(*)::integer as total_count from aggregated
  ),
  paged as (
    select *
    from aggregated
    order by delivered_cases desc, salesperson_name asc, salesperson_id asc
    offset paging.row_offset
    limit paging.page_size
  )
  select
    counted.total_count,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'salesperson_id', paged.salesperson_id,
            'salesperson_name', paged.salesperson_name,
            'delivered_cases', paged.delivered_cases,
            'dispatched_cases', paged.dispatched_cases,
            'undelivered_cases', paged.undelivered_cases,
            'shop_count', paged.shop_count,
            'order_count', paged.order_count,
            'sku_count', paged.sku_count
          )
          order by paged.delivered_cases desc, paged.salesperson_name asc
        )
        from paged
      ),
      '[]'::jsonb
    )
  into total, rows_json
  from counted;

  return jsonb_build_object(
    'timezone', 'UTC',
    'page', paging.page,
    'page_size', paging.page_size,
    'total_count', coalesce(total, 0),
    'metric', 'delivered_cases',
    'metric_note', 'Delivered carton cases after proof of delivery. Order creator is the salesperson.',
    'rows', coalesce(rows_json, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_sales_salesperson_report(uuid, uuid, timestamptz, timestamptz, integer, integer)
  from public, anon, service_role;
grant execute on function public.list_sales_salesperson_report(uuid, uuid, timestamptz, timestamptz, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Best-selling SKUs
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_sku_report(
  filter_branch uuid default null,
  filter_route uuid default null,
  filter_shop uuid default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paging record;
  total integer := 0;
  rows_json jsonb := '[]'::jsonb;
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.report_assert_branch(filter_branch);
  perform app_private.report_assert_window(posted_from, posted_to);
  select * into paging from app_private.report_clamp_page(page, page_size);

  with facts as (
    select *
    from app_private.sales_delivered_line_facts(filter_branch, posted_from, posted_to)
    where (filter_shop is null or shop_id = filter_shop)
      and (filter_route is null or route_id = filter_route)
  ),
  aggregated as (
    select
      facts.product_id,
      products.sku as product_sku,
      products.name as product_name,
      sum(facts.delivered_cases)::integer as delivered_cases,
      sum(facts.dispatched_cases)::integer as dispatched_cases,
      count(distinct facts.shop_id)::integer as shop_count,
      count(distinct facts.order_id)::integer as order_count
    from facts
    join public.products on products.id = facts.product_id
    group by facts.product_id, products.sku, products.name
  ),
  counted as (
    select count(*)::integer as total_count from aggregated
  ),
  paged as (
    select *
    from aggregated
    order by delivered_cases desc, product_sku asc, product_id asc
    offset paging.row_offset
    limit paging.page_size
  )
  select
    counted.total_count,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'product_id', paged.product_id,
            'product_sku', paged.product_sku,
            'product_name', paged.product_name,
            'delivered_cases', paged.delivered_cases,
            'dispatched_cases', paged.dispatched_cases,
            'shop_count', paged.shop_count,
            'order_count', paged.order_count
          )
          order by paged.delivered_cases desc, paged.product_sku asc
        )
        from paged
      ),
      '[]'::jsonb
    )
  into total, rows_json
  from counted;

  return jsonb_build_object(
    'timezone', 'UTC',
    'page', paging.page,
    'page_size', paging.page_size,
    'total_count', coalesce(total, 0),
    'metric', 'delivered_cases',
    'rows', coalesce(rows_json, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_sales_sku_report(uuid, uuid, uuid, timestamptz, timestamptz, integer, integer)
  from public, anon, service_role;
grant execute on function public.list_sales_sku_report(uuid, uuid, uuid, timestamptz, timestamptz, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Area / sales-route report
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_route_report(
  filter_branch uuid default null,
  filter_route uuid default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paging record;
  total integer := 0;
  rows_json jsonb := '[]'::jsonb;
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.report_assert_branch(filter_branch);
  perform app_private.report_assert_window(posted_from, posted_to);
  select * into paging from app_private.report_clamp_page(page, page_size);

  with facts as (
    select *
    from app_private.sales_delivered_line_facts(filter_branch, posted_from, posted_to)
    where filter_route is null or route_id = filter_route
  ),
  aggregated as (
    select
      facts.route_id,
      coalesce(routes.code, 'UNASSIGNED') as route_code,
      coalesce(routes.name, 'No sales route') as route_name,
      routes.weekday,
      sum(facts.delivered_cases)::integer as delivered_cases,
      sum(facts.dispatched_cases)::integer as dispatched_cases,
      count(distinct facts.shop_id)::integer as shop_count,
      count(distinct facts.order_id)::integer as order_count,
      count(distinct facts.product_id)::integer as sku_count
    from facts
    left join public.sales_routes as routes on routes.id = facts.route_id
    group by facts.route_id, routes.code, routes.name, routes.weekday
  ),
  counted as (
    select count(*)::integer as total_count from aggregated
  ),
  paged as (
    select *
    from aggregated
    order by delivered_cases desc, route_code asc
    offset paging.row_offset
    limit paging.page_size
  )
  select
    counted.total_count,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'route_id', paged.route_id,
            'route_code', paged.route_code,
            'route_name', paged.route_name,
            'weekday', paged.weekday,
            'delivered_cases', paged.delivered_cases,
            'dispatched_cases', paged.dispatched_cases,
            'shop_count', paged.shop_count,
            'order_count', paged.order_count,
            'sku_count', paged.sku_count
          )
          order by paged.delivered_cases desc, paged.route_code asc
        )
        from paged
      ),
      '[]'::jsonb
    )
  into total, rows_json
  from counted;

  return jsonb_build_object(
    'timezone', 'UTC',
    'page', paging.page,
    'page_size', paging.page_size,
    'total_count', coalesce(total, 0),
    'metric', 'delivered_cases',
    'metric_note', 'Each shop counts on its primary sales route (lowest visit sequence).',
    'rows', coalesce(rows_json, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_sales_route_report(uuid, uuid, timestamptz, timestamptz, integer, integer)
  from public, anon, service_role;
grant execute on function public.list_sales_route_report(uuid, uuid, timestamptz, timestamptz, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Shop-wise volume
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_shop_report(
  filter_branch uuid default null,
  filter_route uuid default null,
  filter_salesperson uuid default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paging record;
  total integer := 0;
  rows_json jsonb := '[]'::jsonb;
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.report_assert_branch(filter_branch);
  perform app_private.report_assert_window(posted_from, posted_to);
  select * into paging from app_private.report_clamp_page(page, page_size);

  with facts as (
    select *
    from app_private.sales_delivered_line_facts(filter_branch, posted_from, posted_to)
    where (filter_route is null or route_id = filter_route)
      and (filter_salesperson is null or salesperson_id = filter_salesperson)
  ),
  aggregated as (
    select
      facts.shop_id,
      shops.name as shop_name,
      facts.route_id,
      coalesce(routes.code, 'UNASSIGNED') as route_code,
      coalesce(routes.name, 'No sales route') as route_name,
      sum(facts.delivered_cases)::integer as delivered_cases,
      sum(facts.dispatched_cases)::integer as dispatched_cases,
      sum(facts.undelivered_cases)::integer as undelivered_cases,
      count(distinct facts.order_id)::integer as order_count,
      count(distinct facts.product_id)::integer as sku_count,
      count(distinct facts.salesperson_id)::integer as salesperson_count
    from facts
    join public.shops on shops.id = facts.shop_id
    left join public.sales_routes as routes on routes.id = facts.route_id
    group by
      facts.shop_id,
      shops.name,
      facts.route_id,
      routes.code,
      routes.name
  ),
  counted as (
    select count(*)::integer as total_count from aggregated
  ),
  paged as (
    select *
    from aggregated
    order by delivered_cases desc, shop_name asc, shop_id asc
    offset paging.row_offset
    limit paging.page_size
  )
  select
    counted.total_count,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'shop_id', paged.shop_id,
            'shop_name', paged.shop_name,
            'route_id', paged.route_id,
            'route_code', paged.route_code,
            'route_name', paged.route_name,
            'delivered_cases', paged.delivered_cases,
            'dispatched_cases', paged.dispatched_cases,
            'undelivered_cases', paged.undelivered_cases,
            'order_count', paged.order_count,
            'sku_count', paged.sku_count,
            'salesperson_count', paged.salesperson_count,
            'href', '/masters/shops/' || paged.shop_id::text
          )
          order by paged.delivered_cases desc, paged.shop_name asc
        )
        from paged
      ),
      '[]'::jsonb
    )
  into total, rows_json
  from counted;

  return jsonb_build_object(
    'timezone', 'UTC',
    'page', paging.page,
    'page_size', paging.page_size,
    'total_count', coalesce(total, 0),
    'metric', 'delivered_cases',
    'rows', coalesce(rows_json, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_sales_shop_report(uuid, uuid, uuid, timestamptz, timestamptz, integer, integer)
  from public, anon, service_role;
grant execute on function public.list_sales_shop_report(uuid, uuid, uuid, timestamptz, timestamptz, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Best-selling SKU per shop
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_shop_sku_report(
  filter_branch uuid default null,
  filter_route uuid default null,
  filter_shop uuid default null,
  top_n integer default 5,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  paging record;
  safe_top integer := least(greatest(coalesce(top_n, 5), 1), 50);
  total integer := 0;
  rows_json jsonb := '[]'::jsonb;
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.report_assert_branch(filter_branch);
  perform app_private.report_assert_window(posted_from, posted_to);
  select * into paging from app_private.report_clamp_page(page, page_size);

  with facts as (
    select *
    from app_private.sales_delivered_line_facts(filter_branch, posted_from, posted_to)
    where (filter_shop is null or shop_id = filter_shop)
      and (filter_route is null or route_id = filter_route)
  ),
  aggregated as (
    select
      facts.shop_id,
      shops.name as shop_name,
      facts.product_id,
      products.sku as product_sku,
      products.name as product_name,
      sum(facts.delivered_cases)::integer as delivered_cases,
      sum(facts.dispatched_cases)::integer as dispatched_cases,
      count(distinct facts.order_id)::integer as order_count
    from facts
    join public.shops on shops.id = facts.shop_id
    join public.products on products.id = facts.product_id
    group by
      facts.shop_id,
      shops.name,
      facts.product_id,
      products.sku,
      products.name
  ),
  ranked as (
    select
      aggregated.*,
      dense_rank() over (
        partition by aggregated.shop_id
        order by aggregated.delivered_cases desc, aggregated.product_sku asc
      )::integer as rank_in_shop
    from aggregated
  ),
  filtered as (
    select *
    from ranked
    where rank_in_shop <= safe_top
  ),
  counted as (
    select count(*)::integer as total_count from filtered
  ),
  paged as (
    select *
    from filtered
    order by shop_name asc, rank_in_shop asc, product_sku asc
    offset paging.row_offset
    limit paging.page_size
  )
  select
    counted.total_count,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'shop_id', paged.shop_id,
            'shop_name', paged.shop_name,
            'product_id', paged.product_id,
            'product_sku', paged.product_sku,
            'product_name', paged.product_name,
            'delivered_cases', paged.delivered_cases,
            'dispatched_cases', paged.dispatched_cases,
            'order_count', paged.order_count,
            'rank_in_shop', paged.rank_in_shop,
            'href', '/masters/shops/' || paged.shop_id::text
          )
          order by paged.shop_name asc, paged.rank_in_shop asc, paged.product_sku asc
        )
        from paged
      ),
      '[]'::jsonb
    )
  into total, rows_json
  from counted;

  return jsonb_build_object(
    'timezone', 'UTC',
    'page', paging.page,
    'page_size', paging.page_size,
    'total_count', coalesce(total, 0),
    'top_n', safe_top,
    'metric', 'delivered_cases',
    'rows', coalesce(rows_json, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_sales_shop_sku_report(uuid, uuid, uuid, integer, timestamptz, timestamptz, integer, integer)
  from public, anon, service_role;
grant execute on function public.list_sales_shop_sku_report(uuid, uuid, uuid, integer, timestamptz, timestamptz, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Route options for filters (active sales routes)
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_intelligence_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'routes',
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', sales_routes.id,
            'code', sales_routes.code,
            'name', sales_routes.name,
            'weekday', sales_routes.weekday
          )
          order by sales_routes.sort_order, sales_routes.code
        )
        from public.sales_routes
        where sales_routes.is_active
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.list_sales_intelligence_options()
  from public, anon, service_role;
grant execute on function public.list_sales_intelligence_options()
  to authenticated;

-- ---------------------------------------------------------------------------
-- CSV export (same auth as list RPCs; 5000-row cap)
-- ---------------------------------------------------------------------------

create or replace function public.export_sales_intelligence_report(
  report_kind text,
  filter_branch uuid default null,
  filter_route uuid default null,
  filter_shop uuid default null,
  filter_salesperson uuid default null,
  top_n integer default 5,
  posted_from timestamptz default null,
  posted_to timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := btrim(coalesce(report_kind, ''));
  payload jsonb;
  header text;
  body text := '';
  row_count integer := 0;
  truncated boolean := false;
  item jsonb;
  page_no integer := 1;
  total integer := 0;
  export_cap integer := 5000;
begin
  perform app_private.report_require_auth();
  if not app_private.sales_intelligence_can_view() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if cleaned not in (
    'salesperson', 'sku', 'route', 'shop', 'shop_sku'
  ) then
    raise exception 'report kind is invalid' using errcode = '23514';
  end if;

  if cleaned = 'salesperson' then
    header := 'salesperson_name,delivered_cases,dispatched_cases,undelivered_cases,shop_count,order_count,sku_count';
  elsif cleaned = 'sku' then
    header := 'product_sku,product_name,delivered_cases,dispatched_cases,shop_count,order_count';
  elsif cleaned = 'route' then
    header := 'route_code,route_name,weekday,delivered_cases,dispatched_cases,shop_count,order_count,sku_count';
  elsif cleaned = 'shop' then
    header := 'shop_name,route_code,route_name,delivered_cases,dispatched_cases,undelivered_cases,order_count,sku_count';
  else
    header := 'shop_name,rank_in_shop,product_sku,product_name,delivered_cases,dispatched_cases,order_count';
  end if;

  loop
    payload := case cleaned
      when 'salesperson' then public.list_sales_salesperson_report(
        filter_branch, filter_salesperson, posted_from, posted_to, page_no, 100
      )
      when 'sku' then public.list_sales_sku_report(
        filter_branch, filter_route, filter_shop, posted_from, posted_to, page_no, 100
      )
      when 'route' then public.list_sales_route_report(
        filter_branch, filter_route, posted_from, posted_to, page_no, 100
      )
      when 'shop' then public.list_sales_shop_report(
        filter_branch, filter_route, filter_salesperson, posted_from, posted_to, page_no, 100
      )
      else public.list_sales_shop_sku_report(
        filter_branch, filter_route, filter_shop, top_n, posted_from, posted_to, page_no, 100
      )
    end;
    total := coalesce((payload ->> 'total_count')::integer, 0);

    for item in select value from jsonb_array_elements(coalesce(payload -> 'rows', '[]'::jsonb))
    loop
      row_count := row_count + 1;
      if row_count > export_cap then
        truncated := true;
        exit;
      end if;

      if cleaned = 'salesperson' then
        body := body || E'\n' || concat_ws(',',
          app_private.report_csv_cell(item ->> 'salesperson_name'),
          app_private.report_csv_cell(item ->> 'delivered_cases'),
          app_private.report_csv_cell(item ->> 'dispatched_cases'),
          app_private.report_csv_cell(item ->> 'undelivered_cases'),
          app_private.report_csv_cell(item ->> 'shop_count'),
          app_private.report_csv_cell(item ->> 'order_count'),
          app_private.report_csv_cell(item ->> 'sku_count')
        );
      elsif cleaned = 'sku' then
        body := body || E'\n' || concat_ws(',',
          app_private.report_csv_cell(item ->> 'product_sku'),
          app_private.report_csv_cell(item ->> 'product_name'),
          app_private.report_csv_cell(item ->> 'delivered_cases'),
          app_private.report_csv_cell(item ->> 'dispatched_cases'),
          app_private.report_csv_cell(item ->> 'shop_count'),
          app_private.report_csv_cell(item ->> 'order_count')
        );
      elsif cleaned = 'route' then
        body := body || E'\n' || concat_ws(',',
          app_private.report_csv_cell(item ->> 'route_code'),
          app_private.report_csv_cell(item ->> 'route_name'),
          app_private.report_csv_cell(item ->> 'weekday'),
          app_private.report_csv_cell(item ->> 'delivered_cases'),
          app_private.report_csv_cell(item ->> 'dispatched_cases'),
          app_private.report_csv_cell(item ->> 'shop_count'),
          app_private.report_csv_cell(item ->> 'order_count'),
          app_private.report_csv_cell(item ->> 'sku_count')
        );
      elsif cleaned = 'shop' then
        body := body || E'\n' || concat_ws(',',
          app_private.report_csv_cell(item ->> 'shop_name'),
          app_private.report_csv_cell(item ->> 'route_code'),
          app_private.report_csv_cell(item ->> 'route_name'),
          app_private.report_csv_cell(item ->> 'delivered_cases'),
          app_private.report_csv_cell(item ->> 'dispatched_cases'),
          app_private.report_csv_cell(item ->> 'undelivered_cases'),
          app_private.report_csv_cell(item ->> 'order_count'),
          app_private.report_csv_cell(item ->> 'sku_count')
        );
      else
        body := body || E'\n' || concat_ws(',',
          app_private.report_csv_cell(item ->> 'shop_name'),
          app_private.report_csv_cell(item ->> 'rank_in_shop'),
          app_private.report_csv_cell(item ->> 'product_sku'),
          app_private.report_csv_cell(item ->> 'product_name'),
          app_private.report_csv_cell(item ->> 'delivered_cases'),
          app_private.report_csv_cell(item ->> 'dispatched_cases'),
          app_private.report_csv_cell(item ->> 'order_count')
        );
      end if;
    end loop;

    exit when truncated or page_no * 100 >= total or coalesce(jsonb_array_length(payload -> 'rows'), 0) = 0;
    page_no := page_no + 1;
  end loop;

  return jsonb_build_object(
    'timezone', 'UTC',
    'report_kind', cleaned,
    'row_count', least(row_count, export_cap),
    'total_count', total,
    'truncated', truncated,
    'csv', header || body
  );
end;
$$;

revoke all on function public.export_sales_intelligence_report(
  text, uuid, uuid, uuid, uuid, integer, timestamptz, timestamptz
) from public, anon, service_role;
grant execute on function public.export_sales_intelligence_report(
  text, uuid, uuid, uuid, uuid, integer, timestamptz, timestamptz
) to authenticated;

comment on function public.export_sales_intelligence_report(
  text, uuid, uuid, uuid, uuid, integer, timestamptz, timestamptz
) is
  'CSV export for Sales Intelligence kinds. Reuses list RPCs; 5000-row cap.';

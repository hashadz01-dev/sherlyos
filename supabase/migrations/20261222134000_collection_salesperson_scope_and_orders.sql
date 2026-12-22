-- Collection board: a salesperson sees only shops assigned to them.
-- Accounts/Admin still monitor every shop they can already view.
-- Each shop row also carries its delivered orders so the board can nest
-- the collectible amounts under the shop tab.

create or replace function app_private.can_monitor_all_collections()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select app_private.has_permission('shops.read_all'))
    or (select app_private.has_permission('shops.assign'));
$$;

revoke all on function app_private.can_monitor_all_collections()
  from public, anon, authenticated, service_role;

create or replace function app_private.can_access_collection_shop(p_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select app_private.has_permission('collections.read'))
    and exists (
      select 1
      from public.shops
      where shops.id = p_shop_id
        and (
          -- Accounts and Admin monitor every shop already in their shop scope.
          (
            (select app_private.can_monitor_all_collections())
            and (
              (select app_private.has_permission('shops.assign'))
              or (
                (select app_private.has_permission('shops.read_all'))
                and shops.is_active
              )
            )
          )
          -- A salesperson collects only shops assigned to that login.
          or (select app_private.salesperson_assigned_to_shop(shops.id))
        )
    );
$$;

revoke all on function app_private.can_access_collection_shop(uuid)
  from public, anon, authenticated, service_role;

create or replace function app_private.shop_delivered_collection_orders(p_shop_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'dispatch_id', stock_dispatch_requests.id,
        'order_id', orders.id,
        'order_number', orders.order_number,
        'delivered_at', stock_dispatch_requests.delivered_at,
        'invoice_note_id', invoice_notes.id,
        'invoice_note_number', invoice_notes.note_number,
        'invoice_status', invoice_notes.status,
        'amount', app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id),
        'amount_available', app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is not null,
        'on_ledger', app_private.delivered_dispatch_on_ledger(stock_dispatch_requests.id)
      )
      order by stock_dispatch_requests.delivered_at desc nulls last, orders.order_number
    ),
    '[]'::jsonb
  )
  from public.stock_dispatch_requests
  join public.orders on orders.id = stock_dispatch_requests.order_id
  left join public.invoice_notes
    on invoice_notes.dispatch_id = stock_dispatch_requests.id
   and invoice_notes.status in ('draft', 'submitted', 'reviewed')
  where orders.shop_id = p_shop_id
    and stock_dispatch_requests.status = 'delivered';
$$;

revoke all on function app_private.shop_delivered_collection_orders(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.list_shop_collections(
  p_search text default null,
  p_route_id uuid default null,
  p_view text default 'due'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  needle text := nullif(btrim(coalesce(p_search, '')), '');
  view_name text := lower(btrim(coalesce(p_view, 'due')));
  see_all_shops boolean;
  payload jsonb;
begin
  if actor is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (select app_private.has_permission('collections.read')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if view_name not in ('due', 'cleared', 'all') then
    raise exception 'collection view must be due, cleared, or all' using errcode = '23514';
  end if;

  -- Salesperson logins never inherit the Accounts/Admin all-shop board.
  see_all_shops := (select app_private.can_monitor_all_collections());

  payload := (
    with visible_shops as (
      select shops.id, shops.name, shops.phone, shops.is_active
      from public.shops
      where (select app_private.can_access_collection_shop(shops.id))
        and (
          see_all_shops
          or (select app_private.salesperson_assigned_to_shop(shops.id))
        )
        and (
          view_name = 'all'
          or exists (
            select 1
            from public.orders
            join public.stock_dispatch_requests
              on stock_dispatch_requests.order_id = orders.id
            where orders.shop_id = shops.id
              and stock_dispatch_requests.status = 'delivered'
          )
          or exists (
            select 1
            from public.shop_financial_events
            where shop_financial_events.shop_id = shops.id
          )
          or exists (
            select 1
            from public.shop_payment_receipts
            where shop_payment_receipts.shop_id = shops.id
          )
        )
    ),
    shop_routes as (
      select distinct on (shop_sales_route_memberships.shop_id)
        shop_sales_route_memberships.shop_id,
        sales_routes.id as route_id,
        sales_routes.name as route_name,
        sales_routes.route_list,
        shop_sales_route_memberships.visit_sequence
      from public.shop_sales_route_memberships
      join public.sales_routes on sales_routes.id = shop_sales_route_memberships.route_id
      where sales_routes.is_active
      order by
        shop_sales_route_memberships.shop_id,
        shop_sales_route_memberships.visit_sequence,
        sales_routes.name
    ),
    shop_people as (
      select
        shop_salesperson_assignments.shop_id,
        string_agg(coalesce(profiles.full_name, 'Salesperson'), ', ' order by profiles.full_name) as salesperson_names
      from public.shop_salesperson_assignments
      join public.profiles on profiles.id = shop_salesperson_assignments.salesperson_id
      where shop_salesperson_assignments.is_active
      group by shop_salesperson_assignments.shop_id
    ),
    snapshots as (
      select
        visible_shops.id as shop_id,
        visible_shops.name as shop_name,
        visible_shops.phone,
        visible_shops.is_active,
        shop_routes.route_id,
        shop_routes.route_name,
        shop_routes.route_list,
        shop_routes.visit_sequence,
        shop_people.salesperson_names,
        app_private.shop_collection_snapshot(visible_shops.id) as snapshot
      from visible_shops
      left join shop_routes on shop_routes.shop_id = visible_shops.id
      left join shop_people on shop_people.shop_id = visible_shops.id
      where (p_route_id is null or exists (
        select 1
        from public.shop_sales_route_memberships
        where shop_sales_route_memberships.shop_id = visible_shops.id
          and shop_sales_route_memberships.route_id = p_route_id
      ))
        and (
          needle is null
          or visible_shops.name ilike '%' || needle || '%'
          or coalesce(shop_routes.route_name, '') ilike '%' || needle || '%'
          or coalesce(shop_routes.route_list, '') ilike '%' || needle || '%'
          or coalesce(shop_people.salesperson_names, '') ilike '%' || needle || '%'
        )
    ),
    filtered as (
      select *
      from snapshots
      where
        case view_name
          when 'due' then
            coalesce((snapshot ->> 'yet_to_collect')::numeric, 0) > 0
            or coalesce((snapshot ->> 'missing_amount_count')::integer, 0) > 0
          when 'cleared' then
            coalesce((snapshot ->> 'delivered_count')::integer, 0) > 0
            and coalesce((snapshot ->> 'yet_to_collect')::numeric, 0) = 0
            and coalesce((snapshot ->> 'missing_amount_count')::integer, 0) = 0
          else
            true
        end
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'shop_id', filtered.shop_id,
          'shop_name', filtered.shop_name,
          'phone', filtered.phone,
          'is_active', filtered.is_active,
          'route_id', filtered.route_id,
          'route_name', filtered.route_name,
          'route_list', filtered.route_list,
          'visit_sequence', filtered.visit_sequence,
          'salesperson_names', filtered.salesperson_names,
          'delivered_amount', filtered.snapshot -> 'delivered_amount',
          'delivered_amount_available', filtered.snapshot -> 'delivered_amount_available',
          'delivered_count', filtered.snapshot -> 'delivered_count',
          'missing_amount_count', filtered.snapshot -> 'missing_amount_count',
          'collected_amount', filtered.snapshot -> 'collected_amount',
          'tab_balance', filtered.snapshot -> 'tab_balance',
          'yet_to_collect', filtered.snapshot -> 'yet_to_collect',
          'tab_cleared', filtered.snapshot -> 'tab_cleared',
          'orders', app_private.shop_delivered_collection_orders(filtered.shop_id)
        )
        order by
          coalesce((filtered.snapshot ->> 'yet_to_collect')::numeric, 0) desc,
          filtered.route_list,
          filtered.route_name,
          filtered.visit_sequence,
          filtered.shop_name
      ),
      '[]'::jsonb
    )
    from filtered
  );

  return jsonb_build_object(
    'can_record', (select app_private.has_permission('collections.record')),
    'scoped_to_assigned_shops', not see_all_shops,
    'shops', payload
  );
end;
$$;

revoke all on function public.list_shop_collections(text, uuid, text) from public, anon;
grant execute on function public.list_shop_collections(text, uuid, text) to authenticated;

comment on function public.list_shop_collections(text, uuid, text) is
  'Collection board. Salesperson sees assigned route shops only; Accounts and Admin monitor shops they can view.';

create or replace function public.get_shop_collection(p_shop_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  shop_row public.shops;
  snapshot jsonb;
  orders jsonb;
  receipts jsonb;
  route_name text;
  route_list text;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (select app_private.can_access_collection_shop(p_shop_id)) then
    raise exception 'shop not found' using errcode = '42501';
  end if;

  select shops.* into shop_row from public.shops where shops.id = p_shop_id;
  snapshot := app_private.shop_collection_snapshot(p_shop_id);
  orders := app_private.shop_delivered_collection_orders(p_shop_id);

  select sales_routes.name, sales_routes.route_list
  into route_name, route_list
  from public.shop_sales_route_memberships
  join public.sales_routes on sales_routes.id = shop_sales_route_memberships.route_id
  where shop_sales_route_memberships.shop_id = p_shop_id
    and sales_routes.is_active
  order by shop_sales_route_memberships.visit_sequence, sales_routes.name
  limit 1;

  receipts := (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', shop_payment_receipts.id,
          'receipt_number', shop_payment_receipts.receipt_number,
          'payment_method', shop_payment_receipts.payment_method,
          'amount', shop_payment_receipts.amount,
          'received_on', shop_payment_receipts.received_on,
          'reference_text', shop_payment_receipts.reference_text,
          'notes', shop_payment_receipts.notes,
          'posted_at', shop_payment_receipts.posted_at,
          'posted_by_name', profiles.full_name
        )
        order by shop_payment_receipts.received_on desc, shop_payment_receipts.posted_at desc
      ),
      '[]'::jsonb
    )
    from public.shop_payment_receipts
    left join public.profiles on profiles.id = shop_payment_receipts.posted_by
    where shop_payment_receipts.shop_id = p_shop_id
  );

  return jsonb_build_object(
    'can_record', (select app_private.has_permission('collections.record')),
    'shop', jsonb_build_object(
      'id', shop_row.id,
      'name', shop_row.name,
      'phone', shop_row.phone,
      'address', shop_row.address,
      'is_active', shop_row.is_active,
      'route_name', route_name,
      'route_list', route_list
    ),
    'summary', snapshot,
    'orders', orders,
    'receipts', receipts
  );
end;
$$;

revoke all on function public.get_shop_collection(uuid) from public, anon;
grant execute on function public.get_shop_collection(uuid) to authenticated;

notify pgrst, 'reload schema';

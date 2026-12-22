-- Shop cash collection. Salesperson (or Accounts) records cash collected from
-- route shops after delivery. Receipts post onto the existing append-only shop
-- ledger so the shop tab drops and can clear. Accounts and Admin can monitor
-- collected vs yet-to-collect amounts. Does not issue tax documents.

insert into public.permissions (code, description)
values
  (
    'collections.read',
    'View shop collection tabs: delivered amounts, cash collected, and outstanding balances.'
  ),
  (
    'collections.record',
    'Record cash collected from a shop onto the shop sales ledger.'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code in ('collections.read', 'collections.record')
where roles.code in ('salesperson', 'accounts')
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'collections.read'
where roles.code = 'admin'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Visibility: Accounts/Admin see every shop they can already view; a
-- salesperson sees shops assigned to them.
-- ---------------------------------------------------------------------------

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
          (select app_private.has_permission('shops.assign'))
          or (
            (select app_private.has_permission('shops.read_all'))
            and shops.is_active
          )
          or (select app_private.salesperson_assigned_to_shop(shops.id))
        )
    );
$$;

revoke all on function app_private.can_access_collection_shop(uuid)
  from public, anon, authenticated, service_role;

-- Price delivered carton cases when Accounts has not prepared an invoice note.
-- Returns null when any delivered line has no catalog price, so a partial sum
-- is never treated as the collectible amount.
create or replace function app_private.priced_delivered_dispatch_amount(p_dispatch_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  shop_id uuid;
  as_of date;
  line_count integer;
  missing_count integer;
  total numeric;
begin
  select orders.shop_id,
    (coalesce(stock_dispatch_requests.delivered_at, stock_dispatch_requests.dispatched_at, stock_dispatch_requests.created_at)
      at time zone 'Asia/Kolkata')::date
  into shop_id, as_of
  from public.stock_dispatch_requests
  join public.orders on orders.id = stock_dispatch_requests.order_id
  where stock_dispatch_requests.id = p_dispatch_id;

  if shop_id is null then
    return null;
  end if;

  select
    count(*),
    count(*) filter (
      where priced.line_amount is null
    ),
    sum(priced.line_amount)
  into line_count, missing_count, total
  from public.stock_dispatch_outcome_lines
  join public.products on products.id = stock_dispatch_outcome_lines.product_id
  left join lateral (
    select
      case
        when unit_price.unit_amount is null
          or products.billed_units_per_case is null
          or products.billed_units_per_case <= 0
          then null
        else round(
          stock_dispatch_outcome_lines.delivered_cases
            * products.billed_units_per_case
            * unit_price.unit_amount,
          2
        )
      end as line_amount
    from (
      select app_private.delivery_note_unit_price(products.id, shop_id, as_of) as unit_amount
    ) unit_price
  ) priced on true
  where stock_dispatch_outcome_lines.dispatch_id = p_dispatch_id
    and stock_dispatch_outcome_lines.delivered_cases > 0;

  if line_count = 0 or missing_count > 0 then
    return null;
  end if;

  return total;
end;
$$;

revoke all on function app_private.priced_delivered_dispatch_amount(uuid)
  from public, anon, authenticated, service_role;

-- Collectible amount for one delivered dispatch. Prefer the open invoice-note
-- total (already priced). Fall back to catalog pricing of delivered cases.
create or replace function app_private.delivered_dispatch_collection_amount(p_dispatch_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  invoice_total numeric;
begin
  select invoice_notes.grand_total
  into invoice_total
  from public.invoice_notes
  where invoice_notes.dispatch_id = p_dispatch_id
    and invoice_notes.status in ('draft', 'submitted', 'reviewed')
  order by invoice_notes.created_at desc
  limit 1;

  if invoice_total is not null then
    return invoice_total;
  end if;

  return app_private.priced_delivered_dispatch_amount(p_dispatch_id);
end;
$$;

revoke all on function app_private.delivered_dispatch_collection_amount(uuid)
  from public, anon, authenticated, service_role;

-- True when the reviewed invoice is already on the shop ledger, so the
-- delivered amount must not be added to the tab a second time.
create or replace function app_private.delivered_dispatch_on_ledger(p_dispatch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.invoice_notes
    join public.shop_financial_events
      on shop_financial_events.source_type = 'invoice_note'
     and shop_financial_events.source_id = invoice_notes.id
     and shop_financial_events.event_type = 'invoice_note_reviewed'
    where invoice_notes.dispatch_id = p_dispatch_id
      and invoice_notes.status = 'reviewed'
  );
$$;

revoke all on function app_private.delivered_dispatch_on_ledger(uuid)
  from public, anon, authenticated, service_role;

-- Shop-level collection figures used by the list and the shop tab.
create or replace function app_private.shop_collection_snapshot(p_shop_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  delivered_amount numeric := 0;
  delivered_available boolean := true;
  delivered_count integer := 0;
  missing_amount_count integer := 0;
  unposted_delivered numeric := 0;
  collected_amount numeric := 0;
  ledger_balance numeric := 0;
  tab_balance numeric := 0;
  yet_to_collect numeric := 0;
  dispatch_row record;
  order_amount numeric;
begin
  for dispatch_row in
    select stock_dispatch_requests.id
    from public.stock_dispatch_requests
    join public.orders on orders.id = stock_dispatch_requests.order_id
    where orders.shop_id = p_shop_id
      and stock_dispatch_requests.status = 'delivered'
  loop
    delivered_count := delivered_count + 1;
    order_amount := app_private.delivered_dispatch_collection_amount(dispatch_row.id);
    if order_amount is null then
      delivered_available := false;
      missing_amount_count := missing_amount_count + 1;
    else
      delivered_amount := delivered_amount + order_amount;
      if not app_private.delivered_dispatch_on_ledger(dispatch_row.id) then
        unposted_delivered := unposted_delivered + order_amount;
      end if;
    end if;
  end loop;

  select coalesce(sum(shop_payment_receipts.amount), 0)
  into collected_amount
  from public.shop_payment_receipts
  where shop_payment_receipts.shop_id = p_shop_id;

  select coalesce(sum(shop_financial_events.signed_amount), 0)
  into ledger_balance
  from public.shop_financial_events
  where shop_financial_events.shop_id = p_shop_id;

  -- Tab = posted ledger plus delivered amounts Accounts has not billed yet.
  -- Collecting cash posts a receipt, which reduces this figure and can clear it.
  tab_balance := round(ledger_balance + unposted_delivered, 2);
  yet_to_collect := greatest(tab_balance, 0);

  return jsonb_build_object(
    'delivered_amount', case when delivered_available then delivered_amount else null end,
    'delivered_amount_available', delivered_available,
    'delivered_count', delivered_count,
    'missing_amount_count', missing_amount_count,
    'unposted_delivered_amount', unposted_delivered,
    'collected_amount', collected_amount,
    'ledger_balance', ledger_balance,
    'tab_balance', tab_balance,
    'yet_to_collect', yet_to_collect,
    'tab_cleared', yet_to_collect = 0 and delivered_count > 0
  );
end;
$$;

revoke all on function app_private.shop_collection_snapshot(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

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

  see_all_shops :=
    (select app_private.has_permission('shops.read_all'))
    or (select app_private.has_permission('shops.assign'));

  payload := (
    with visible_shops as (
      select shops.id, shops.name, shops.phone, shops.is_active
      from public.shops
      where (select app_private.can_access_collection_shop(shops.id))
        and (
          see_all_shops
          or (select app_private.salesperson_assigned_to_shop(shops.id))
        )
        -- Due/cleared boards only snapshot shops that already have a delivery,
        -- ledger row, or receipt. "All" still lists every route shop.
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
            -- All route shops for a salesperson; Accounts/Admin see every visible shop.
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
          'tab_cleared', filtered.snapshot -> 'tab_cleared'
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
    'shops', payload
  );
end;
$$;

revoke all on function public.list_shop_collections(text, uuid, text) from public, anon;
grant execute on function public.list_shop_collections(text, uuid, text) to authenticated;

comment on function public.list_shop_collections(text, uuid, text) is
  'Collection board. Salesperson sees assigned route shops; Accounts and Admin see shops they can view.';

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

  select sales_routes.name, sales_routes.route_list
  into route_name, route_list
  from public.shop_sales_route_memberships
  join public.sales_routes on sales_routes.id = shop_sales_route_memberships.route_id
  where shop_sales_route_memberships.shop_id = p_shop_id
    and sales_routes.is_active
  order by shop_sales_route_memberships.visit_sequence, sales_routes.name
  limit 1;

  orders := (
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
      and stock_dispatch_requests.status = 'delivered'
  );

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

comment on function public.get_shop_collection(uuid) is
  'One shop collection tab: delivered orders, receipts, collected, yet to collect, and outstanding tab.';

-- Routes the caller can filter the collection board by.
create or replace function public.list_collection_routes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (select app_private.has_permission('collections.read')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', sales_routes.id,
          'name', sales_routes.name,
          'route_list', sales_routes.route_list,
          'weekday', sales_routes.weekday
        )
        order by sales_routes.route_list, sales_routes.sort_order, sales_routes.name
      )
      from public.sales_routes
      where sales_routes.is_active
        and exists (
          select 1
          from public.shop_sales_route_memberships
          where shop_sales_route_memberships.route_id = sales_routes.id
            and (select app_private.can_access_collection_shop(shop_sales_route_memberships.shop_id))
        )
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_collection_routes() from public, anon;
grant execute on function public.list_collection_routes() to authenticated;

-- ---------------------------------------------------------------------------
-- Record collected cash. Writes the same receipt + ledger event Accounts uses
-- on the shop Payments tab, scoped by collections.record.
-- ---------------------------------------------------------------------------

create or replace function public.record_shop_collection(
  p_shop_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_received_on date,
  p_reference_text text default null,
  p_notes text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  cleaned_method text := lower(btrim(coalesce(p_payment_method, '')));
  cleaned_ref text := nullif(btrim(coalesce(p_reference_text, '')), '');
  cleaned_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  idem text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  receipt public.shop_payment_receipts;
  event_id uuid;
  receipt_no text;
  snapshot jsonb;
begin
  if actor is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (select app_private.has_permission('collections.record')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if not (select app_private.can_access_collection_shop(p_shop_id)) then
    raise exception 'shop not found' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'collection amount must be greater than zero' using errcode = '23514';
  end if;
  if cleaned_method not in ('cash', 'bank', 'upi') then
    raise exception 'payment method must be cash, bank, or upi' using errcode = '23514';
  end if;
  if p_received_on is null then
    raise exception 'received on date is required' using errcode = '23514';
  end if;

  if idem is null then
    idem := 'collect:' || p_shop_id::text || ':' || gen_random_uuid()::text;
  end if;

  select shop_payment_receipts.*
  into receipt
  from public.shop_payment_receipts
  where shop_payment_receipts.idempotency_key = idem;

  if receipt.id is not null then
    snapshot := app_private.shop_collection_snapshot(p_shop_id);
    return jsonb_build_object(
      'id', receipt.id,
      'shop_id', receipt.shop_id,
      'receipt_number', receipt.receipt_number,
      'payment_method', receipt.payment_method,
      'amount', receipt.amount,
      'received_on', receipt.received_on,
      'reference_text', receipt.reference_text,
      'notes', receipt.notes,
      'posted_at', receipt.posted_at,
      'replayed', true,
      'summary', snapshot
    );
  end if;

  receipt_no := 'RCPT-' || lpad(nextval('public.shop_payment_receipt_seq')::text, 6, '0');

  insert into public.shop_payment_receipts (
    shop_id,
    receipt_number,
    payment_method,
    amount,
    received_on,
    reference_text,
    notes,
    posted_by,
    idempotency_key
  )
  values (
    p_shop_id,
    receipt_no,
    cleaned_method,
    round(p_amount, 2),
    p_received_on,
    cleaned_ref,
    cleaned_notes,
    actor,
    idem
  )
  returning * into receipt;

  event_id := app_private.post_shop_financial_event(
    p_shop_id,
    'payment_receipt',
    -receipt.amount,
    receipt.received_on,
    receipt.receipt_number,
    'Cash collected (' || receipt.payment_method || ')',
    receipt.notes,
    'payment_receipt',
    receipt.id,
    receipt.id,
    actor,
    'payment_receipt:' || receipt.id::text
  );

  perform app_private.write_audit(
    actor,
    'record_shop_collection',
    'shop_payment_receipts',
    receipt.id,
    jsonb_build_object(
      'shop_id', receipt.shop_id,
      'amount', receipt.amount,
      'method', receipt.payment_method,
      'event_id', event_id
    )
  );

  snapshot := app_private.shop_collection_snapshot(p_shop_id);

  return jsonb_build_object(
    'id', receipt.id,
    'shop_id', receipt.shop_id,
    'receipt_number', receipt.receipt_number,
    'payment_method', receipt.payment_method,
    'amount', receipt.amount,
    'received_on', receipt.received_on,
    'reference_text', receipt.reference_text,
    'notes', receipt.notes,
    'posted_at', receipt.posted_at,
    'replayed', false,
    'summary', snapshot
  );
end;
$$;

revoke all on function public.record_shop_collection(
  uuid, numeric, text, date, text, text, text
) from public, anon;
grant execute on function public.record_shop_collection(
  uuid, numeric, text, date, text, text, text
) to authenticated;

comment on function public.record_shop_collection(uuid, numeric, text, date, text, text, text) is
  'Salesperson/Accounts record cash collected from a shop. Posts an append-only receipt and reduces the shop tab.';

notify pgrst, 'reload schema';

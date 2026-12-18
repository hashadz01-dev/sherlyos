-- Capture INR buying and selling prices per piece when goods are received.
-- Catalog selling prices stay shop-scoped and are not rewritten here.
-- price_per_case remains as a derived carton snapshot when pack size is known.

alter table public.stock_receipt_lines
  add column if not exists buying_price_per_piece numeric(12, 2),
  add column if not exists selling_price_per_piece numeric(12, 2),
  add column if not exists billed_units_per_case numeric(12, 4);

alter table public.stock_receipt_lines
  drop constraint if exists stock_receipt_lines_buying_price_per_piece_check,
  drop constraint if exists stock_receipt_lines_selling_price_per_piece_check,
  drop constraint if exists stock_receipt_lines_billed_units_per_case_check;

alter table public.stock_receipt_lines
  add constraint stock_receipt_lines_buying_price_per_piece_check
  check (
    buying_price_per_piece is null
    or (buying_price_per_piece > 0 and buying_price_per_piece <= 99999999.99)
  ),
  add constraint stock_receipt_lines_selling_price_per_piece_check
  check (
    selling_price_per_piece is null
    or (selling_price_per_piece > 0 and selling_price_per_piece <= 99999999.99)
  ),
  add constraint stock_receipt_lines_billed_units_per_case_check
  check (
    billed_units_per_case is null
    or billed_units_per_case > 0
  );

comment on column public.stock_receipt_lines.buying_price_per_piece is
  'INR purchase cost of one billed piece, captured at receiving. Null only on legacy lines.';
comment on column public.stock_receipt_lines.selling_price_per_piece is
  'INR sell price of one billed piece, captured at receiving. Null only on legacy lines.';
comment on column public.stock_receipt_lines.billed_units_per_case is
  'Pack conversion snapshotted at receiving so later product edits do not rewrite piece-to-case math.';
comment on column public.stock_receipt_lines.price_per_case is
  'INR sell price per carton case. New lines derive this from selling_price_per_piece × billed_units_per_case when pack size is known.';

-- Shared INR parser for receipt piece prices and the legacy carton rate.
create or replace function app_private.receipt_inr_amount(raw_value jsonb, field_label text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  text_value text;
  parsed numeric(12, 2);
begin
  if raw_value is null or pg_catalog.jsonb_typeof(raw_value) <> 'number' then
    raise exception '% must be a positive INR amount', field_label
      using errcode = '23514';
  end if;

  text_value := raw_value #>> '{}';
  if text_value !~ '^[0-9]+(\.[0-9]{1,2})?$' then
    raise exception '% must use up to 2 decimal places', field_label
      using errcode = '23514';
  end if;

  parsed := text_value::numeric(12, 2);
  if parsed <= 0 or parsed > 99999999.99 then
    raise exception '% must be greater than zero', field_label
      using errcode = '23514';
  end if;

  return parsed;
end;
$$;

revoke all on function app_private.receipt_inr_amount(jsonb, text)
  from public, anon, authenticated, service_role;

create or replace function app_private.receipt_price_per_case(raw_value jsonb)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select app_private.receipt_inr_amount(raw_value, 'price per case');
$$;

create or replace function app_private.replace_receipt_lines(
  target uuid,
  line_items jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  product_ids uuid[] := '{}'::uuid[];
  crate_ids uuid[] := '{}'::uuid[];
  document_counts integer[] := '{}'::integer[];
  counted_counts integer[] := '{}'::integer[];
  damaged_counts integer[] := '{}'::integer[];
  buy_amounts numeric(12, 2)[] := '{}'::numeric[];
  sell_amounts numeric(12, 2)[] := '{}'::numeric[];
  pack_sizes numeric(12, 4)[] := '{}'::numeric[];
  case_amounts numeric(12, 2)[] := '{}'::numeric[];
  receipt_godown uuid;
  selected_branch uuid;
  product_id uuid;
  crate_id uuid;
  document_cases integer;
  counted_cases integer;
  damaged_cases integer;
  buying_price_per_piece numeric(12, 2);
  selling_price_per_piece numeric(12, 2);
  billed_units_per_case numeric(12, 4);
  price_per_case numeric(12, 2);
  derived_case numeric;
begin
  if line_items is null
    or pg_catalog.jsonb_typeof(line_items) <> 'array'
    or pg_catalog.jsonb_array_length(line_items) < 1
    or pg_catalog.jsonb_array_length(line_items) > 100 then
    raise exception 'a receipt needs at least one line' using errcode = '23514';
  end if;

  select stock_receipts.godown_id
  into receipt_godown
  from public.stock_receipts
  where stock_receipts.id = target;

  for item in
    select value
    from pg_catalog.jsonb_array_elements(line_items)
  loop
    begin
      product_id := (item ->> 'product_id')::uuid;
      crate_id := (item ->> 'destination_crate_id')::uuid;
    exception
      when invalid_text_representation then
        raise exception 'product or crate is invalid' using errcode = '23514';
    end;

    document_cases := app_private.receipt_case_count(item -> 'document_cases');
    counted_cases := app_private.receipt_case_count(item -> 'counted_cases');
    damaged_cases := app_private.receipt_case_count(item -> 'damaged_cases');
    buying_price_per_piece := app_private.receipt_inr_amount(
      item -> 'buying_price_per_piece',
      'buying price per piece'
    );
    selling_price_per_piece := app_private.receipt_inr_amount(
      item -> 'selling_price_per_piece',
      'selling price per piece'
    );

    if damaged_cases > counted_cases then
      raise exception 'damaged cases cannot exceed counted cases' using errcode = '23514';
    end if;

    select products.billed_units_per_case
    into billed_units_per_case
    from public.products
    where products.id = product_id
      and products.is_active;

    if not found then
      raise exception 'product is inactive or missing' using errcode = '23514';
    end if;

    -- Prefer the piece sell rate × pack size so carton snapshots stay consistent.
    price_per_case := null;
    if billed_units_per_case is not null then
      derived_case := pg_catalog.round(selling_price_per_piece * billed_units_per_case, 2);
      if derived_case > 99999999.99 then
        raise exception 'selling price per piece is too large for this pack size'
          using errcode = '23514';
      end if;
      price_per_case := derived_case::numeric(12, 2);
    elsif item ? 'price_per_case' then
      price_per_case := app_private.receipt_price_per_case(item -> 'price_per_case');
    end if;

    product_ids := product_ids || product_id;
    crate_ids := crate_ids || crate_id;
    document_counts := document_counts || document_cases;
    counted_counts := counted_counts || counted_cases;
    damaged_counts := damaged_counts || damaged_cases;
    buy_amounts := buy_amounts || buying_price_per_piece;
    sell_amounts := sell_amounts || selling_price_per_piece;
    pack_sizes := pack_sizes || billed_units_per_case;
    case_amounts := case_amounts || price_per_case;
  end loop;

  selected_branch := app_private.prepare_stock_locations(
    array(
      select distinct parsed_crate
      from pg_catalog.unnest(crate_ids) as parsed_crate
    )
  );

  if selected_branch is distinct from receipt_godown then
    raise exception 'destination crate is outside this godown' using errcode = '23514';
  end if;

  delete from public.stock_receipt_lines
  where stock_receipt_lines.receipt_id = target;

  for line_index in 1..coalesce(pg_catalog.array_length(product_ids, 1), 0) loop
    insert into public.stock_receipt_lines (
      receipt_id,
      product_id,
      destination_crate_id,
      document_cases,
      counted_cases,
      damaged_cases,
      price_per_case,
      buying_price_per_piece,
      selling_price_per_piece,
      billed_units_per_case
    )
    values (
      target,
      product_ids[line_index],
      crate_ids[line_index],
      document_counts[line_index],
      counted_counts[line_index],
      damaged_counts[line_index],
      case_amounts[line_index],
      buy_amounts[line_index],
      sell_amounts[line_index],
      pack_sizes[line_index]
    );
  end loop;
end;
$$;

create or replace function app_private.stock_receipt_payload(target uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', stock_receipts.id,
    'receipt_number', stock_receipts.receipt_number,
    'godown_id', stock_receipts.godown_id,
    'godown_code', branches.code,
    'godown_name', branches.name,
    'supplier_id', stock_receipts.supplier_id,
    'supplier_name', suppliers.name,
    'document_reference', stock_receipts.document_reference,
    'received_date', stock_receipts.received_date,
    'status', stock_receipts.status,
    'notes', stock_receipts.notes,
    'hold_reason', stock_receipts.hold_reason,
    'created_by', stock_receipts.created_by,
    'creator_name', creator.full_name,
    'created_at', stock_receipts.created_at,
    'updated_at', stock_receipts.updated_at,
    'verified_by', stock_receipts.verified_by,
    'verifier_name', verifier.full_name,
    'verified_at', stock_receipts.verified_at,
    'posted_at', stock_receipts.posted_at,
    'cancelled_by', stock_receipts.cancelled_by,
    'canceller_name', canceller.full_name,
    'cancelled_at', stock_receipts.cancelled_at,
    'cancellation_reason', stock_receipts.cancellation_reason,
    'refill_request_id', stock_receipts.refill_request_id,
    'refill_request_number', refill.request_number,
    'lines', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', stock_receipt_lines.id,
          'product_id', stock_receipt_lines.product_id,
          'product_sku', products.sku,
          'product_name', products.name,
          'expiry_policy', products.expiry_policy,
          'zone_id', zones.id,
          'zone_code', zones.code,
          'destination_crate_id', stock_receipt_lines.destination_crate_id,
          'crate_code', crates.code,
          'document_cases', stock_receipt_lines.document_cases,
          'counted_cases', stock_receipt_lines.counted_cases,
          'damaged_cases', stock_receipt_lines.damaged_cases,
          'accepted_cases', stock_receipt_lines.accepted_cases,
          'price_per_case', stock_receipt_lines.price_per_case,
          'buying_price_per_piece', stock_receipt_lines.buying_price_per_piece,
          'selling_price_per_piece', stock_receipt_lines.selling_price_per_piece,
          'billed_units_per_case', stock_receipt_lines.billed_units_per_case,
          'lot_attributions', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', attr.id,
                'carton_quantity', attr.carton_quantity,
                'manufacturer_lot_code', attr.manufacturer_lot_code,
                'manufactured_on', attr.manufactured_on,
                'expiry_date', attr.expiry_date,
                'sort_order', attr.sort_order
              )
              order by attr.sort_order, attr.id
            )
            from public.stock_receipt_line_lot_attributions attr
            where attr.receipt_line_id = stock_receipt_lines.id
          ), '[]'::jsonb)
        )
        order by stock_receipt_lines.created_at, stock_receipt_lines.id
      )
      from public.stock_receipt_lines
      join public.products on products.id = stock_receipt_lines.product_id
      join public.crates on crates.id = stock_receipt_lines.destination_crate_id
      join public.zones on zones.id = crates.zone_id
      where stock_receipt_lines.receipt_id = stock_receipts.id
    ), '[]'::jsonb),
    'transactions', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', stock_transactions.id,
          'reference_number', stock_transactions.reference_number,
          'receipt_line_id', stock_transactions.receipt_line_id,
          'quantity', stock_transactions.quantity
        )
        order by stock_transactions.reference_number
      )
      from public.stock_transactions
      where stock_transactions.receipt_id = stock_receipts.id
    ), '[]'::jsonb),
    'audit', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'action', audit_logs.action,
          'actor_name', profiles.full_name,
          'occurred_at', audit_logs.occurred_at,
          'metadata', audit_logs.metadata
        )
        order by audit_logs.occurred_at, audit_logs.id
      )
      from public.audit_logs
      left join public.profiles on profiles.id = audit_logs.actor_id
      where audit_logs.entity_table = 'stock_receipts'
        and audit_logs.entity_id = stock_receipts.id
    ), '[]'::jsonb)
  )
  from public.stock_receipts
  join public.branches on branches.id = stock_receipts.godown_id
  join public.suppliers on suppliers.id = stock_receipts.supplier_id
  join public.profiles as creator on creator.id = stock_receipts.created_by
  left join public.profiles as verifier on verifier.id = stock_receipts.verified_by
  left join public.profiles as canceller on canceller.id = stock_receipts.cancelled_by
  left join public.stock_refill_requests refill
    on refill.id = stock_receipts.refill_request_id
  where stock_receipts.id = target;
$$;

-- Keepers cannot call list_product_selling_prices, so receiving options carry
-- pack size and the current default piece sell rate for form prefill.
create or replace function public.list_receiving_options()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not (
    app_private.has_permission('receiving.execute')
    or app_private.has_permission('receiving.verify')
    or app_private.has_permission('operations.monitor')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'godowns', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('id', branches.id, 'code', branches.code, 'name', branches.name)
        order by branches.name
      )
      from public.branches
      where branches.is_active and app_private.can_work_at_branch(branches.id)
    ), '[]'::jsonb),
    'suppliers', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('id', suppliers.id, 'name', suppliers.name)
        order by suppliers.name
      )
      from public.suppliers where suppliers.is_active
    ), '[]'::jsonb),
    'products', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', products.id,
          'sku', products.sku,
          'name', products.name,
          'expiry_policy', products.expiry_policy,
          'billing_unit', products.billing_unit,
          'billed_units_per_case', products.billed_units_per_case,
          'current_selling_price_per_piece', (
            select price_row.unit_amount
            from public.product_selling_prices price_row
            where price_row.product_id = products.id
              and price_row.shop_id is null
              and price_row.is_active
              and price_row.effective_from <= current_date
              and (
                price_row.effective_to is null
                or price_row.effective_to >= current_date
              )
            order by price_row.effective_from desc, price_row.created_at desc
            limit 1
          )
        )
        order by products.name
      )
      from public.products where products.is_active
    ), '[]'::jsonb),
    'zones', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', zones.id, 'branch_id', zones.branch_id, 'code', zones.code, 'name', zones.name
        )
        order by zones.code
      )
      from public.zones
      where zones.is_active and app_private.can_work_at_branch(zones.branch_id)
    ), '[]'::jsonb),
    'crates', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', crates.id, 'zone_id', crates.zone_id, 'code', crates.code, 'name', crates.name
        )
        order by crates.code
      )
      from public.crates
      join public.zones on zones.id = crates.zone_id
      where crates.is_active and zones.is_active
        and app_private.can_work_at_branch(zones.branch_id)
    ), '[]'::jsonb),
    'refill_requests', coalesce((
      select pg_catalog.jsonb_agg(item order by item ->> 'request_number' desc)
      from (
        select pg_catalog.jsonb_build_object(
          'id', stock_refill_requests.id,
          'request_number', stock_refill_requests.request_number,
          'supplier_id', stock_refill_requests.supplier_id,
          'destination_godown_id', stock_refill_requests.destination_godown_id,
          'supplier_name', suppliers.name,
          'godown_name', branches.name
        ) as item
        from public.stock_refill_requests
        join public.suppliers on suppliers.id = stock_refill_requests.supplier_id
        join public.branches on branches.id = stock_refill_requests.destination_godown_id
        where stock_refill_requests.status = 'approved'
          and branches.is_active
          and app_private.can_work_at_branch(stock_refill_requests.destination_godown_id)
          and (
            app_private.has_permission('receiving.execute')
            or app_private.has_permission('receiving.verify')
          )
      ) eligible
    ), '[]'::jsonb)
  );
end;
$$;

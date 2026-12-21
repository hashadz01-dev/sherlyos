-- Receiving product pickers must follow the receipt supplier.
-- Keepers cannot read the product catalog directly, so list_receiving_options
-- now returns supplier_id with each active product. Line saves also refuse a
-- product whose catalog supplier is not the receipt supplier.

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
          -- Catalog supplier lets the receipt form hide other companies' SKUs.
          'supplier_id', products.supplier_id,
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

revoke all on function public.list_receiving_options() from public, anon, service_role;
grant execute on function public.list_receiving_options() to authenticated;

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
  receipt_supplier uuid;
  selected_branch uuid;
  product_id uuid;
  crate_id uuid;
  document_cases integer;
  counted_cases integer;
  damaged_cases integer;
  buying_price_per_piece numeric(12, 2);
  selling_price_per_piece numeric(12, 2);
  billed_units_per_case numeric(12, 4);
  product_supplier uuid;
  price_per_case numeric(12, 2);
  derived_case numeric;
begin
  if line_items is null
    or pg_catalog.jsonb_typeof(line_items) <> 'array'
    or pg_catalog.jsonb_array_length(line_items) < 1
    or pg_catalog.jsonb_array_length(line_items) > 100 then
    raise exception 'a receipt needs at least one line' using errcode = '23514';
  end if;

  select stock_receipts.godown_id, stock_receipts.supplier_id
  into receipt_godown, receipt_supplier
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

    select products.billed_units_per_case, products.supplier_id
    into billed_units_per_case, product_supplier
    from public.products
    where products.id = product_id
      and products.is_active;

    if not found then
      raise exception 'product is inactive or missing' using errcode = '23514';
    end if;

    -- A receipt is one supplier delivery; mixed-company lines stay out of stock.
    if product_supplier is distinct from receipt_supplier then
      raise exception 'product does not belong to this supplier' using errcode = '23514';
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

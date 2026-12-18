-- Invoice drafts bill the catalog selling price. Name the product when that
-- price is missing, use the India business date of dispatch, and publish a
-- receipt selling price into the catalog when the product has none yet.

create or replace function app_private.resolve_selling_price(
  p_product uuid,
  p_shop uuid,
  p_as_of date
)
returns table (
  price_id uuid,
  unit_amount numeric,
  price_scope text,
  effective_from date,
  effective_to date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  hit_count integer;
  product_label text;
begin
  if p_as_of is null then
    raise exception 'price as-of date is required' using errcode = '23514';
  end if;

  select count(*)
  into hit_count
  from public.product_selling_prices
  where product_selling_prices.product_id = p_product
    and product_selling_prices.shop_id = p_shop
    and product_selling_prices.is_active
    and product_selling_prices.effective_from <= p_as_of
    and (
      product_selling_prices.effective_to is null
      or product_selling_prices.effective_to >= p_as_of
    );

  if hit_count > 1 then
    raise exception 'overlapping shop prices for this product'
      using errcode = '23514';
  end if;

  if hit_count = 1 then
    return query
    select
      product_selling_prices.id,
      product_selling_prices.unit_amount,
      'shop'::text,
      product_selling_prices.effective_from,
      product_selling_prices.effective_to
    from public.product_selling_prices
    where product_selling_prices.product_id = p_product
      and product_selling_prices.shop_id = p_shop
      and product_selling_prices.is_active
      and product_selling_prices.effective_from <= p_as_of
      and (
        product_selling_prices.effective_to is null
        or product_selling_prices.effective_to >= p_as_of
      );
    return;
  end if;

  select count(*)
  into hit_count
  from public.product_selling_prices
  where product_selling_prices.product_id = p_product
    and product_selling_prices.shop_id is null
    and product_selling_prices.is_active
    and product_selling_prices.effective_from <= p_as_of
    and (
      product_selling_prices.effective_to is null
      or product_selling_prices.effective_to >= p_as_of
    );

  if hit_count > 1 then
    raise exception 'overlapping default prices for this product'
      using errcode = '23514';
  end if;

  if hit_count = 0 then
    select products.sku || ' · ' || products.name
    into product_label
    from public.products
    where products.id = p_product;

    raise exception 'selling price is missing for %', coalesce(product_label, 'this product')
      using errcode = '23514';
  end if;

  return query
  select
    product_selling_prices.id,
    product_selling_prices.unit_amount,
    'default'::text,
    product_selling_prices.effective_from,
    product_selling_prices.effective_to
  from public.product_selling_prices
  where product_selling_prices.product_id = p_product
    and product_selling_prices.shop_id is null
    and product_selling_prices.is_active
    and product_selling_prices.effective_from <= p_as_of
    and (
      product_selling_prices.effective_to is null
      or product_selling_prices.effective_to >= p_as_of
    );
end;
$$;

revoke all on function app_private.resolve_selling_price(uuid, uuid, date)
  from public, anon, authenticated, service_role;

-- Price the draft on the India business date of dispatch.
create or replace function public.prepare_invoice_note(
  p_dispatch_id uuid,
  p_idempotency_key text,
  p_expected_version integer,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dispatch public.stock_dispatch_requests;
  order_row public.orders;
  existing public.invoice_notes;
  created public.invoice_notes;
  grain_row record;
  resolved record;
  product_row public.products;
  line_no integer := 0;
  billed_qty numeric(14, 4);
  line_amount numeric(14, 2);
  total_cases integer := 0;
  total_qty numeric(14, 4) := 0;
  total_amount numeric(14, 2) := 0;
  quantity_fp text;
  price_fp text;
  cleaned_key text;
  cleaned_remarks text;
  price_as_of date;
begin
  perform app_private.assert_permission('invoice_notes.prepare');
  perform set_config('app.invoice_write', 'on', true);

  cleaned_key := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  if cleaned_key is null then
    raise exception 'idempotency key is required' using errcode = '23514';
  end if;
  cleaned_remarks := nullif(btrim(coalesce(p_remarks, '')), '');

  select * into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = p_dispatch_id
  for update;

  if not found then
    raise exception 'dispatch not found' using errcode = 'P0002';
  end if;

  perform app_private.assert_operational_active_branch(dispatch.branch_id);
  if not app_private.can_work_at_branch(dispatch.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  if dispatch.stock_consumed is distinct from true
    or dispatch.posted_transaction_id is null
    or dispatch.dispatched_at is null
  then
    raise exception 'invoice notes can only be prepared after confirmed dispatch'
      using errcode = '23514';
  end if;

  if dispatch.status not in ('dispatched', 'in_transit', 'delivered', 'exception') then
    raise exception 'invoice notes can only be prepared after confirmed dispatch'
      using errcode = '23514';
  end if;

  select * into order_row
  from public.orders
  where orders.id = dispatch.order_id
  for update;

  perform 1
  from public.invoice_notes
  where invoice_notes.dispatch_id = dispatch.id
  for update;

  select * into existing
  from public.invoice_notes
  where invoice_notes.dispatch_id = dispatch.id
    and invoice_notes.status in ('draft', 'submitted', 'reviewed');

  if found then
    if existing.idempotency_key is distinct from cleaned_key then
      raise exception 'an open invoice note already exists for this dispatch'
        using errcode = '23505';
    end if;
    if existing.version is distinct from p_expected_version then
      raise exception 'invoice note was changed by someone else' using errcode = 'PT409';
    end if;
    return app_private.invoice_note_payload(existing.id);
  end if;

  if p_expected_version is distinct from 1 then
    raise exception 'invoice note was changed by someone else' using errcode = 'PT409';
  end if;

  perform app_private.assert_return_grains_match_ledger(dispatch);

  perform 1
  from public.products
  where products.id in (
    select src.product_id
    from app_private.dispatch_return_source_grains(dispatch) src
  )
  for update;

  perform 1
  from public.product_selling_prices
  where product_selling_prices.is_active
    and product_selling_prices.product_id in (
      select src.product_id
      from app_private.dispatch_return_source_grains(dispatch) src
    )
  for update;

  select
    md5(string_agg(
      src.order_line_id::text || '|' ||
      src.product_id::text || '|' ||
      src.lot_id::text || '|' ||
      src.source_crate_id::text || '|' ||
      src.dispatched_cases::text,
      ',' order by src.order_line_id, src.lot_id, src.source_crate_id
    ))
  into quantity_fp
  from app_private.dispatch_return_source_grains(dispatch) src;

  if quantity_fp is null then
    raise exception 'dispatch has no billable shipped cases' using errcode = '23514';
  end if;

  price_as_of := (dispatch.dispatched_at at time zone 'Asia/Kolkata')::date;

  insert into public.invoice_notes (
    status,
    version,
    idempotency_key,
    dispatch_id,
    order_id,
    shop_id,
    branch_id,
    as_of_date,
    dispatch_confirmed_at,
    billed_cases,
    billed_quantity,
    subtotal_amount,
    tax_amount,
    grand_total,
    quantity_fingerprint,
    price_fingerprint,
    remarks,
    created_by
  )
  values (
    'draft',
    1,
    cleaned_key,
    dispatch.id,
    order_row.id,
    order_row.shop_id,
    dispatch.branch_id,
    price_as_of,
    dispatch.dispatched_at,
    1,
    1,
    0.01,
    0,
    0.01,
    quantity_fp,
    'pending',
    cleaned_remarks,
    auth.uid()
  )
  returning * into created;

  for grain_row in
    select *
    from app_private.dispatch_return_source_grains(dispatch)
    order by order_line_id, lot_id, source_crate_id
  loop
    select * into product_row from public.products where products.id = grain_row.product_id;
    if product_row.billing_unit is null or product_row.billed_units_per_case is null then
      raise exception 'billing conversion is missing for a dispatched product'
        using errcode = '23514';
    end if;

    select * into resolved
    from app_private.resolve_selling_price(
      grain_row.product_id,
      order_row.shop_id,
      price_as_of
    );

    billed_qty := grain_row.dispatched_cases * product_row.billed_units_per_case;
    line_amount := round(billed_qty * resolved.unit_amount, 2);
    line_no := line_no + 1;
    total_cases := total_cases + grain_row.dispatched_cases;
    total_qty := total_qty + billed_qty;
    total_amount := total_amount + line_amount;

    insert into public.invoice_note_lines (
      invoice_note_id,
      line_no,
      order_line_id,
      product_id,
      lot_id,
      crate_id,
      product_sku,
      product_name,
      shipped_cases,
      billing_unit,
      billed_units_per_case,
      billed_quantity,
      unit_amount,
      line_amount,
      price_id,
      price_scope,
      price_effective_from,
      price_effective_to
    )
    values (
      created.id,
      line_no,
      grain_row.order_line_id,
      grain_row.product_id,
      grain_row.lot_id,
      grain_row.source_crate_id,
      product_row.sku,
      product_row.name,
      grain_row.dispatched_cases,
      product_row.billing_unit,
      product_row.billed_units_per_case,
      billed_qty,
      resolved.unit_amount,
      line_amount,
      resolved.price_id,
      resolved.price_scope,
      resolved.effective_from,
      resolved.effective_to
    );
  end loop;

  if line_no < 1 or total_amount <= 0 then
    raise exception 'dispatch has no billable shipped cases' using errcode = '23514';
  end if;

  select
    md5(string_agg(
      invoice_note_lines.order_line_id::text || '|' ||
      invoice_note_lines.product_id::text || '|' ||
      invoice_note_lines.lot_id::text || '|' ||
      invoice_note_lines.crate_id::text || '|' ||
      invoice_note_lines.shipped_cases::text || '|' ||
      app_private.invoice_numeric_token(invoice_note_lines.billed_units_per_case) || '|' ||
      invoice_note_lines.price_id::text || '|' ||
      app_private.invoice_numeric_token(invoice_note_lines.unit_amount),
      ',' order by invoice_note_lines.order_line_id, invoice_note_lines.lot_id, invoice_note_lines.crate_id
    ))
  into price_fp
  from public.invoice_note_lines
  where invoice_note_lines.invoice_note_id = created.id;

  update public.invoice_notes
  set
    billed_cases = total_cases,
    billed_quantity = total_qty,
    subtotal_amount = total_amount,
    tax_amount = 0,
    grand_total = total_amount,
    price_fingerprint = price_fp
  where invoice_notes.id = created.id
  returning * into created;

  perform app_private.assert_invoice_fingerprints(
    dispatch,
    order_row.shop_id,
    created.as_of_date,
    created.quantity_fingerprint,
    created.price_fingerprint
  );

  perform app_private.append_invoice_note_event(
    created, 'prepared', null, 'draft',
    jsonb_build_object('dispatch_id', dispatch.id, 'billed_cases', total_cases)
  );

  perform app_private.write_audit(
    auth.uid(),
    'prepare_invoice_note',
    'invoice_notes',
    created.id,
    jsonb_build_object('dispatch_id', dispatch.id, 'note_number', created.note_number)
  );

  return app_private.invoice_note_payload(created.id);
exception
  when unique_violation then
    raise exception 'an open invoice note already exists for this dispatch'
      using errcode = '23505';
end;
$$;

revoke all on function public.prepare_invoice_note(uuid, text, integer, text)
  from public, anon, service_role;
grant execute on function public.prepare_invoice_note(uuid, text, integer, text)
  to authenticated;

-- Show the missing product on the awaiting-draft queue before Prepare draft.
create or replace function public.list_invoice_eligible_dispatches()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.can_view_invoice_note() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  return coalesce(
    (
      select jsonb_agg(item order by item ->> 'dispatched_at' desc)
      from (
        select jsonb_build_object(
          'dispatch_id', stock_dispatch_requests.id,
          'dispatch_number', stock_dispatch_requests.request_number,
          'order_id', stock_dispatch_requests.order_id,
          'order_number', orders.order_number,
          'shop_id', orders.shop_id,
          'shop_name', shops.name,
          'branch_id', stock_dispatch_requests.branch_id,
          'status', stock_dispatch_requests.status,
          'dispatched_at', stock_dispatch_requests.dispatched_at,
          'missing_selling_prices', coalesce((
            select jsonb_agg(products.sku || ' · ' || products.name order by products.sku)
            from (
              select distinct grain.product_id
              from app_private.dispatch_return_source_grains(stock_dispatch_requests) grain
            ) dispatched
            join public.products on products.id = dispatched.product_id
            where not exists (
              select 1
              from public.product_selling_prices
              where product_selling_prices.product_id = products.id
                and product_selling_prices.is_active
                and product_selling_prices.effective_from
                  <= (stock_dispatch_requests.dispatched_at at time zone 'Asia/Kolkata')::date
                and (
                  product_selling_prices.effective_to is null
                  or product_selling_prices.effective_to
                    >= (stock_dispatch_requests.dispatched_at at time zone 'Asia/Kolkata')::date
                )
                and (
                  product_selling_prices.shop_id = orders.shop_id
                  or product_selling_prices.shop_id is null
                )
            )
          ), '[]'::jsonb)
        ) as item
        from public.stock_dispatch_requests
        join public.orders on orders.id = stock_dispatch_requests.order_id
        join public.shops on shops.id = orders.shop_id
        where stock_dispatch_requests.stock_consumed
          and stock_dispatch_requests.posted_transaction_id is not null
          and stock_dispatch_requests.status in (
            'dispatched', 'in_transit', 'delivered', 'exception'
          )
          and app_private.can_work_at_branch(stock_dispatch_requests.branch_id)
          and not exists (
            select 1
            from public.invoice_notes
            where invoice_notes.dispatch_id = stock_dispatch_requests.id
              and invoice_notes.status in ('draft', 'submitted', 'reviewed')
          )
        order by stock_dispatch_requests.dispatched_at desc
        limit 100
      ) listed
    ),
    '[]'::jsonb
  );
end;
$$;

-- When receiving records a piece selling price and the product has no default
-- price for that day, publish it so the later invoice draft can bill.
create or replace function app_private.publish_receipt_selling_prices(target_receipt uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  receipt public.stock_receipts%rowtype;
  line_row record;
  price_day date;
begin
  select * into receipt
  from public.stock_receipts
  where stock_receipts.id = target_receipt;

  if not found or receipt.status is distinct from 'posted' then
    return;
  end if;

  price_day := coalesce(receipt.received_date, (receipt.posted_at at time zone 'Asia/Kolkata')::date);

  perform set_config('app.invoice_write', 'on', true);

  for line_row in
    select distinct on (stock_receipt_lines.product_id)
      stock_receipt_lines.product_id,
      stock_receipt_lines.selling_price_per_piece
    from public.stock_receipt_lines
    where stock_receipt_lines.receipt_id = receipt.id
      and stock_receipt_lines.selling_price_per_piece is not null
    order by stock_receipt_lines.product_id, stock_receipt_lines.id
  loop
    if not exists (
      select 1
      from public.product_selling_prices
      where product_selling_prices.product_id = line_row.product_id
        and product_selling_prices.shop_id is null
        and product_selling_prices.is_active
        and product_selling_prices.effective_from <= price_day
        and (
          product_selling_prices.effective_to is null
          or product_selling_prices.effective_to >= price_day
        )
    ) then
      insert into public.product_selling_prices (
        product_id, shop_id, unit_amount, effective_from, created_by, updated_by
      )
      values (
        line_row.product_id, null, line_row.selling_price_per_piece, price_day, auth.uid(), auth.uid()
      );
    end if;
  end loop;
end;
$$;

revoke all on function app_private.publish_receipt_selling_prices(uuid)
  from public, anon, authenticated, service_role;

do $$
begin
  if to_regprocedure('public.verify_stock_receipt_before_selling_price(uuid, text)') is null then
    alter function public.verify_stock_receipt(uuid, text)
      rename to verify_stock_receipt_before_selling_price;
  end if;
end;
$$;

create or replace function public.verify_stock_receipt(
  target_receipt uuid,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  payload jsonb;
begin
  payload := public.verify_stock_receipt_before_selling_price(target_receipt, idempotency_key);
  perform app_private.publish_receipt_selling_prices(target_receipt);
  return payload;
end;
$$;

revoke all on function public.verify_stock_receipt(uuid, text) from public, anon, service_role;
grant execute on function public.verify_stock_receipt(uuid, text) to authenticated;
revoke all on function public.verify_stock_receipt_before_selling_price(uuid, text)
  from public, anon, authenticated, service_role;

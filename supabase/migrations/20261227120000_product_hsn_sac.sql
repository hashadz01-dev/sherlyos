-- Product master HSN/SAC. Draft invoices and delivery notes print this code.
-- Statutory tax calculation stays blocked. Codes are stored only when supplied;
-- names are not classified automatically.

alter table public.products
  add column if not exists hsn_sac_code text;

alter table public.products
  drop constraint if exists products_hsn_sac_code_shape;

alter table public.products
  add constraint products_hsn_sac_code_shape
  check (
    hsn_sac_code is null
    or hsn_sac_code ~ '^[0-9]{4,8}$'
  );

comment on column public.products.hsn_sac_code is
  'HSN for goods or SAC for services, 4 to 8 digits. Printed on delivery notes and invoice notes. Null until Accounts or a product manager records the code.';

-- Accounts prepare statutory codes; product managers maintain the master row.
create or replace function public.set_product_hsn_sac(
  p_product_id uuid,
  p_hsn_sac_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned text;
  row_products public.products;
begin
  if not (
    app_private.has_permission('products.manage')
    or app_private.has_permission('statutory.config.prepare')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  cleaned := nullif(btrim(coalesce(p_hsn_sac_code, '')), '');
  if cleaned is not null and cleaned !~ '^[0-9]{4,8}$' then
    raise exception 'HSN/SAC code must be 4 to 8 digits' using errcode = '23514';
  end if;

  update public.products
  set
    hsn_sac_code = cleaned,
    updated_at = pg_catalog.clock_timestamp()
  where products.id = p_product_id
  returning * into row_products;

  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', row_products.id,
    'sku', row_products.sku,
    'hsn_sac_code', row_products.hsn_sac_code
  );
end;
$$;

revoke all on function public.set_product_hsn_sac(uuid, text)
  from public, anon, service_role;
grant execute on function public.set_product_hsn_sac(uuid, text)
  to authenticated;

-- Catalog search used by the Products screen.
drop function if exists public.search_products(text, integer, integer, boolean, uuid);

create function public.search_products(
  product_query text default null,
  result_limit integer default 50,
  result_offset integer default 0,
  active_only boolean default true,
  filter_supplier uuid default null
)
returns table (
  id uuid,
  sku text,
  name text,
  is_active boolean,
  expiry_policy text,
  category_id uuid,
  supplier_id uuid,
  billing_unit text,
  billed_units_per_case numeric,
  piece_weight_grams numeric,
  image_url text,
  hsn_sac_code text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(product_query, ''))), '');
  escaped text;
  capped_limit integer := coalesce(result_limit, 50);
  capped_offset integer := coalesce(result_offset, 0);
  can_manage boolean := app_private.has_permission('products.manage');
  restrict_active boolean;
begin
  if not (
    can_manage
    or app_private.has_permission('products.read')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if capped_limit < 1 then
    capped_limit := 1;
  elsif capped_limit > 200 then
    capped_limit := 200;
  end if;
  if capped_offset < 0 then
    capped_offset := 0;
  end if;

  restrict_active := active_only or not can_manage;
  escaped := replace(replace(replace(coalesce(cleaned, ''), '\', '\\'), '%', '\%'), '_', '\_');

  return query
  select
    products.id,
    products.sku,
    products.name,
    products.is_active,
    products.expiry_policy,
    products.category_id,
    products.supplier_id,
    products.billing_unit,
    products.billed_units_per_case,
    products.piece_weight_grams,
    products.image_url,
    products.hsn_sac_code
  from public.products
  where (not restrict_active or products.is_active)
    and (filter_supplier is null or products.supplier_id = filter_supplier)
    and (
      cleaned is null
      or pg_catalog.lower(products.sku) like '%' || escaped || '%' escape '\'
      or pg_catalog.lower(products.name) like '%' || escaped || '%' escape '\'
    )
  order by products.name, products.sku, products.id
  offset capped_offset
  limit capped_limit;
end;
$$;

revoke all on function public.search_products(text, integer, integer, boolean, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.search_products(text, integer, integer, boolean, uuid)
  to authenticated;

-- Delivery notes print the product master code. Tax rates stay separate.
create or replace function app_private.delivery_note_hsn_code(
  p_product uuid,
  p_as_of date
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select products.hsn_sac_code
  from public.products
  where products.id = p_product;
$$;

revoke all on function app_private.delivery_note_hsn_code(uuid, date)
  from public, anon, authenticated, service_role;

-- Invoice note lines carry the product HSN so the draft document can print it
-- before a tax preview exists.
create or replace function app_private.invoice_note_payload(target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.invoice_notes;
  identity jsonb;
  shop public.shops;
  dispatch public.stock_dispatch_requests;
  order_row public.orders;
  payload jsonb;
begin
  select * into header from public.invoice_notes where invoice_notes.id = target;
  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;

  identity := app_private.read_company_print_identity();
  select * into shop from public.shops where shops.id = header.shop_id;
  select * into dispatch from public.stock_dispatch_requests where stock_dispatch_requests.id = header.dispatch_id;
  select * into order_row from public.orders where orders.id = header.order_id;

  payload := jsonb_build_object(
    'id', header.id,
    'note_number', header.note_number,
    'status', header.status,
    'version', header.version,
    'idempotency_key', header.idempotency_key,
    'dispatch_id', header.dispatch_id,
    'dispatch_number', dispatch.request_number,
    'order_id', header.order_id,
    'order_number', order_row.order_number,
    'shop_id', header.shop_id,
    'shop', jsonb_build_object(
      'id', shop.id,
      'name', shop.name,
      'address', shop.address
    ),
    'branch_id', header.branch_id,
    'as_of_date', header.as_of_date,
    'dispatch_confirmed_at', header.dispatch_confirmed_at,
    'currency_code', header.currency_code,
    'billed_cases', header.billed_cases,
    'billed_quantity', header.billed_quantity,
    'subtotal_amount', header.subtotal_amount,
    'tax_amount', header.tax_amount,
    'grand_total', header.grand_total,
    'amount_in_words', app_private.amount_in_words_inr(header.grand_total),
    'remarks', header.remarks,
    'watermark', 'DRAFT INVOICE NOTE — NOT A TAX INVOICE',
    'legal_issuance_blocked', true,
    'has_legal_seal', false,
    'company', identity,
    'statutory', public.assess_invoice_finalization_readiness(header.id),
    'submitted_at', header.submitted_at,
    'reviewed_at', header.reviewed_at,
    'cancelled_at', header.cancelled_at,
    'cancellation_reason', header.cancellation_reason,
    'created_at', header.created_at,
    'lines', coalesce((
      select jsonb_agg(line_payload order by (line_payload ->> 'line_no')::integer)
      from (
        select jsonb_build_object(
          'id', invoice_note_lines.id,
          'line_no', invoice_note_lines.line_no,
          'order_line_id', invoice_note_lines.order_line_id,
          'product_id', invoice_note_lines.product_id,
          'lot_id', invoice_note_lines.lot_id,
          'crate_id', invoice_note_lines.crate_id,
          'product_sku', invoice_note_lines.product_sku,
          'product_name', invoice_note_lines.product_name,
          'shipped_cases', invoice_note_lines.shipped_cases,
          'billing_unit', invoice_note_lines.billing_unit,
          'billed_units_per_case', invoice_note_lines.billed_units_per_case,
          'billed_quantity', invoice_note_lines.billed_quantity,
          'unit_amount', invoice_note_lines.unit_amount,
          'line_amount', invoice_note_lines.line_amount,
          'price_scope', invoice_note_lines.price_scope,
          'price_effective_from', invoice_note_lines.price_effective_from,
          'price_effective_to', invoice_note_lines.price_effective_to,
          'tax_amount', 0,
          'hsn_sac_code', products.hsn_sac_code
        ) as line_payload
        from public.invoice_note_lines
        join public.products on products.id = invoice_note_lines.product_id
        where invoice_note_lines.invoice_note_id = header.id
      ) lines
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(event_payload order by event_payload ->> 'created_at')
      from (
        select jsonb_build_object(
          'id', invoice_note_events.id,
          'event_type', invoice_note_events.event_type,
          'from_status', invoice_note_events.from_status,
          'to_status', invoice_note_events.to_status,
          'note_version', invoice_note_events.note_version,
          'created_at', invoice_note_events.created_at,
          'actor_id', invoice_note_events.actor_id
        ) as event_payload
        from public.invoice_note_events
        where invoice_note_events.invoice_note_id = header.id
      ) events
    ), '[]'::jsonb),
    'credit_note_candidates', coalesce((
      select jsonb_agg(return_payload)
      from (
        select jsonb_build_object(
          'return_id', stock_delivery_returns.id,
          'return_number', stock_delivery_returns.return_number,
          'status', stock_delivery_returns.status,
          'version', stock_delivery_returns.version,
          'issuable', false,
          'credit_eligible', stock_delivery_returns.status in ('posted', 'closed_missing'),
          'existing_adjustment_id', (
            select invoice_credit_adjustments.id
            from public.invoice_credit_adjustments
            where invoice_credit_adjustments.return_id = stock_delivery_returns.id
              and app_private.credit_adjustment_occupies_return(invoice_credit_adjustments.status)
            limit 1
          ),
          'reason', 'Internal credit-adjustment preview only. GST credit notes are not issued.'
        ) as return_payload
        from public.stock_delivery_returns
        where stock_delivery_returns.dispatch_id = header.dispatch_id
      ) returns
    ), '[]'::jsonb)
  );

  return payload;
end;
$$;

-- The attached tax invoice SDI/26-27/19656 prints HSN 10063010 for Matta Vadi rice.
-- Other pack sizes of that same rice use the same goods code. Other products stay blank
-- until their own invoice or Accounts supplies the code.
update public.products
set hsn_sac_code = '10063010'
where products.sku in (
  'MATTA-VADI-1KG',
  'MATTA-VADI-2KG',
  'MATTA-VADI-5KG',
  'MATTA-VADI-10KG',
  'MATTA-VADI-30KG',
  'MATTA-VADI-50KG'
)
and products.hsn_sac_code is null;

notify pgrst, 'reload schema';

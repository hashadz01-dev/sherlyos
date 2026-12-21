-- Delivery notes show the catalog case rate, line amount, and verified GST rate.
-- Missing prices or unapproved GST stay blank. This paperwork does not invent a rate.

-- Shop price wins over the default catalog price. Overlap or a missing price returns null
-- so opening a delivery note does not fail when Accounts has not priced the product.
create or replace function app_private.delivery_note_unit_price(
  p_product uuid,
  p_shop uuid,
  p_as_of date
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  hit_count integer;
  amount numeric;
begin
  if p_product is null or p_as_of is null then
    return null;
  end if;

  if p_shop is not null then
    select count(*), min(product_selling_prices.unit_amount)
    into hit_count, amount
    from public.product_selling_prices
    where product_selling_prices.product_id = p_product
      and product_selling_prices.shop_id = p_shop
      and product_selling_prices.is_active
      and product_selling_prices.effective_from <= p_as_of
      and (
        product_selling_prices.effective_to is null
        or product_selling_prices.effective_to >= p_as_of
      );

    if hit_count = 1 then
      return amount;
    end if;
    if hit_count > 1 then
      return null;
    end if;
  end if;

  select count(*), min(product_selling_prices.unit_amount)
  into hit_count, amount
  from public.product_selling_prices
  where product_selling_prices.product_id = p_product
    and product_selling_prices.shop_id is null
    and product_selling_prices.is_active
    and product_selling_prices.effective_from <= p_as_of
    and (
      product_selling_prices.effective_to is null
      or product_selling_prices.effective_to >= p_as_of
    );

  if hit_count = 1 then
    return amount;
  end if;
  return null;
end;
$$;

revoke all on function app_private.delivery_note_unit_price(uuid, uuid, date)
  from public, anon, authenticated, service_role;

-- Combined GST percent from a verified HSN and its verified schedule.
-- Place of supply picks CGST+SGST or IGST when both state codes are known.
-- If the states are unknown, the rate is returned only when every current schedule agrees.
create or replace function app_private.delivery_note_gst_rate(
  p_product uuid,
  p_shop uuid,
  p_as_of date
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ownership text;
  hsn_hits integer;
  hsn_code text;
  seller_state text;
  shop_state text;
  supply_kind text;
  schedule_hits integer;
  combined numeric;
  distinct_rates integer;
begin
  ownership := app_private.registered_operating_ownership_code();
  if ownership is null or p_product is null or p_as_of is null then
    return null;
  end if;

  select count(*)
  into hsn_hits
  from public.product_hsn_classifications
  where product_hsn_classifications.product_id = p_product
    and product_hsn_classifications.status = 'verified'
    and product_hsn_classifications.ownership_code = ownership
    and product_hsn_classifications.effective_from <= p_as_of
    and (
      product_hsn_classifications.effective_to is null
      or product_hsn_classifications.effective_to >= p_as_of
    );

  if hsn_hits <> 1 then
    return null;
  end if;

  select product_hsn_classifications.hsn_sac_code
  into hsn_code
  from public.product_hsn_classifications
  where product_hsn_classifications.product_id = p_product
    and product_hsn_classifications.status = 'verified'
    and product_hsn_classifications.ownership_code = ownership
    and product_hsn_classifications.effective_from <= p_as_of
    and (
      product_hsn_classifications.effective_to is null
      or product_hsn_classifications.effective_to >= p_as_of
    );

  select statutory_seller_identities.state_code
  into seller_state
  from public.statutory_seller_identities
  where statutory_seller_identities.status = 'verified'
    and statutory_seller_identities.ownership_code = ownership
  order by statutory_seller_identities.updated_at desc
  limit 1;

  if p_shop is not null then
    select shop_tax_identities.state_code
    into shop_state
    from public.shop_tax_identities
    where shop_tax_identities.shop_id = p_shop
      and shop_tax_identities.status = 'verified'
      and shop_tax_identities.ownership_code = ownership
    order by shop_tax_identities.updated_at desc
    limit 1;
  end if;

  if seller_state is not null and shop_state is not null then
    supply_kind := case
      when seller_state = shop_state then 'intra_state'
      else 'inter_state'
    end;
  end if;

  if supply_kind is not null then
    select count(*)
    into schedule_hits
    from public.tax_rate_schedules
    where tax_rate_schedules.status = 'verified'
      and tax_rate_schedules.ownership_code = ownership
      and tax_rate_schedules.hsn_sac_code = hsn_code
      and tax_rate_schedules.treatment = supply_kind
      and tax_rate_schedules.effective_from <= p_as_of
      and (
        tax_rate_schedules.effective_to is null
        or tax_rate_schedules.effective_to >= p_as_of
      );

    if schedule_hits <> 1 then
      return null;
    end if;

    select case
      when supply_kind = 'intra_state'
        and tax_rate_schedules.cgst_rate is not null
        and tax_rate_schedules.sgst_rate is not null
        then tax_rate_schedules.cgst_rate + tax_rate_schedules.sgst_rate
      when supply_kind = 'inter_state'
        and tax_rate_schedules.igst_rate is not null
        then tax_rate_schedules.igst_rate
      else null
    end
    into combined
    from public.tax_rate_schedules
    where tax_rate_schedules.status = 'verified'
      and tax_rate_schedules.ownership_code = ownership
      and tax_rate_schedules.hsn_sac_code = hsn_code
      and tax_rate_schedules.treatment = supply_kind
      and tax_rate_schedules.effective_from <= p_as_of
      and (
        tax_rate_schedules.effective_to is null
        or tax_rate_schedules.effective_to >= p_as_of
      );

    return combined;
  end if;

  -- States are incomplete. Use the rate only when every current verified schedule
  -- for this HSN produces the same combined percent.
  select count(distinct rate_value), min(rate_value)
  into distinct_rates, combined
  from (
    select case
      when tax_rate_schedules.treatment = 'intra_state'
        and tax_rate_schedules.cgst_rate is not null
        and tax_rate_schedules.sgst_rate is not null
        then tax_rate_schedules.cgst_rate + tax_rate_schedules.sgst_rate
      when tax_rate_schedules.treatment = 'inter_state'
        and tax_rate_schedules.igst_rate is not null
        then tax_rate_schedules.igst_rate
      else null
    end as rate_value
    from public.tax_rate_schedules
    where tax_rate_schedules.status = 'verified'
      and tax_rate_schedules.ownership_code = ownership
      and tax_rate_schedules.hsn_sac_code = hsn_code
      and tax_rate_schedules.effective_from <= p_as_of
      and (
        tax_rate_schedules.effective_to is null
        or tax_rate_schedules.effective_to >= p_as_of
      )
  ) rates
  where rate_value is not null;

  if distinct_rates = 1 then
    return combined;
  end if;
  return null;
end;
$$;

revoke all on function app_private.delivery_note_gst_rate(uuid, uuid, date)
  from public, anon, authenticated, service_role;

create or replace function app_private.delivery_note_hsn_code(
  p_product uuid,
  p_as_of date
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ownership text;
  hsn_hits integer;
  hsn_code text;
begin
  ownership := app_private.registered_operating_ownership_code();
  if ownership is null or p_product is null or p_as_of is null then
    return null;
  end if;

  select count(*)
  into hsn_hits
  from public.product_hsn_classifications
  where product_hsn_classifications.product_id = p_product
    and product_hsn_classifications.status = 'verified'
    and product_hsn_classifications.ownership_code = ownership
    and product_hsn_classifications.effective_from <= p_as_of
    and (
      product_hsn_classifications.effective_to is null
      or product_hsn_classifications.effective_to >= p_as_of
    );

  if hsn_hits <> 1 then
    return null;
  end if;

  select product_hsn_classifications.hsn_sac_code
  into hsn_code
  from public.product_hsn_classifications
  where product_hsn_classifications.product_id = p_product
    and product_hsn_classifications.status = 'verified'
    and product_hsn_classifications.ownership_code = ownership
    and product_hsn_classifications.effective_from <= p_as_of
    and (
      product_hsn_classifications.effective_to is null
      or product_hsn_classifications.effective_to >= p_as_of
    );

  return hsn_code;
end;
$$;

revoke all on function app_private.delivery_note_hsn_code(uuid, date)
  from public, anon, authenticated, service_role;

create or replace function public.get_delivery_note(target_note uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
  as_of date;
  lines jsonb;
  total_amount numeric;
begin
  if target_note is null or not (select app_private.can_view_delivery_note(target_note)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected
  from public.delivery_notes
  where delivery_notes.id = target_note;

  -- Price and GST windows follow the India date the note was generated.
  as_of := (
    coalesce(selected.generated_at, selected.created_at) at time zone 'Asia/Kolkata'
  )::date;

  select coalesce(
    pg_catalog.jsonb_agg(line_row.payload order by line_row.created_at),
    '[]'::jsonb
  )
  into lines
  from (
    select
      delivery_note_lines.created_at,
      pg_catalog.jsonb_build_object(
        'id', delivery_note_lines.id,
        'product_id', delivery_note_lines.product_id,
        'requested_cases', delivery_note_lines.requested_cases,
        'sku', products.sku,
        'product_name', products.name,
        'created_at', delivery_note_lines.created_at,
        'billing_unit', products.billing_unit,
        'billed_units_per_case', products.billed_units_per_case,
        'unit_amount', priced.unit_amount,
        'case_rate', priced.case_rate,
        'line_amount', priced.line_amount,
        'hsn_sac_code', app_private.delivery_note_hsn_code(products.id, as_of),
        'gst_rate', app_private.delivery_note_gst_rate(products.id, selected.shop_id, as_of)
      ) as payload
    from public.delivery_note_lines
    join public.products on products.id = delivery_note_lines.product_id
    left join lateral (
      select
        unit_price.unit_amount,
        case
          when unit_price.unit_amount is null
            or products.billed_units_per_case is null
            or products.billed_units_per_case <= 0
            then null
          else round(unit_price.unit_amount * products.billed_units_per_case, 2)
        end as case_rate,
        case
          when unit_price.unit_amount is null
            or products.billed_units_per_case is null
            or products.billed_units_per_case <= 0
            then null
          else round(
            delivery_note_lines.requested_cases
              * products.billed_units_per_case
              * unit_price.unit_amount,
            2
          )
        end as line_amount
      from (
        select app_private.delivery_note_unit_price(
          products.id,
          selected.shop_id,
          as_of
        ) as unit_amount
      ) unit_price
    ) priced on true
    where delivery_note_lines.delivery_note_id = target_note
  ) line_row;

  -- Total stays blank when any line has no catalog amount, so a partial sum is not printed.
  select case
    when count(*) = 0 then null
    when count(*) filter (where (line ->> 'line_amount') is null) > 0 then null
    else sum((line ->> 'line_amount')::numeric)
  end
  into total_amount
  from pg_catalog.jsonb_array_elements(lines) as line;

  return pg_catalog.jsonb_build_object(
    'delivery_note',
    to_jsonb(selected),
    'order',
    (
      select pg_catalog.jsonb_build_object(
        'id', orders.id,
        'order_number', orders.order_number,
        'status', orders.status,
        'shop_id', orders.shop_id,
        'branch_id', orders.branch_id
      )
      from public.orders
      where orders.id = selected.order_id
    ),
    'shop',
    (
      select pg_catalog.jsonb_build_object(
        'id', shops.id,
        'name', shops.name,
        'phone', shops.phone,
        'address', shops.address
      )
      from public.shops
      where shops.id = selected.shop_id
    ),
    'godown',
    (
      select pg_catalog.jsonb_build_object(
        'id', branches.id,
        'code', branches.code,
        'name', branches.name
      )
      from public.branches
      where branches.id = selected.branch_id
    ),
    'lines',
    lines,
    'total_amount',
    total_amount,
    'events',
    coalesce(
      (
        select pg_catalog.jsonb_agg(to_jsonb(delivery_note_events) order by delivery_note_events.created_at)
        from public.delivery_note_events
        where delivery_note_events.delivery_note_id = target_note
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.get_delivery_note(uuid) from public, anon;
grant execute on function public.get_delivery_note(uuid) to authenticated;

comment on function public.get_delivery_note(uuid) is
  'One visible delivery note with lines, catalog case rates, line amounts, verified HSN and GST rate, shop, godown, and events.';

-- Print reads the same line payload, and now also carries the note total.
create or replace function public.get_delivery_note_print(target_note uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
  identity jsonb;
  detail jsonb;
  total_cases integer;
begin
  if target_note is null or not (select app_private.can_view_delivery_note(target_note)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected
  from public.delivery_notes
  where delivery_notes.id = target_note;

  if selected.status not in ('generated', 'sent', 'acknowledged') then
    raise exception 'delivery note is not printable' using errcode = '23514';
  end if;

  identity := app_private.read_company_print_identity();
  detail := public.get_delivery_note(target_note);

  select coalesce(sum(delivery_note_lines.requested_cases), 0)
  into total_cases
  from public.delivery_note_lines
  where delivery_note_lines.delivery_note_id = target_note;

  return pg_catalog.jsonb_build_object(
    'print_ready',
    coalesce((identity ->> 'ready')::boolean, false),
    'company',
    identity,
    'delivery_note',
    detail -> 'delivery_note',
    'order',
    detail -> 'order',
    'shop',
    detail -> 'shop',
    'godown',
    detail -> 'godown',
    'lines',
    detail -> 'lines',
    'total_cases',
    total_cases,
    'total_amount',
    detail -> 'total_amount',
    'created_by_name',
    (
      select profiles.full_name
      from public.profiles
      where profiles.id = selected.created_by
    ),
    'generated_by_name',
    (
      select profiles.full_name
      from public.profiles
      where profiles.id = selected.generated_by
    )
  );
end;
$$;

revoke all on function public.get_delivery_note_print(uuid) from public, anon;
grant execute on function public.get_delivery_note_print(uuid) to authenticated;

comment on function public.get_delivery_note_print(uuid) is
  'Printable delivery note with catalog case rates, line amounts, and the note total.';

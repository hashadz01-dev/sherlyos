-- Whole-order packing can mark a coverable line ineligible. Name only the
-- SKUs that are actually short so mixed orders stay readable.

create or replace function app_private.order_pack_blocker_message(target_order uuid, target_branch uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.orders%rowtype;
  availability jsonb;
  line jsonb;
  sku text;
  parts text[] := '{}';
  detail text;
  requested integer;
  eligible_cases integer;
  shortfall integer;
begin
  select *
  into selected
  from public.orders
  where orders.id = target_order;

  availability := app_private.order_availability_for_order(target_order, target_branch);

  if coalesce(availability ->> 'picking_operational', 'false') is distinct from 'true' then
    return left(
      format(
        '%s cannot be packed. %s',
        coalesce(selected.order_number, 'Order'),
        coalesce(availability -> 'cutover_blockers' ->> 0, 'Lot-aware packing is not operational.')
      ),
      280
    );
  end if;

  for line in
    select value
    from pg_catalog.jsonb_array_elements(coalesce(availability -> 'lines', '[]'::jsonb))
  loop
    requested := coalesce((line ->> 'requested_cases')::integer, 0);
    eligible_cases := coalesce((line ->> 'eligible_cases')::integer, 0);
    shortfall := coalesce((line ->> 'shortfall_cases')::integer, 0);
    -- Skip lines whose own FEFO slice covers the request; the order still fails as a whole.
    if shortfall > 0 or eligible_cases < requested then
      select products.sku
      into sku
      from public.products
      where products.id = (line ->> 'product_id')::uuid;

      detail := format(
        '%s needs %s, %s on hand, %s eligible. %s',
        coalesce(sku, line ->> 'product_id'),
        requested,
        coalesce(line ->> 'on_hand_cases', '0'),
        eligible_cases,
        app_private.order_pack_lot_facts((line ->> 'product_id')::uuid)
      );
      parts := array_append(parts, detail);
    end if;
  end loop;

  if coalesce(array_length(parts, 1), 0) = 0 then
    if app_private.order_can_pack(target_order, target_branch) then
      return null;
    end if;
    return left(
      format('%s cannot be packed from packing-eligible stock.', coalesce(selected.order_number, 'Order')),
      280
    );
  end if;

  return left(
    format('%s cannot be packed. %s', coalesce(selected.order_number, 'Order'), array_to_string(parts, ' ')),
    280
  );
end;
$$;

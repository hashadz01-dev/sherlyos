-- Office Manager create-note needs the same FEFO packing check as godown
-- resolution, with SKU and lot expiry named so every blocked order is obvious.

create or replace function app_private.order_pack_lot_facts(target_product uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    string_agg(fact, '; ' order by fact),
    'no lot balance'
  )
  from (
    select
      case
        when stock_lots.expiry_date is not null
          and stock_lots.expiry_date < (select app_private.india_today())
        then format(
          'Lot %s expired %s (%s cases)',
          coalesce(stock_lots.manufacturer_lot_code, stock_lots.id::text),
          stock_lots.expiry_date,
          sum(stock_lot_balances.quantity)::integer
        )
        when stock_lots.expiry_date is null
          and products.expiry_policy = 'expiry_controlled'
        then format(
          'Lot %s unknown expiry (%s cases)',
          coalesce(stock_lots.manufacturer_lot_code, stock_lots.id::text),
          sum(stock_lot_balances.quantity)::integer
        )
        else format(
          'Lot %s expiry %s (%s cases)',
          coalesce(stock_lots.manufacturer_lot_code, stock_lots.id::text),
          coalesce(stock_lots.expiry_date::text, 'n/a'),
          sum(stock_lot_balances.quantity)::integer
        )
      end as fact
    from public.stock_lot_balances
    join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
    join public.products on products.id = stock_lots.product_id
    join public.crates on crates.id = stock_lot_balances.crate_id
    join public.zones on zones.id = crates.zone_id
    where stock_lots.product_id = target_product
      and stock_lot_balances.quantity > 0
      and crates.location_role is distinct from 'quarantine'
      and zones.location_role is distinct from 'quarantine'
    group by
      stock_lots.id,
      stock_lots.manufacturer_lot_code,
      stock_lots.expiry_date,
      products.expiry_policy
  ) facts;
$$;

comment on function app_private.order_pack_lot_facts(uuid) is
  'Human lot/expiry facts for a product so delivery-note packing blockers name the crates that cannot be picked.';

create or replace function app_private.order_can_pack(target_order uuid, target_branch uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  availability jsonb;
  line jsonb;
begin
  availability := app_private.order_availability_for_order(target_order, target_branch);
  if coalesce(availability ->> 'picking_operational', 'false') is distinct from 'true' then
    return false;
  end if;
  for line in
    select value
    from pg_catalog.jsonb_array_elements(coalesce(availability -> 'lines', '[]'::jsonb))
  loop
    if coalesce(line ->> 'eligible', 'false') is distinct from 'true' then
      return false;
    end if;
  end loop;
  return pg_catalog.jsonb_array_length(coalesce(availability -> 'lines', '[]'::jsonb)) > 0;
end;
$$;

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
    if coalesce(line ->> 'eligible', 'false') is distinct from 'true' then
      select products.sku
      into sku
      from public.products
      where products.id = (line ->> 'product_id')::uuid;

      detail := format(
        '%s needs %s, %s on hand, %s eligible. %s',
        coalesce(sku, line ->> 'product_id'),
        coalesce(line ->> 'requested_cases', '0'),
        coalesce(line ->> 'on_hand_cases', '0'),
        coalesce(line ->> 'eligible_cases', '0'),
        app_private.order_pack_lot_facts((line ->> 'product_id')::uuid)
      );
      parts := array_append(parts, detail);
    end if;
  end loop;

  if coalesce(array_length(parts, 1), 0) = 0 then
    return null;
  end if;

  return left(
    format('%s cannot be packed. %s', coalesce(selected.order_number, 'Order'), array_to_string(parts, ' ')),
    280
  );
end;
$$;

comment on function app_private.order_pack_blocker_message(uuid, uuid) is
  'Operator message when a verified order has no packing-eligible FEFO stock.';

create or replace function public.check_plan_order_availability(target_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.orders%rowtype;
  availability jsonb;
  lines jsonb := '[]'::jsonb;
  line jsonb;
  product_row public.products%rowtype;
  lots jsonb;
begin
  if (select auth.uid()) is null
    or not (select app_private.has_permission('delivery_notes.issue'))
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected
  from public.orders
  where orders.id = target_order;

  if selected.id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  availability := app_private.order_availability_for_order(selected.id, selected.branch_id);

  for line in
    select value
    from pg_catalog.jsonb_array_elements(coalesce(availability -> 'lines', '[]'::jsonb))
  loop
    select *
    into product_row
    from public.products
    where products.id = (line ->> 'product_id')::uuid;

    select coalesce(jsonb_agg(lot_row order by lot_row ->> 'expiry_date'), '[]'::jsonb)
    into lots
    from (
      select jsonb_build_object(
        'manufacturer_lot_code', stock_lots.manufacturer_lot_code,
        'expiry_date', stock_lots.expiry_date,
        'status', stock_lots.status,
        'cases', sum(stock_lot_balances.quantity)::integer,
        'expired', stock_lots.expiry_date is not null
          and stock_lots.expiry_date < (select app_private.india_today())
      ) as lot_row
      from public.stock_lot_balances
      join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
      join public.crates on crates.id = stock_lot_balances.crate_id
      join public.zones on zones.id = crates.zone_id
      where stock_lots.product_id = (line ->> 'product_id')::uuid
        and stock_lot_balances.quantity > 0
        and crates.location_role is distinct from 'quarantine'
        and zones.location_role is distinct from 'quarantine'
      group by
        stock_lots.id,
        stock_lots.manufacturer_lot_code,
        stock_lots.expiry_date,
        stock_lots.status
    ) lot_rows;

    lines := lines || jsonb_build_array(
      line || jsonb_build_object(
        'sku', product_row.sku,
        'name', product_row.name,
        'lots', coalesce(lots, '[]'::jsonb)
      )
    );
  end loop;

  return availability || jsonb_build_object(
    'order_id', selected.id,
    'order_number', selected.order_number,
    'can_pack', app_private.order_can_pack(selected.id, selected.branch_id),
    'blocker_message', app_private.order_pack_blocker_message(selected.id, selected.branch_id),
    'lines', lines
  );
end;
$$;

revoke all on function public.check_plan_order_availability(uuid) from public, anon;
grant execute on function public.check_plan_order_availability(uuid) to authenticated;

comment on function public.check_plan_order_availability(uuid) is
  'Office Manager packing check for a verified order before delivery-note create.';

-- Keep create_delivery_note replay/insert behaviour; refuse any order the godown cannot pack.
create or replace function public.create_delivery_note(
  target_order uuid,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  selected_order public.orders%rowtype;
  existing public.delivery_notes%rowtype;
  open_note public.delivery_notes%rowtype;
  created_id uuid;
  line_count integer;
  snapshot jsonb;
  fulfilment_branch uuid;
  pack_blocker text;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select *
  into existing
  from public.delivery_notes
  where delivery_notes.idempotency_key = cleaned_key;

  if found then
    if not (select app_private.can_view_delivery_note(existing.id)) then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    if existing.order_id is distinct from target_order
      or existing.status is distinct from 'draft'
      or existing.created_by is distinct from (select auth.uid())
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;

    return public.get_delivery_note(existing.id);
  end if;

  select *
  into selected_order
  from public.orders
  where orders.id = target_order
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if selected_order.status is distinct from 'verified' then
    raise exception 'delivery note requires a verified order' using errcode = '23514';
  end if;

  fulfilment_branch := selected_order.branch_id;
  if fulfilment_branch is null then
    fulfilment_branch := app_private.resolve_fulfilment_branch_for_order(selected_order.id);
    if fulfilment_branch is null then
      pack_blocker := app_private.order_pack_blocker_message(selected_order.id, null);
      raise exception '%', coalesce(
        pack_blocker,
        'no godown has packing-eligible stock for this order. Expired, unknown-expiry, and unclassified lots cannot be picked'
      )
        using errcode = 'P0001';
    end if;
    update public.orders
    set branch_id = fulfilment_branch
    where orders.id = selected_order.id;
    selected_order.branch_id := fulfilment_branch;
  end if;

  -- Stamped godown must still FEFO-cover every line before a note is issued.
  if not app_private.order_can_pack(selected_order.id, fulfilment_branch) then
    pack_blocker := app_private.order_pack_blocker_message(selected_order.id, fulfilment_branch);
    raise exception '%', coalesce(
      pack_blocker,
      'no godown has packing-eligible stock for this order. Expired, unknown-expiry, and unclassified lots cannot be picked'
    )
      using errcode = 'P0001';
  end if;

  perform app_private.assert_delivery_note_issuer(fulfilment_branch);

  open_note := app_private.lock_open_delivery_note_for_order(selected_order.id);
  if open_note.id is not null then
    raise exception 'order already has an active delivery note' using errcode = '23505';
  end if;

  select count(*)
  into line_count
  from public.order_lines
  where order_lines.order_id = selected_order.id;

  if line_count < 1 then
    raise exception 'order has no lines' using errcode = '23514';
  end if;

  begin
    insert into public.delivery_notes (
      order_id,
      shop_id,
      branch_id,
      status,
      version,
      idempotency_key,
      created_by
    )
    values (
      selected_order.id,
      selected_order.shop_id,
      fulfilment_branch,
      'draft',
      1,
      cleaned_key,
      (select auth.uid())
    )
    returning id into created_id;
  exception
    when unique_violation then
      select *
      into existing
      from public.delivery_notes
      where delivery_notes.idempotency_key = cleaned_key;

      if found then
        if not (select app_private.can_view_delivery_note(existing.id)) then
          raise exception 'not authorized' using errcode = '42501';
        end if;
        if existing.order_id is distinct from target_order
          or existing.status is distinct from 'draft'
          or existing.created_by is distinct from (select auth.uid())
        then
          raise exception 'idempotency key does not match the original request'
            using errcode = '23514';
        end if;
        return public.get_delivery_note(existing.id);
      end if;

      raise exception 'order already has an active delivery note' using errcode = '23505';
  end;

  insert into public.delivery_note_lines (delivery_note_id, product_id, requested_cases)
  select created_id, order_lines.product_id, order_lines.requested_cases
  from public.order_lines
  where order_lines.order_id = selected_order.id
  order by order_lines.product_id;

  snapshot := app_private.current_delivery_note_line_snapshot(created_id);

  insert into public.delivery_note_events (
    delivery_note_id,
    event_type,
    from_status,
    to_status,
    actor_id,
    version,
    idempotency_key,
    line_snapshot
  )
  values (
    created_id,
    'created',
    null,
    'draft',
    (select auth.uid()),
    1,
    cleaned_key,
    snapshot
  );

  return public.get_delivery_note(created_id);
end;
$$;

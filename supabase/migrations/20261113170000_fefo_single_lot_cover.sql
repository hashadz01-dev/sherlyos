-- FEFO/FIFO single-lot cover overwrite.
-- When the earliest eligible lot cannot cover the full line alone, prefer the
-- earliest later lot that can cover the whole requested quantity in one lot.
-- If no single lot covers, keep the existing multi-lot FEFO/FIFO split.
-- Preserves quarantine / damage-hold exclusions from the M5.3 planner.
-- Does not post stock or change cutover flags.

create or replace function app_private.picking_line_plan(
  p_product uuid,
  p_branch uuid,
  p_requested integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  product_policy text;
  blockers text[] := '{}';
  notes text[] := '{}';
  remaining integer;
  take_qty integer;
  allocated integer := 0;
  slices jsonb := '[]'::jsonb;
  grain record;
  head_lot_id uuid;
  head_lot_available integer := 0;
  head_lot_code text;
  head_lot_expiry date;
  cover_lot_id uuid;
  cover_lot_available integer := 0;
  cover_lot_code text;
  cover_lot_expiry date;
  restrict_lot_id uuid;
  allocation_mode text := 'fefo';
begin
  select products.expiry_policy
  into product_policy
  from public.products
  where products.id = p_product;

  if product_policy is distinct from 'expiry_controlled'
    and product_policy is distinct from 'non_expiring'
  then
    return pg_catalog.jsonb_build_object(
      'product_id', p_product,
      'requested_cases', p_requested,
      'allocated_cases', 0,
      'shortfall_cases', p_requested,
      'eligible', false,
      'allocation_mode', 'blocked',
      'single_lot_cover', false,
      'blockers', jsonb_build_array('Unclassified products cannot be allocated.'),
      'notes', '[]'::jsonb,
      'slices', '[]'::jsonb
    );
  end if;

  -- Lot totals in FEFO/FIFO order (sum across crates for the same lot).
  select
    lot_rollups.lot_id,
    lot_rollups.lot_available,
    lot_rollups.manufacturer_lot_code,
    lot_rollups.expiry_date
  into
    head_lot_id,
    head_lot_available,
    head_lot_code,
    head_lot_expiry
  from (
    select
      stock_lots.id as lot_id,
      stock_lots.manufacturer_lot_code,
      stock_lots.expiry_date,
      stock_lots.received_on,
      sum(
        app_private.picking_available_cases(stock_lots.id, stock_lot_balances.crate_id)
      )::integer as lot_available
    from public.stock_lot_balances
    join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
    join public.crates on crates.id = stock_lot_balances.crate_id
    join public.zones on zones.id = crates.zone_id
    where stock_lots.product_id = p_product
      and stock_lots.branch_id = p_branch
      and zones.branch_id = p_branch
      and stock_lots.status = 'available'
      and crates.location_role is distinct from 'quarantine'
      and zones.location_role is distinct from 'quarantine'
      and stock_lot_balances.quantity > 0
      and (
        (
          product_policy = 'expiry_controlled'
          and stock_lots.expiry_date is not null
          and stock_lots.expiry_date >= current_date
        )
        or (
          product_policy = 'non_expiring'
          and stock_lots.expiry_date is null
          and stock_lots.received_on is not null
        )
      )
    group by
      stock_lots.id,
      stock_lots.manufacturer_lot_code,
      stock_lots.expiry_date,
      stock_lots.received_on
    having sum(
      app_private.picking_available_cases(stock_lots.id, stock_lot_balances.crate_id)
    ) > 0
    order by
      case when product_policy = 'expiry_controlled' then stock_lots.expiry_date end asc nulls last,
      stock_lots.received_on asc nulls last,
      stock_lots.id
  ) as lot_rollups
  limit 1;

  -- Earliest lot (FEFO/FIFO) that alone covers the full requested quantity.
  select
    lot_rollups.lot_id,
    lot_rollups.lot_available,
    lot_rollups.manufacturer_lot_code,
    lot_rollups.expiry_date
  into
    cover_lot_id,
    cover_lot_available,
    cover_lot_code,
    cover_lot_expiry
  from (
    select
      stock_lots.id as lot_id,
      stock_lots.manufacturer_lot_code,
      stock_lots.expiry_date,
      stock_lots.received_on,
      sum(
        app_private.picking_available_cases(stock_lots.id, stock_lot_balances.crate_id)
      )::integer as lot_available
    from public.stock_lot_balances
    join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
    join public.crates on crates.id = stock_lot_balances.crate_id
    join public.zones on zones.id = crates.zone_id
    where stock_lots.product_id = p_product
      and stock_lots.branch_id = p_branch
      and zones.branch_id = p_branch
      and stock_lots.status = 'available'
      and crates.location_role is distinct from 'quarantine'
      and zones.location_role is distinct from 'quarantine'
      and stock_lot_balances.quantity > 0
      and (
        (
          product_policy = 'expiry_controlled'
          and stock_lots.expiry_date is not null
          and stock_lots.expiry_date >= current_date
        )
        or (
          product_policy = 'non_expiring'
          and stock_lots.expiry_date is null
          and stock_lots.received_on is not null
        )
      )
    group by
      stock_lots.id,
      stock_lots.manufacturer_lot_code,
      stock_lots.expiry_date,
      stock_lots.received_on
    having sum(
      app_private.picking_available_cases(stock_lots.id, stock_lot_balances.crate_id)
    ) >= p_requested
    order by
      case when product_policy = 'expiry_controlled' then stock_lots.expiry_date end asc nulls last,
      stock_lots.received_on asc nulls last,
      stock_lots.id
  ) as lot_rollups
  limit 1;

  -- Overwrite: head lot is short for the full line, but another single lot covers it.
  if head_lot_id is not null
    and head_lot_available < p_requested
    and cover_lot_id is not null
    and cover_lot_id is distinct from head_lot_id
  then
    restrict_lot_id := cover_lot_id;
    allocation_mode := 'single_lot_cover';
    notes := array_append(
      notes,
      format(
        'Single-lot cover overwrite: skipped head lot %s (%s available < %s requested); using lot %s (%s available).',
        coalesce(head_lot_code, head_lot_id::text),
        head_lot_available,
        p_requested,
        coalesce(cover_lot_code, cover_lot_id::text),
        cover_lot_available
      )
    );
  elsif head_lot_id is not null and head_lot_available >= p_requested then
    allocation_mode := 'fefo';
  else
    allocation_mode := 'fefo_split';
  end if;

  remaining := p_requested;

  for grain in
    select
      stock_lots.id as lot_id,
      stock_lot_balances.crate_id,
      stock_lots.expiry_date,
      stock_lots.received_on,
      stock_lots.manufacturer_lot_code,
      stock_lots.status,
      crates.code as crate_code,
      zones.code as zone_code,
      app_private.picking_available_cases(stock_lots.id, stock_lot_balances.crate_id) as available
    from public.stock_lot_balances
    join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
    join public.crates on crates.id = stock_lot_balances.crate_id
    join public.zones on zones.id = crates.zone_id
    where stock_lots.product_id = p_product
      and stock_lots.branch_id = p_branch
      and zones.branch_id = p_branch
      and stock_lots.status = 'available'
      and crates.location_role is distinct from 'quarantine'
      and zones.location_role is distinct from 'quarantine'
      and stock_lot_balances.quantity > 0
      and (restrict_lot_id is null or stock_lots.id = restrict_lot_id)
      and (
        (
          product_policy = 'expiry_controlled'
          and stock_lots.expiry_date is not null
          and stock_lots.expiry_date >= current_date
        )
        or (
          product_policy = 'non_expiring'
          and stock_lots.expiry_date is null
          and stock_lots.received_on is not null
        )
      )
    order by
      case when product_policy = 'expiry_controlled' then stock_lots.expiry_date end asc nulls last,
      stock_lots.received_on asc nulls last,
      stock_lots.id,
      stock_lot_balances.crate_id
  loop
    if grain.available < 1 or remaining < 1 then
      continue;
    end if;
    take_qty := least(remaining, grain.available);
    allocated := allocated + take_qty;
    remaining := remaining - take_qty;
    slices := slices || jsonb_build_array(pg_catalog.jsonb_build_object(
      'lot_id', grain.lot_id,
      'crate_id', grain.crate_id,
      'crate_code', grain.crate_code,
      'zone_code', grain.zone_code,
      'manufacturer_lot_code', grain.manufacturer_lot_code,
      'expiry_date', grain.expiry_date,
      'received_on', grain.received_on,
      'available_cases', grain.available,
      'reserved_cases', take_qty,
      'policy', product_policy
    ));
  end loop;

  if remaining > 0 then
    if product_policy = 'expiry_controlled' then
      blockers := array_append(
        blockers,
        'Insufficient eligible FEFO stock. Expired, unknown-expiry, and legacy-unattributed lots are excluded.'
      );
    else
      blockers := array_append(
        blockers,
        'Insufficient eligible FIFO stock. Lots without received_on and legacy-unattributed lots are excluded.'
      );
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'product_id', p_product,
    'expiry_policy', product_policy,
    'requested_cases', p_requested,
    'allocated_cases', allocated,
    'shortfall_cases', remaining,
    'eligible', remaining = 0,
    'allocation_mode', allocation_mode,
    'single_lot_cover', allocation_mode = 'single_lot_cover',
    'skipped_head_lot', case
      when allocation_mode = 'single_lot_cover' then jsonb_build_object(
        'lot_id', head_lot_id,
        'manufacturer_lot_code', head_lot_code,
        'expiry_date', head_lot_expiry,
        'available_cases', head_lot_available
      )
      else null
    end,
    'cover_lot', case
      when allocation_mode = 'single_lot_cover' then jsonb_build_object(
        'lot_id', cover_lot_id,
        'manufacturer_lot_code', cover_lot_code,
        'expiry_date', cover_lot_expiry,
        'available_cases', cover_lot_available
      )
      else null
    end,
    'blockers', to_jsonb(blockers),
    'notes', to_jsonb(notes),
    'slices', slices
  );
end;
$$;

revoke all on function app_private.picking_line_plan(uuid, uuid, integer)
  from public, anon, authenticated, service_role;

comment on function app_private.picking_line_plan(uuid, uuid, integer) is
  'FEFO/FIFO line planner. When the head lot cannot cover the full line alone, prefers a later single lot that can; otherwise splits across FEFO/FIFO grains.';

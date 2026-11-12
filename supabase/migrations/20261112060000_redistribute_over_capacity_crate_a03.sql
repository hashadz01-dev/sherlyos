-- One-time repair: A-03 held 118 cases of AVT-COFFEE-100G (lot 3221) against a
-- 50-case visual capacity. capacity_cases is still informational (not a hard
-- reject). Spread the grain evenly across Zone A crates A-02 / A-03 / A-04
-- (40 / 39 / 39) via lot-aware CRATE_TRANSFER postings so aggregate and lot
-- balances stay aligned.

do $repair$
declare
  actor uuid;
  target_product uuid := '0b53e541-03c7-49c3-8d8e-0125c51699d0';
  target_lot uuid := '7bdf8f50-9b34-4b5c-aef5-0a4af0f42a78';
  source_crate uuid := '74df9fb2-d3c7-4158-a660-cb8a02aea117'; -- A-03
  dest_a02 uuid := 'ea364be8-9784-47c8-98c7-cf19539c6435';
  dest_a04 uuid := 'b493d4af-d133-4b4f-b2c1-84032b817eb5';
  source_qty integer;
  created_id uuid;
  reference_number text;
  lot_deltas jsonb;
  move record;
begin
  select profiles.id into actor
  from public.profiles
  where profiles.email = 'testgodownmanager@gmail.com'
  limit 1;

  if actor is null then
    select profiles.id into actor
    from public.profiles
    order by profiles.created_at
    limit 1;
  end if;

  if actor is null then
    raise exception 'no actor profile available for capacity redistribution';
  end if;

  -- prepare_stock_locations / can_work_at_branch need auth.uid().
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', actor::text, 'role', 'authenticated')::text,
    true
  );

  if not app_private.stock_lots_dual_write_enabled() then
    raise exception 'dual-write must be enabled for lot-aware redistribution';
  end if;

  select coalesce(stock_balances.quantity, 0)
  into source_qty
  from public.stock_balances
  where stock_balances.crate_id = source_crate
    and stock_balances.product_id = target_product;

  -- Idempotent: only redistribute while A-03 still holds the overflow grain.
  if source_qty is distinct from 118 then
    raise notice 'skip A-03 coffee redistribution: expected 118 on hand, found %', source_qty;
  else
    for move in
      select * from (
        values
          (dest_a02, 39, 'A-02'),
          (dest_a04, 39, 'A-04')
      ) as m(destination_crate, quantity, crate_code)
    loop
      reference_number := 'TR-'
        || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD')
        || '-'
        || lpad(nextval('public.stock_reference_seq')::text, 6, '0');

      insert into public.stock_transactions (
        transaction_type,
        reference_number,
        actor_id,
        idempotency_key,
        request_fingerprint,
        notes,
        product_id,
        source_crate_id,
        destination_crate_id,
        quantity
      ) values (
        'CRATE_TRANSFER',
        reference_number,
        actor,
        'capacity-repair-a03-coffee-' || move.crate_code || '-' || move.quantity::text,
        'CAPACITY_REPAIR|A-03|AVT-COFFEE-100G|' || move.crate_code || '|' || move.quantity::text,
        'Capacity repair: redistribute AVT-COFFEE-100G lot 3221 from over-capacity A-03',
        target_product,
        source_crate,
        move.destination_crate,
        move.quantity
      )
      returning id into created_id;

      insert into public.stock_ledger (
        transaction_id, product_id, crate_id, quantity, actor_id, posted_at, lot_id
      )
      select
        created_id,
        target_product,
        entries.crate_id,
        entries.quantity,
        stock_transactions.actor_id,
        stock_transactions.posted_at,
        target_lot
      from public.stock_transactions
      cross join (
        values
          (source_crate, -move.quantity),
          (move.destination_crate, move.quantity)
      ) as entries(crate_id, quantity)
      where stock_transactions.id = created_id;

      lot_deltas := jsonb_build_array(
        jsonb_build_object(
          'product_id', target_product,
          'lot_id', target_lot,
          'crate_id', source_crate,
          'quantity', -move.quantity
        ),
        jsonb_build_object(
          'product_id', target_product,
          'lot_id', target_lot,
          'crate_id', move.destination_crate,
          'quantity', move.quantity
        )
      );

      perform app_private.apply_lot_aware_stock_deltas(created_id, lot_deltas);

      perform app_private.write_audit(
        actor,
        'post_crate_transfer',
        'stock_transactions',
        created_id,
        jsonb_build_object(
          'reference_number', reference_number,
          'reason', 'capacity_repair_a03',
          'product_id', target_product,
          'source_crate_id', source_crate,
          'destination_crate_id', move.destination_crate,
          'quantity', move.quantity,
          'dual_write', true
        )
      );
    end loop;
  end if;

  -- Same class of overflow on B-02: AVT-COFFEE-200G lot 3221 at 95 / 50.
  -- Spread evenly onto B-01 (47) and leave 48 on B-02.
  declare
    b02_product uuid := '7b580576-4985-4299-8654-8ce2278ccbef';
    b02_lot uuid := 'ef1cfcc9-212c-4509-b3d9-a5ab0e6bdf21';
    b02_crate uuid := 'bb6ef49d-9401-4a65-8076-c77dcde03a7f';
    b01_crate uuid := '17974ac0-d707-4b67-818a-c747abcc233e';
    b02_qty integer;
  begin
    select coalesce(stock_balances.quantity, 0)
    into b02_qty
    from public.stock_balances
    where stock_balances.crate_id = b02_crate
      and stock_balances.product_id = b02_product;

    if b02_qty is distinct from 95 then
      raise notice 'skip B-02 coffee redistribution: expected 95 on hand, found %', b02_qty;
    else
      reference_number := 'TR-'
        || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD')
        || '-'
        || lpad(nextval('public.stock_reference_seq')::text, 6, '0');

      insert into public.stock_transactions (
        transaction_type,
        reference_number,
        actor_id,
        idempotency_key,
        request_fingerprint,
        notes,
        product_id,
        source_crate_id,
        destination_crate_id,
        quantity
      ) values (
        'CRATE_TRANSFER',
        reference_number,
        actor,
        'capacity-repair-b02-coffee-B-01-47',
        'CAPACITY_REPAIR|B-02|AVT-COFFEE-200G|B-01|47',
        'Capacity repair: redistribute AVT-COFFEE-200G lot 3221 from over-capacity B-02',
        b02_product,
        b02_crate,
        b01_crate,
        47
      )
      returning id into created_id;

      insert into public.stock_ledger (
        transaction_id, product_id, crate_id, quantity, actor_id, posted_at, lot_id
      )
      select
        created_id,
        b02_product,
        entries.crate_id,
        entries.quantity,
        stock_transactions.actor_id,
        stock_transactions.posted_at,
        b02_lot
      from public.stock_transactions
      cross join (
        values
          (b02_crate, -47),
          (b01_crate, 47)
      ) as entries(crate_id, quantity)
      where stock_transactions.id = created_id;

      lot_deltas := jsonb_build_array(
        jsonb_build_object(
          'product_id', b02_product,
          'lot_id', b02_lot,
          'crate_id', b02_crate,
          'quantity', -47
        ),
        jsonb_build_object(
          'product_id', b02_product,
          'lot_id', b02_lot,
          'crate_id', b01_crate,
          'quantity', 47
        )
      );

      perform app_private.apply_lot_aware_stock_deltas(created_id, lot_deltas);

      perform app_private.write_audit(
        actor,
        'post_crate_transfer',
        'stock_transactions',
        created_id,
        jsonb_build_object(
          'reference_number', reference_number,
          'reason', 'capacity_repair_b02',
          'product_id', b02_product,
          'source_crate_id', b02_crate,
          'destination_crate_id', b01_crate,
          'quantity', 47,
          'dual_write', true
        )
      );
    end if;
  end;
end;
$repair$;

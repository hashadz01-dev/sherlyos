-- Retire Godown-1 leftover zones QRN and uat_z1.
-- Saleable UAT cases move into planned storage crates. The quarantined case
-- moves into operational Zone F. History rows stay; the empty leftover
-- locations are deactivated so they leave the godown layout.
-- This supersedes the unapplied 20261106150000 Zone F draft, which left QRN
-- in place and did not move stock.

-- Allow Zone F beside the legacy QRN zone. Code uniqueness stays.
drop index if exists public.zones_branch_quarantine_key;
drop index if exists public.crates_zone_quarantine_key;

alter table public.zones
  drop constraint if exists zones_quarantine_code_allowlist;
alter table public.zones
  add constraint zones_quarantine_code_allowlist
  check (
    location_role <> 'quarantine'
    or lower(code) in ('f', 'qrn')
  );

alter table public.crates
  drop constraint if exists crates_quarantine_code_allowlist;
alter table public.crates
  add constraint crates_quarantine_code_allowlist
  check (
    location_role <> 'quarantine'
    or lower(code) in ('f-01', 'f-02', 'f-03', 'f-04', 'qrn-01')
  );

create unique index if not exists zones_one_operational_quarantine_zone
  on public.zones (branch_id)
  where location_role = 'quarantine' and lower(code) = 'f';

create unique index if not exists zones_one_legacy_quarantine_zone
  on public.zones (branch_id)
  where location_role = 'quarantine' and lower(code) = 'qrn';

create or replace function app_private.guard_quarantine_crate_parent()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  parent_code text;
  parent_role text;
begin
  if new.location_role is distinct from 'quarantine' then
    return new;
  end if;

  select lower(zones.code), zones.location_role
  into parent_code, parent_role
  from public.zones
  where zones.id = new.zone_id;

  if parent_role is distinct from 'quarantine' then
    raise exception 'a quarantine crate requires a quarantine zone'
      using errcode = '23514';
  end if;

  if lower(new.code) = 'qrn-01' and parent_code is distinct from 'qrn' then
    raise exception 'QRN-01 can belong only to the legacy QRN zone'
      using errcode = '23514';
  end if;

  if lower(new.code) in ('f-01', 'f-02', 'f-03', 'f-04')
    and parent_code is distinct from 'f'
  then
    raise exception 'F crates can belong only to Zone F'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists crates_quarantine_parent_guard on public.crates;
create trigger crates_quarantine_parent_guard
  before insert or update of zone_id, code, location_role
  on public.crates
  for each row
  execute function app_private.guard_quarantine_crate_parent();

-- The location-role trigger accepts a quarantine insert only while this token is set
-- in the same statement. A later statement would lose a transaction-local GUC.
do $provision$
begin
  perform app_private.enable_trusted_guc('app.quarantine_location_write');

  insert into public.zones (branch_id, code, name, description, location_role)
  select
    branches.id,
    'F',
    'Zone F',
    'Operational quarantine.',
    'quarantine'
  from public.branches
  where branches.code in ('gd_1', 'gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
    and not exists (
      select 1
      from public.zones existing
      where existing.branch_id = branches.id
        and lower(existing.code) = 'f'
    );

  insert into public.crates (
    zone_id, code, name, description, location_role, capacity_cases
  )
  select
    zones.id,
    slot.code,
    slot.label,
    'Operational quarantine crate. Not available for normal picking.',
    'quarantine',
    50
  from public.zones
  join public.branches on branches.id = zones.branch_id
  cross join (
    values
      ('F-01', 'Crate 01'),
      ('F-02', 'Crate 02'),
      ('F-03', 'Crate 03'),
      ('F-04', 'Crate 04')
  ) as slot(code, label)
  where branches.code in ('gd_1', 'gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
    and lower(zones.code) = 'f'
    and zones.location_role = 'quarantine'
    and not exists (
      select 1
      from public.crates existing
      where existing.zone_id = zones.id
        and lower(existing.code) = lower(slot.code)
    );
end;
$provision$;

-- New damage intake must land in Zone F. The old helper could recreate QRN.
create or replace function app_private.select_zone_f_crate(
  target_godown uuid,
  requested_cases integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  crate_ids uuid[];
  candidate record;
begin
  if target_godown is null
    or not app_private.trusted_guc_active('app.damage_stock_write')
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if requested_cases is null or requested_cases < 1 then
    raise exception 'quarantine intake quantity must be positive'
      using errcode = '23514';
  end if;

  select array_agg(crates.id order by crates.id)
  into crate_ids
  from public.crates
  join public.zones on zones.id = crates.zone_id
  join public.branches on branches.id = zones.branch_id
  where zones.branch_id = target_godown
    and lower(zones.code) = 'f'
    and zones.location_role = 'quarantine'
    and zones.is_active
    and lower(crates.code) in ('f-01', 'f-02', 'f-03', 'f-04')
    and crates.location_role = 'quarantine'
    and crates.is_active
    and branches.is_active;

  if crate_ids is null or cardinality(crate_ids) <> 4 then
    raise exception 'zone F quarantine layout is incomplete'
      using errcode = '23514';
  end if;

  perform app_private.prepare_stock_locations(crate_ids);

  perform stock_balances.crate_id
  from public.stock_balances
  where stock_balances.crate_id = any (crate_ids)
  order by stock_balances.crate_id, stock_balances.product_id
  for update;

  for candidate in
    select
      crates.id,
      crates.capacity_cases,
      coalesce(sum(stock_balances.quantity), 0)::integer as on_hand
    from public.crates
    left join public.stock_balances on stock_balances.crate_id = crates.id
    where crates.id = any (crate_ids)
    group by crates.id, crates.code, crates.capacity_cases
    order by crates.code
  loop
    if candidate.capacity_cases - candidate.on_hand >= requested_cases then
      return candidate.id;
    end if;
  end loop;

  raise exception 'no quarantine crate can accept the requested quantity'
    using errcode = '23514';
end;
$function$;

revoke all on function app_private.select_zone_f_crate(uuid, integer)
  from public, anon, authenticated, service_role;

create or replace function app_private.ensure_godown_quarantine_crate(target_godown uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
begin
  raise exception 'quarantine intake must use select_zone_f_crate with a quantity'
    using errcode = '23514';
end;
$function$;

do $patch$
declare
  fn regprocedure;
  source text;
  old_call text;
  new_call text;
  targets text[][] := array[
    array[
      'app_private.isolate_shop_return_damage(public.damage_reports)',
      'q_crate := app_private.ensure_godown_quarantine_crate(header.godown_id);',
      'q_crate := app_private.select_zone_f_crate(header.godown_id, coalesce((select sum(lines.quantity_cases) from public.damage_report_lines lines where lines.damage_report_id = header.id), 0));'
    ],
    array[
      'public.transfer_verified_damage_to_quarantine(uuid,integer,text)',
      'q_crate := app_private.ensure_godown_quarantine_crate(selected.godown_id);',
      'q_crate := app_private.select_zone_f_crate(selected.godown_id, coalesce((select sum(holds.quantity_cases) from public.damage_stock_holds holds where holds.damage_report_id = selected.id and holds.status = ''active'' and holds.hold_kind = ''on_hand_deduction''), 0));'
    ],
    array[
      'public.post_delivery_return(uuid,integer,text)',
      'quarantine_crate := app_private.ensure_godown_quarantine_crate(header.branch_id);',
      'quarantine_crate := app_private.select_zone_f_crate(header.branch_id, coalesce((select sum(lots.damaged_cases + lots.uncertain_cases) from public.stock_delivery_return_lots lots where lots.return_id = header.id), 0));'
    ]
  ];
begin
  for fn, old_call, new_call in
    select targets[i][1]::regprocedure, targets[i][2], targets[i][3]
    from generate_subscripts(targets, 1) as i
  loop
    source := pg_get_functiondef(fn);
    if position(new_call in source) > 0 then
      continue;
    end if;
    if position(old_call in source) = 0 then
      raise exception 'quarantine caller % no longer contains the reviewed call', fn;
    end if;
    execute replace(source, old_call, new_call);
  end loop;
end;
$patch$;

do $retire$
declare
  actor uuid;
  godown uuid := '798bacf9-2212-43fc-9cbb-2fe1e7367a93';
  uat_zone uuid := '43230545-e3b2-4fef-a8c4-cd6fa93a4f34';
  uat_crate uuid := '351e1770-a537-4a90-863d-5c76d9a301c7';
  qrn_zone uuid := '950a8964-1b5c-4303-8e20-18669a443b80';
  qrn_crate uuid := '41375776-a323-40ed-a128-fee651fd48d8';
  dest_a01 uuid;
  dest_d01 uuid;
  dest_d02 uuid;
  dest_f01 uuid;
  baseline_qty integer;
  created_id uuid;
  reference_number text;
  lot_deltas jsonb;
  move record;
  source_qty integer;
  q_product uuid := '061dddb4-7c45-4842-84f6-e9a069cbe6c6';
  q_lot uuid := '458946bc-1f48-4ea0-815f-9b81854b4fdc';
  q_report uuid := 'f611c58f-4ddd-400c-81e0-a0255c900d54';
  q_hold uuid := '61457ad4-62d8-4fe7-bbf7-01e58f8b67e0';
begin
  if (
    select count(*)
    from public.zones
    join public.branches on branches.id = zones.branch_id
    where branches.code in ('gd_1', 'gd_2', 'gd_3', 'gd_4', 'gd_5', 'gd_6', 'gd_7')
      and zones.code = 'F'
      and zones.location_role = 'quarantine'
      and zones.is_active
  ) <> 7 then
    raise exception 'expected seven active Zone F records';
  end if;

  if (
    select count(*)
    from public.crates
    join public.zones on zones.id = crates.zone_id
    where zones.code = 'F'
      and crates.location_role = 'quarantine'
      and crates.code in ('F-01', 'F-02', 'F-03', 'F-04')
      and crates.is_active
      and crates.capacity_cases = 50
  ) <> 28 then
    raise exception 'expected 28 active Zone F crates';
  end if;

  select crates.id into dest_a01
  from public.crates
  join public.zones on zones.id = crates.zone_id
  where zones.branch_id = godown and zones.code = 'A' and crates.code = 'A-01';

  select crates.id into dest_d01
  from public.crates
  join public.zones on zones.id = crates.zone_id
  where zones.branch_id = godown and zones.code = 'D' and crates.code = 'D-01';

  select crates.id into dest_d02
  from public.crates
  join public.zones on zones.id = crates.zone_id
  where zones.branch_id = godown and zones.code = 'D' and crates.code = 'D-02';

  select crates.id into dest_f01
  from public.crates
  join public.zones on zones.id = crates.zone_id
  where zones.branch_id = godown and zones.code = 'F' and crates.code = 'F-01';

  if dest_a01 is null or dest_d01 is null or dest_d02 is null or dest_f01 is null then
    raise exception 'Godown-1 destination crates are missing';
  end if;

  if not exists (
    select 1 from public.zones
    where id = uat_zone and branch_id = godown and code = 'uat_z1'
  ) or not exists (
    select 1 from public.crates
    where id = uat_crate and zone_id = uat_zone and code = 'uat_c1'
  ) or not exists (
    select 1 from public.zones
    where id = qrn_zone and branch_id = godown and code = 'QRN' and location_role = 'quarantine'
  ) or not exists (
    select 1 from public.crates
    where id = qrn_crate and zone_id = qrn_zone and code = 'QRN-01' and location_role = 'quarantine'
  ) then
    raise exception 'legacy location ids do not match Godown-1';
  end if;

  select profiles.id into actor
  from public.profiles
  where profiles.id = 'cdc087c0-0295-425d-8dbe-9a91030bf012'
    and profiles.email = 'jeffinpappachan110@gmail.com';

  if actor is null then
    raise exception 'admin actor profile is missing';
  end if;

  -- Location checks use auth.uid().
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', actor::text, 'role', 'authenticated')::text,
    true
  );

  if not app_private.stock_lots_dual_write_enabled() then
    raise exception 'dual-write must be enabled for lot-aware transfers';
  end if;

  select coalesce(sum(quantity), 0) into baseline_qty from public.stock_balances;

  -- Transfers refuse inactive locations, so the UAT crate is opened only for the move.
  update public.zones set is_active = true where id = uat_zone;
  update public.crates set is_active = true where id = uat_crate;

  for move in
    select * from (
      values
        (
          'ba96d333-ebdc-4445-87bb-65915d8f5ebb'::uuid,
          'e9ef206b-6bd7-4af9-968c-606e6e9a0553'::uuid,
          dest_a01,
          9,
          'A-01',
          'AVT-CATER-BLEND-1KG'
        ),
        (
          '861ddd66-fc65-4309-9ec8-5d4c1cc4beb6'::uuid,
          '4bff0afc-ff20-415d-855b-d8f4fbdecd03'::uuid,
          dest_d01,
          19,
          'D-01',
          'AVT-PREM-DUST-1KG'
        ),
        (
          '8ef56e6f-1ea7-428a-8285-15895742959c'::uuid,
          '3c1515cb-2014-47f7-8239-504dff36bf79'::uuid,
          dest_d02,
          18,
          'D-02',
          'GOODLIFE-MILK-500ML'
        )
    ) as planned(product_id, lot_id, destination_crate, quantity, crate_code, sku)
  loop
    select coalesce(stock_lot_balances.quantity, 0)
    into source_qty
    from public.stock_lot_balances
    where stock_lot_balances.lot_id = move.lot_id
      and stock_lot_balances.crate_id = uat_crate;

    if source_qty is distinct from move.quantity then
      raise exception 'uat_c1 % expected % cases, found %', move.sku, move.quantity, source_qty;
    end if;

    reference_number := 'TR-'
      || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD')
      || '-'
      || lpad(nextval('public.stock_reference_seq')::text, 6, '0');

    insert into public.stock_transactions (
      transaction_type, reference_number, actor_id, idempotency_key, request_fingerprint,
      notes, product_id, source_crate_id, destination_crate_id, quantity
    ) values (
      'CRATE_TRANSFER',
      reference_number,
      actor,
      'retire-uat-c1-' || move.sku || '-' || move.crate_code,
      'RETIRE_LEGACY|uat_c1|' || move.sku || '|' || move.crate_code || '|' || move.quantity::text,
      'Move leftover UAT stock from uat_c1 into ' || move.crate_code,
      move.product_id,
      uat_crate,
      move.destination_crate,
      move.quantity
    )
    returning id into created_id;

    insert into public.stock_ledger (
      transaction_id, product_id, crate_id, quantity, actor_id, posted_at, lot_id
    )
    select
      created_id,
      move.product_id,
      entries.crate_id,
      entries.quantity,
      stock_transactions.actor_id,
      stock_transactions.posted_at,
      move.lot_id
    from public.stock_transactions
    cross join (
      values (uat_crate, -move.quantity), (move.destination_crate, move.quantity)
    ) as entries(crate_id, quantity)
    where stock_transactions.id = created_id;

    lot_deltas := jsonb_build_array(
      jsonb_build_object(
        'product_id', move.product_id,
        'lot_id', move.lot_id,
        'crate_id', uat_crate,
        'quantity', -move.quantity
      ),
      jsonb_build_object(
        'product_id', move.product_id,
        'lot_id', move.lot_id,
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
        'reason', 'retire_legacy_uat_zone',
        'product_id', move.product_id,
        'source_crate_id', uat_crate,
        'destination_crate_id', move.destination_crate,
        'quantity', move.quantity,
        'dual_write', true
      )
    );
  end loop;

  -- Quarantined stock and its active hold move together into Zone F.
  select coalesce(stock_lot_balances.quantity, 0)
  into source_qty
  from public.stock_lot_balances
  where stock_lot_balances.lot_id = q_lot
    and stock_lot_balances.crate_id = qrn_crate;

  if source_qty is distinct from 1 then
    raise exception 'QRN-01 expected 1 quarantined case, found %', source_qty;
  end if;

  if not exists (
    select 1
    from public.damage_stock_holds
    where id = q_hold
      and crate_id = qrn_crate
      and lot_id = q_lot
      and status = 'active'
      and hold_kind = 'quarantine_intake'
      and quantity_cases = 1
  ) then
    raise exception 'active quarantine hold is not on QRN-01';
  end if;

  perform set_config('app.damage_write', 'on', true);
  perform app_private.enable_trusted_guc('app.damage_stock_write');

  reference_number := 'TR-'
    || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDD')
    || '-'
    || lpad(nextval('public.stock_reference_seq')::text, 6, '0');

  insert into public.stock_transactions (
    transaction_type, reference_number, actor_id, idempotency_key, request_fingerprint,
    notes, product_id, source_crate_id, destination_crate_id, quantity,
    damage_report_id, damage_posting_kind
  ) values (
    'CRATE_TRANSFER',
    reference_number,
    actor,
    'retire-qrn-01-AVT-SUPR-DUST-250G-F-01',
    'RETIRE_LEGACY|QRN-01|AVT-SUPR-DUST-250G|F-01|1',
    'Move quarantined case from QRN-01 into Zone F crate F-01',
    q_product,
    qrn_crate,
    dest_f01,
    1,
    q_report,
    'quarantine_transfer'
  )
  returning id into created_id;

  insert into public.stock_ledger (
    transaction_id, product_id, crate_id, quantity, actor_id, posted_at, lot_id
  )
  select
    created_id,
    q_product,
    entries.crate_id,
    entries.quantity,
    stock_transactions.actor_id,
    stock_transactions.posted_at,
    q_lot
  from public.stock_transactions
  cross join (
    values (qrn_crate, -1), (dest_f01, 1)
  ) as entries(crate_id, quantity)
  where stock_transactions.id = created_id;

  lot_deltas := jsonb_build_array(
    jsonb_build_object(
      'product_id', q_product,
      'lot_id', q_lot,
      'crate_id', qrn_crate,
      'quantity', -1
    ),
    jsonb_build_object(
      'product_id', q_product,
      'lot_id', q_lot,
      'crate_id', dest_f01,
      'quantity', 1
    )
  );

  perform app_private.apply_lot_aware_stock_deltas(created_id, lot_deltas);

  update public.damage_stock_holds
  set crate_id = dest_f01
  where id = q_hold
    and crate_id = qrn_crate
    and status = 'active';

  if not found then
    raise exception 'quarantine hold did not move to F-01';
  end if;

  perform app_private.write_audit(
    actor,
    'post_crate_transfer',
    'stock_transactions',
    created_id,
    jsonb_build_object(
      'reference_number', reference_number,
      'reason', 'retire_legacy_qrn_zone',
      'product_id', q_product,
      'source_crate_id', qrn_crate,
      'destination_crate_id', dest_f01,
      'quantity', 1,
      'dual_write', true
    )
  );

  if exists (
    select 1
    from public.stock_balances
    where crate_id in (uat_crate, qrn_crate)
      and quantity > 0
  ) or exists (
    select 1
    from public.stock_lot_balances
    where crate_id in (uat_crate, qrn_crate)
      and quantity > 0
  ) then
    raise exception 'legacy crates still hold stock';
  end if;

  update public.crates
  set is_active = false
  where id in (uat_crate, qrn_crate);

  update public.zones
  set is_active = false
  where id in (uat_zone, qrn_zone);

  perform app_private.write_audit(
    actor,
    'set_zone_active',
    'zones',
    uat_zone,
    jsonb_build_object('is_active', false, 'reason', 'retire_legacy_uat_zone')
  );
  perform app_private.write_audit(
    actor,
    'set_zone_active',
    'zones',
    qrn_zone,
    jsonb_build_object('is_active', false, 'reason', 'retire_legacy_qrn_zone')
  );

  if (select coalesce(sum(quantity), 0) from public.stock_balances) is distinct from baseline_qty then
    raise exception 'stock total changed while retiring legacy zones';
  end if;

  if not exists (
    select 1 from public.stock_balances
    where crate_id = dest_a01
      and product_id = 'ba96d333-ebdc-4445-87bb-65915d8f5ebb'
      and quantity = 27
  ) or not exists (
    select 1 from public.stock_balances
    where crate_id = dest_d01
      and product_id = '861ddd66-fc65-4309-9ec8-5d4c1cc4beb6'
      and quantity = 19
  ) or not exists (
    select 1 from public.stock_balances
    where crate_id = dest_d02
      and product_id = '8ef56e6f-1ea7-428a-8285-15895742959c'
      and quantity = 18
  ) or not exists (
    select 1 from public.stock_balances
    where crate_id = dest_f01
      and product_id = q_product
      and quantity = 1
  ) then
    raise exception 'retired stock is not sitting in the planned crates';
  end if;
end;
$retire$;

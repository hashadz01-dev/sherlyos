-- Order capture/submit no longer require or invent a fulfilling godown.
-- Verify uses company-wide on-hand when branch_id is null.
-- Delivery-note issue resolves a stock-capable godown and stamps it then.

-- 1) Allow orders without a nominated godown.
alter table public.orders
  alter column branch_id drop not null;

comment on column public.orders.branch_id is
  'Optional fulfilling godown. Null during capture/submit; set when fulfilment starts (delivery note) if still unset.';

-- 2) Capture/submit may omit godown.
create or replace function app_private.assert_order_branch(target_branch uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Null means "not nominated yet" — allowed for draft/edit/submit.
  if target_branch is null then
    return;
  end if;

  if not exists (
    select 1
    from public.branches
    where branches.id = target_branch
      and branches.is_active
  ) then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;

  if app_private.has_permission('orders.capture') then
    return;
  end if;

  if not app_private.can_work_at_branch(target_branch) then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;
end;
$$;

comment on function app_private.assert_order_branch(uuid) is
  'Null godown allowed for capture/submit. Non-null must be active; capture may nominate any active godown.';

-- 3) Company-wide on-hand (all active godowns, non-quarantine).
create or replace function app_private.order_line_on_hand_cases_company(target_product uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(stock_balances.quantity), 0)::integer
  from public.stock_balances
  join public.crates on crates.id = stock_balances.crate_id
  join public.zones on zones.id = crates.zone_id
  join public.branches on branches.id = zones.branch_id
  where stock_balances.product_id = target_product
    and branches.is_active
    and crates.location_role is distinct from 'quarantine'
    and zones.location_role is distinct from 'quarantine'
    and not app_private.crate_is_quarantine(crates.id);
$$;

comment on function app_private.order_line_on_hand_cases_company(uuid) is
  'Saleable on-hand cases for a product across all active godowns.';

-- 4) Company ATP for verify when no godown is nominated.
-- Eligible when aggregate on-hand covers the line (multi-godown stock allowed).
create or replace function app_private.order_line_availability_company(target_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cutover text[];
  operational boolean;
  lines jsonb := '[]'::jsonb;
  line public.order_lines%rowtype;
  on_hand integer;
  eligible_cases integer;
  shortfall integer;
  eligible boolean;
begin
  cutover := app_private.picking_cutover_blockers();
  operational := coalesce(pg_catalog.array_length(cutover, 1), 0) = 0;

  for line in
    select *
    from public.order_lines
    where order_lines.order_id = target_order
    order by order_lines.created_at, order_lines.id
  loop
    on_hand := app_private.order_line_on_hand_cases_company(line.product_id);

    if not operational then
      eligible_cases := 0;
      shortfall := line.requested_cases;
      eligible := false;
    else
      eligible_cases := least(on_hand, line.requested_cases);
      shortfall := greatest(line.requested_cases - eligible_cases, 0);
      eligible := shortfall = 0;
    end if;

    lines := lines || jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', line.product_id,
      'requested_cases', line.requested_cases,
      'on_hand_cases', on_hand,
      'eligible_cases', eligible_cases,
      'shortfall_cases', shortfall,
      'eligible', eligible,
      'blockers', case when operational then '[]'::jsonb else to_jsonb(cutover) end,
      'scope', 'company'
    ));
  end loop;

  return pg_catalog.jsonb_build_object(
    'reserves_stock', false,
    'picking_operational', operational,
    'cutover_blockers', to_jsonb(cutover),
    'scope', 'company',
    'lines', lines
  );
end;
$$;

-- 5) Pick a single active godown that can FEFO-cover every line (for DN / picking).
create or replace function app_private.resolve_fulfilment_branch_for_order(target_order uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  branch_rec record;
  line public.order_lines%rowtype;
  plan jsonb;
  ok boolean;
begin
  for branch_rec in
    select branches.id
    from public.branches
    where branches.is_active
    order by branches.code, branches.id
  loop
    ok := true;
    for line in
      select *
      from public.order_lines
      where order_lines.order_id = target_order
      order by order_lines.created_at, order_lines.id
    loop
      plan := app_private.picking_line_plan(
        line.product_id,
        branch_rec.id,
        line.requested_cases
      );
      if coalesce(plan ->> 'eligible', 'false') is distinct from 'true' then
        ok := false;
        exit;
      end if;
    end loop;

    if ok then
      return branch_rec.id;
    end if;
  end loop;

  return null;
end;
$$;

comment on function app_private.resolve_fulfilment_branch_for_order(uuid) is
  'First active godown that can fully pick every order line. Null if none can.';

-- 6) Availability helper: company when unset, else single godown.
create or replace function app_private.order_availability_for_order(target_order uuid, target_branch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if target_branch is null then
    return app_private.order_line_availability_company(target_order);
  end if;
  return app_private.order_line_availability(target_order, target_branch);
end;
$$;

-- 7) verify_order — company ATP when no godown nominated.
create or replace function public.verify_order(
  target_order uuid,
  expected_version integer,
  idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  selected public.orders%rowtype;
  existing_event public.order_events%rowtype;
  availability jsonb;
  shortages jsonb;
begin
  perform app_private.assert_permission('orders.verify');
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select *
  into selected
  from public.orders
  where orders.id = target_order
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into existing_event
  from public.order_events
  where order_events.idempotency_key = cleaned_key;

  if found then
    if existing_event.order_id is distinct from selected.id
      or existing_event.event_type is distinct from 'verified'
      or existing_event.version is distinct from expected_version + 1
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;
    return public.get_order(selected.id);
  end if;

  if selected.status is distinct from 'submitted' then
    raise exception 'order cannot change from % to verified', selected.status
      using errcode = '23514';
  end if;

  if selected.version is distinct from expected_version then
    raise exception 'order was changed by someone else' using errcode = 'PT409';
  end if;

  if not exists (
    select 1
    from public.shops
    where shops.id = selected.shop_id
      and shops.is_active
  ) then
    raise exception 'shop is not active' using errcode = '23514';
  end if;

  perform app_private.assert_existing_order_lines(selected.id);

  if selected.branch_id is not null then
    perform app_private.assert_active_branch(selected.branch_id);
  end if;

  availability := app_private.order_availability_for_order(selected.id, selected.branch_id);

  select coalesce(
    (
      select pg_catalog.jsonb_agg(entry order by entry ->> 'product_id')
      from pg_catalog.jsonb_array_elements(availability -> 'lines') as entry
      where (entry ->> 'shortfall_cases')::integer > 0
        or coalesce(entry ->> 'eligible', 'false') is distinct from 'true'
    ),
    '[]'::jsonb
  )
  into shortages;

  if pg_catalog.jsonb_array_length(shortages) > 0 then
    raise exception 'insufficient stock'
      using errcode = 'P0001',
            detail = shortages::text;
  end if;

  update public.orders
  set
    status = 'verified',
    verified_at = pg_catalog.clock_timestamp(),
    verified_by = auth.uid(),
    version = selected.version + 1
  where orders.id = selected.id;

  insert into public.order_events (
    order_id,
    event_type,
    from_status,
    to_status,
    actor_id,
    version,
    idempotency_key,
    line_snapshot,
    availability_snapshot
  )
  values (
    selected.id,
    'verified',
    'submitted',
    'verified',
    auth.uid(),
    selected.version + 1,
    cleaned_key,
    app_private.current_order_line_snapshot(selected.id),
    availability
  );

  return public.get_order(selected.id);
end;
$$;

-- 8) check_order_availability — company when unset.
create or replace function public.check_order_availability(target_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.orders%rowtype;
begin
  perform app_private.assert_permission('orders.verify');

  select *
  into selected
  from public.orders
  where orders.id = target_order;

  if selected.id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.shops
    where shops.id = selected.shop_id
      and shops.is_active
  ) then
    raise exception 'shop is not active' using errcode = '23514';
  end if;

  perform app_private.assert_existing_order_lines(selected.id);

  return app_private.order_availability_for_order(selected.id, selected.branch_id);
end;
$$;

-- 9) create_delivery_note — resolve + stamp godown only when still unset.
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
      raise exception 'no godown can fulfil this order from available stock'
        using errcode = 'P0001';
    end if;
    update public.orders
    set branch_id = fulfilment_branch
    where orders.id = selected_order.id;
    selected_order.branch_id := fulfilment_branch;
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

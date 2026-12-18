-- Company ATP (orders with no nominated godown) must use the same FEFO/FIFO
-- packing rules as delivery-note godown resolution. Counting raw on-hand let
-- expired lots verify, then DN create failed with "no godown can fulfil".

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
  plan jsonb;
  best_plan jsonb;
  on_hand integer;
  eligible_cases integer;
  shortfall integer;
  blockers jsonb;
  eligible boolean;
  chosen_branch uuid;
  branch_rec record;
begin
  cutover := app_private.picking_cutover_blockers();
  operational := coalesce(pg_catalog.array_length(cutover, 1), 0) = 0;
  -- Same godown DN create will stamp, when one can pack every line.
  chosen_branch := app_private.resolve_fulfilment_branch_for_order(target_order);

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
      blockers := to_jsonb(cutover);
    else
      best_plan := null;
      if chosen_branch is not null then
        best_plan := app_private.picking_line_plan(
          line.product_id,
          chosen_branch,
          line.requested_cases
        );
      else
        -- No single godown can pack the order; keep the best FEFO slice for the UI.
        for branch_rec in
          select branches.id
          from public.branches
          where branches.is_active
          order by branches.code, branches.id
        loop
          plan := app_private.picking_line_plan(
            line.product_id,
            branch_rec.id,
            line.requested_cases
          );
          if best_plan is null
            or coalesce((plan ->> 'allocated_cases')::integer, 0)
              > coalesce((best_plan ->> 'allocated_cases')::integer, 0)
          then
            best_plan := plan;
          end if;
        end loop;
      end if;

      eligible_cases := coalesce((best_plan ->> 'allocated_cases')::integer, 0);
      shortfall := greatest(line.requested_cases - eligible_cases, 0);
      -- Whole-order packing still fails when no godown can cover every line.
      eligible := chosen_branch is not null
        and coalesce(best_plan ->> 'eligible', 'false') is not distinct from 'true';
      blockers := coalesce(best_plan -> 'blockers', '[]'::jsonb);
      if chosen_branch is null and jsonb_array_length(blockers) = 0 then
        blockers := jsonb_build_array(
          'No godown has packing-eligible stock for this order. Expired, unknown-expiry, and unclassified lots are excluded.'
        );
      end if;
    end if;

    lines := lines || jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', line.product_id,
      'requested_cases', line.requested_cases,
      'on_hand_cases', on_hand,
      'eligible_cases', eligible_cases,
      'shortfall_cases', shortfall,
      'eligible', eligible,
      'blockers', blockers,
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

comment on function app_private.order_line_availability_company(uuid) is
  'Company ATP for orders with no godown: FEFO/FIFO packing eligibility, matching delivery-note godown resolution.';

-- Keep the live create_delivery_note body; only the empty-godown error changes
-- so the office manager sees why packing cannot start.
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
      raise exception 'no godown has packing-eligible stock for this order. Expired, unknown-expiry, and unclassified lots cannot be picked'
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

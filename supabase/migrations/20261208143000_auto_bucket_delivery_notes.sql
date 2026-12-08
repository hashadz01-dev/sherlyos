-- Auto-bucket delivery notes into route-day run sheets.
--
-- When Accounts sends a delivery note, the shop's route decides the next delivery day and the
-- delivery person of that route list fills in. The note goes onto that day's draft run sheet
-- (one sheet per delivery person) without the Office Manager clicking Schedule or Build.
--
-- Notes that cannot be decided alone (no route, several routes with different people, or no
-- delivery person mapped for the route list) stay waiting for the Office Manager.

-- Puts a scheduled note onto the draft run sheet for its day, person and godown. Safe to call
-- again: a note already on a draft sheet is left alone; a note on a sent sheet is not moved.
create or replace function app_private.ensure_note_on_draft_run(target_note uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
  run_row public.delivery_runs%rowtype;
  existing_run uuid;
  existing_status text;
  next_stop integer;
begin
  select * into selected from public.delivery_notes where delivery_notes.id = target_note;
  if not found then
    return null;
  end if;

  -- Only sent, scheduled notes belong on a run sheet.
  if selected.status is distinct from 'sent'
    or selected.delivery_date is null
    or selected.delivery_person_id is null
    or selected.branch_id is null
  then
    return null;
  end if;

  select delivery_run_notes.run_id, delivery_runs.status
  into existing_run, existing_status
  from public.delivery_run_notes
  join public.delivery_runs on delivery_runs.id = delivery_run_notes.run_id
  where delivery_run_notes.delivery_note_id = selected.id;

  if found then
    -- Already on the correct draft sheet, or already with the Godown Manager.
    if existing_status is distinct from 'draft' then
      return existing_run;
    end if;
    if exists (
      select 1 from public.delivery_runs
      where delivery_runs.id = existing_run
        and delivery_runs.delivery_date = selected.delivery_date
        and delivery_runs.delivery_person_id = selected.delivery_person_id
        and delivery_runs.branch_id = selected.branch_id
    ) then
      return existing_run;
    end if;
    -- Draft sheet for another day or person: take the note off so it can join the right sheet.
    delete from public.delivery_run_notes where delivery_run_notes.delivery_note_id = selected.id;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(
      'delivery_runs:'
      || selected.delivery_date::text
      || ':'
      || selected.delivery_person_id::text
      || ':'
      || selected.branch_id::text
    )
  );

  select * into run_row
  from public.delivery_runs
  where delivery_runs.delivery_date = selected.delivery_date
    and delivery_runs.delivery_person_id = selected.delivery_person_id
    and delivery_runs.branch_id = selected.branch_id
    and delivery_runs.status = 'draft'
  for update;

  if not found then
    insert into public.delivery_runs (run_number, branch_id, delivery_date, delivery_person_id, created_by)
    values (
      'DR-'
        || pg_catalog.to_char(selected.delivery_date, 'YYYYMMDD')
        || '-'
        || pg_catalog.lpad(pg_catalog.nextval('public.delivery_run_seq')::text, 6, '0'),
      selected.branch_id,
      selected.delivery_date,
      selected.delivery_person_id,
      coalesce(auth.uid(), selected.scheduled_by, selected.sent_by)
    )
    returning * into run_row;

    perform app_private.delivery_run_event(
      run_row.id, 'created', null, 'draft', 1, '{}'::jsonb, null
    );
  end if;

  select coalesce(max(delivery_run_notes.stop_sequence), 0) + 1
  into next_stop
  from public.delivery_run_notes
  where delivery_run_notes.run_id = run_row.id;

  -- Keep visit order: insert at the end, then renumber by visit_sequence so stops stay sorted.
  insert into public.delivery_run_notes (run_id, delivery_note_id, order_id, stop_sequence)
  values (run_row.id, selected.id, selected.order_id, next_stop);

  with ordered as (
    select
      delivery_run_notes.id as run_note_id,
      pg_catalog.row_number() over (
        order by
          coalesce(shop_sales_route_memberships.visit_sequence, 100000),
          shops.name,
          delivery_notes.id
      ) as seq
    from public.delivery_run_notes
    join public.delivery_notes on delivery_notes.id = delivery_run_notes.delivery_note_id
    join public.shops on shops.id = delivery_notes.shop_id
    left join public.shop_sales_route_memberships
      on shop_sales_route_memberships.shop_id = delivery_notes.shop_id
      and shop_sales_route_memberships.route_id = delivery_notes.delivery_route_id
    where delivery_run_notes.run_id = run_row.id
  )
  update public.delivery_run_notes
  set stop_sequence = ordered.seq
  from ordered
  where delivery_run_notes.id = ordered.run_note_id;

  update public.delivery_runs
  set version = run_row.version + 1
  where delivery_runs.id = run_row.id;

  perform app_private.delivery_run_event(
    run_row.id, 'notes_added', 'draft', 'draft', run_row.version + 1,
    pg_catalog.jsonb_build_object('added', 1, 'delivery_note_id', selected.id, 'auto', true),
    null
  );

  return run_row.id;
end;
$$;

revoke all on function app_private.ensure_note_on_draft_run(uuid) from public, anon;
grant execute on function app_private.ensure_note_on_draft_run(uuid) to authenticated;

-- Chooses the shop's next route day and delivery person, then puts the note on that draft sheet.
-- Returns true when the note was bucketed; false when the Office Manager must decide.
create or replace function app_private.auto_bucket_delivery_note(target_note uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
  earliest date := app_private.india_today() + 1;
  chosen_date date;
  chosen_route uuid;
  chosen_person uuid;
  person_count integer;
  snapshot jsonb;
begin
  select * into selected from public.delivery_notes where delivery_notes.id = target_note for update;
  if not found then
    return false;
  end if;

  -- Already scheduled (manual or earlier auto): just make sure it is on a draft sheet.
  if selected.delivery_date is not null then
    perform app_private.ensure_note_on_draft_run(selected.id);
    return true;
  end if;

  if selected.status is distinct from 'sent' then
    return false;
  end if;

  -- Among the shop's routes, take the earliest next delivery day. If that day has more than one
  -- delivery person across routes, the Office Manager must choose.
  with candidates as (
    select
      sales_routes.id as route_id,
      sales_routes.sort_order,
      app_private.next_weekday_on_or_after(sales_routes.weekday, earliest) as next_date,
      route_list_delivery_persons.delivery_person_id
    from public.shop_sales_route_memberships
    join public.sales_routes
      on sales_routes.id = shop_sales_route_memberships.route_id
      and sales_routes.is_active
    left join public.route_list_delivery_persons
      on route_list_delivery_persons.route_list = sales_routes.route_list
    where shop_sales_route_memberships.shop_id = selected.shop_id
  ),
  earliest_day as (
    select min(candidates.next_date) as next_date
    from candidates
    where candidates.next_date is not null
  ),
  on_day as (
    select candidates.*
    from candidates
    join earliest_day on earliest_day.next_date = candidates.next_date
  )
  select
    earliest_day.next_date,
    (
      select count(distinct on_day.delivery_person_id)
      from on_day
      where on_day.delivery_person_id is not null
    ),
    (
      select on_day.route_id
      from on_day
      where on_day.delivery_person_id is not null
      order by on_day.sort_order, on_day.route_id
      limit 1
    ),
    (
      select on_day.delivery_person_id
      from on_day
      where on_day.delivery_person_id is not null
      order by on_day.sort_order, on_day.route_id
      limit 1
    )
  into chosen_date, person_count, chosen_route, chosen_person
  from earliest_day;

  -- Wait for the Office Manager when there is no route day, no mapped person, or more than one
  -- person for that day.
  if chosen_date is null
    or chosen_person is null
    or person_count is distinct from 1
  then
    return false;
  end if;

  if not app_private.is_eligible_delivery_person(chosen_person) then
    return false;
  end if;

  snapshot := app_private.current_delivery_note_line_snapshot(selected.id);

  update public.delivery_notes
  set
    delivery_date = chosen_date,
    delivery_route_id = chosen_route,
    delivery_person_id = chosen_person,
    scheduled_at = pg_catalog.clock_timestamp(),
    scheduled_by = coalesce(auth.uid(), selected.sent_by),
    version = selected.version + 1
  where delivery_notes.id = selected.id;

  insert into public.delivery_note_events (
    delivery_note_id, event_type, from_status, to_status, actor_id, note, version,
    idempotency_key, line_snapshot
  )
  values (
    selected.id,
    'scheduled',
    'sent',
    'sent',
    coalesce(auth.uid(), selected.sent_by),
    'Auto-bucketed for ' || pg_catalog.to_char(chosen_date, 'YYYY-MM-DD'),
    selected.version + 1,
    -- Derived key so a retry of send does not collide with a later manual schedule.
    'auto-' || pg_catalog.substr(pg_catalog.md5(selected.id::text || ':' || chosen_date::text), 1, 32),
    snapshot
  );

  perform app_private.write_audit(
    coalesce(auth.uid(), selected.sent_by),
    'auto_bucket_delivery_note',
    'delivery_notes',
    selected.id,
    pg_catalog.jsonb_build_object(
      'delivery_date', chosen_date,
      'delivery_person_id', chosen_person,
      'delivery_route_id', chosen_route
    )
  );

  perform app_private.ensure_note_on_draft_run(selected.id);
  return true;
end;
$$;

revoke all on function app_private.auto_bucket_delivery_note(uuid) from public, anon;
grant execute on function app_private.auto_bucket_delivery_note(uuid) to authenticated;

-- After Accounts sends the note, try to put it straight into its route-day bucket.
create or replace function public.send_delivery_note(
  target_note uuid,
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
  selected_order public.orders%rowtype;
  selected public.delivery_notes%rowtype;
  existing_event public.delivery_note_events%rowtype;
  snapshot jsonb;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select *
  into existing_event
  from public.delivery_note_events
  where delivery_note_events.idempotency_key = cleaned_key;

  if found then
    if existing_event.delivery_note_id is distinct from target_note
      or existing_event.event_type is distinct from 'sent'
      or existing_event.version is distinct from expected_version + 1
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;

    if not (select app_private.can_view_delivery_note(existing_event.delivery_note_id)) then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    return public.get_delivery_note(existing_event.delivery_note_id);
  end if;

  select delivery_notes.*
  into selected
  from public.delivery_notes
  where delivery_notes.id = target_note;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected_order
  from public.orders
  where orders.id = selected.order_id
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select *
  into selected
  from public.delivery_notes
  where delivery_notes.id = target_note
  for update;

  perform app_private.assert_delivery_note_issuer(selected.branch_id);

  if selected.version is distinct from expected_version then
    raise exception 'delivery note was changed by someone else' using errcode = 'PT409';
  end if;

  if selected.status is distinct from 'generated' then
    raise exception 'delivery note cannot change from % to sent', selected.status
      using errcode = '23514';
  end if;

  if selected_order.status is distinct from 'verified' then
    raise exception 'delivery note requires a verified order' using errcode = '23514';
  end if;

  snapshot := app_private.current_delivery_note_line_snapshot(selected.id);

  update public.delivery_notes
  set
    status = 'sent',
    sent_at = pg_catalog.clock_timestamp(),
    sent_by = (select auth.uid()),
    version = selected.version + 1
  where delivery_notes.id = selected.id;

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
    selected.id,
    'sent',
    'generated',
    'sent',
    (select auth.uid()),
    selected.version + 1,
    cleaned_key,
    snapshot
  );

  -- Route day + delivery person + draft run sheet, when the shop's route is unambiguous.
  perform app_private.auto_bucket_delivery_note(selected.id);

  return public.get_delivery_note(selected.id);
end;
$$;

-- Manual schedule also drops the note into its draft run sheet so Build is only needed to rebuild.
create or replace function public.schedule_delivery_note(
  target_note uuid,
  expected_version integer,
  delivery_on date,
  delivery_person uuid,
  delivery_route uuid,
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
  selected public.delivery_notes%rowtype;
  existing_event public.delivery_note_events%rowtype;
  on_run record;
  snapshot jsonb;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select *
  into existing_event
  from public.delivery_note_events
  where delivery_note_events.idempotency_key = cleaned_key;

  if found then
    if existing_event.delivery_note_id is distinct from target_note
      or existing_event.event_type is distinct from 'scheduled'
      or existing_event.version is distinct from expected_version + 1
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;

    if not (select app_private.can_view_delivery_note(existing_event.delivery_note_id)) then
      raise exception 'not authorized' using errcode = '42501';
    end if;

    return public.get_delivery_note(existing_event.delivery_note_id);
  end if;

  select delivery_notes.* into selected from public.delivery_notes where delivery_notes.id = target_note;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected_order from public.orders where orders.id = selected.order_id for update;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected from public.delivery_notes where delivery_notes.id = target_note for update;

  perform app_private.assert_permission('delivery_notes.schedule');
  if selected.branch_id is null or not app_private.can_work_at_branch(selected.branch_id) then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;
  perform app_private.assert_operational_active_branch(selected.branch_id);

  if selected.version is distinct from expected_version then
    raise exception 'delivery note was changed by someone else' using errcode = 'PT409';
  end if;

  if selected.status is distinct from 'sent' then
    raise exception 'only a delivery note sent to the Office Manager can be scheduled'
      using errcode = '23514';
  end if;

  if selected_order.status is distinct from 'verified' then
    raise exception 'delivery note requires a verified order' using errcode = '23514';
  end if;

  if delivery_on is null or delivery_on <= app_private.india_today() then
    raise exception 'delivery date must be tomorrow or later' using errcode = '23514';
  end if;

  if pg_catalog.date_part('isodow', delivery_on) = 7 then
    raise exception 'delivery date cannot be a Sunday' using errcode = '23514';
  end if;

  if not app_private.is_eligible_delivery_person(delivery_person) then
    raise exception 'delivery person must be an active delivery person' using errcode = '23514';
  end if;

  if delivery_route is not null and not exists (
    select 1 from public.sales_routes
    where sales_routes.id = delivery_route and sales_routes.is_active
  ) then
    raise exception 'route does not exist' using errcode = '23514';
  end if;

  select delivery_run_notes.id as run_note_id, delivery_runs.status as run_status
  into on_run
  from public.delivery_run_notes
  join public.delivery_runs on delivery_runs.id = delivery_run_notes.run_id
  where delivery_run_notes.delivery_note_id = selected.id;

  if found then
    if on_run.run_status is distinct from 'draft' then
      raise exception 'delivery note is already on a run sheet sent to the Godown Manager'
        using errcode = '23514';
    end if;
    delete from public.delivery_run_notes where delivery_run_notes.id = on_run.run_note_id;
  end if;

  snapshot := app_private.current_delivery_note_line_snapshot(selected.id);

  update public.delivery_notes
  set
    delivery_date = delivery_on,
    delivery_route_id = delivery_route,
    delivery_person_id = delivery_person,
    scheduled_at = pg_catalog.clock_timestamp(),
    scheduled_by = auth.uid(),
    version = selected.version + 1
  where delivery_notes.id = selected.id;

  insert into public.delivery_note_events (
    delivery_note_id, event_type, from_status, to_status, actor_id, note, version,
    idempotency_key, line_snapshot
  )
  values (
    selected.id,
    'scheduled',
    'sent',
    'sent',
    auth.uid(),
    'Scheduled for ' || pg_catalog.to_char(delivery_on, 'YYYY-MM-DD'),
    selected.version + 1,
    cleaned_key,
    snapshot
  );

  perform app_private.write_audit(
    auth.uid(),
    'schedule_delivery_note',
    'delivery_notes',
    selected.id,
    pg_catalog.jsonb_build_object(
      'delivery_date', delivery_on,
      'delivery_person_id', delivery_person,
      'delivery_route_id', delivery_route
    )
  );

  -- Manual schedule lands in the same draft bucket Accounts auto-fill uses.
  perform app_private.ensure_note_on_draft_run(selected.id);

  return public.get_delivery_note(selected.id);
end;
$$;

-- When a route list gets a delivery person, fill any waiting notes on that list that can now
-- be decided without the Office Manager. Return shape stays the route-person list for the UI.
create or replace function public.set_route_list_delivery_person(
  target_route_list text,
  delivery_person uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_list text := pg_catalog.btrim(coalesce(target_route_list, ''));
  waiting record;
begin
  perform app_private.assert_permission('delivery_runs.manage');

  if not exists (
    select 1 from public.sales_routes
    where sales_routes.route_list = cleaned_list and sales_routes.is_active
  ) then
    raise exception 'route list does not exist' using errcode = '23514';
  end if;

  if delivery_person is null then
    delete from public.route_list_delivery_persons
    where route_list_delivery_persons.route_list = cleaned_list;
  else
    if not app_private.is_eligible_delivery_person(delivery_person) then
      raise exception 'delivery person must be an active delivery person' using errcode = '23514';
    end if;

    insert into public.route_list_delivery_persons (route_list, delivery_person_id, updated_by)
    values (cleaned_list, delivery_person, auth.uid())
    on conflict (route_list) do update
      set
        delivery_person_id = excluded.delivery_person_id,
        updated_by = excluded.updated_by,
        updated_at = pg_catalog.now();
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'set_route_list_delivery_person',
    'route_list_delivery_persons',
    null,
    pg_catalog.jsonb_build_object('route_list', cleaned_list, 'delivery_person_id', delivery_person)
  );

  if delivery_person is not null then
    for waiting in
      select distinct delivery_notes.id as note_id
      from public.delivery_notes
      join public.shop_sales_route_memberships
        on shop_sales_route_memberships.shop_id = delivery_notes.shop_id
      join public.sales_routes
        on sales_routes.id = shop_sales_route_memberships.route_id
        and sales_routes.is_active
        and sales_routes.route_list = cleaned_list
      where delivery_notes.status = 'sent'
        and delivery_notes.delivery_date is null
    loop
      perform app_private.auto_bucket_delivery_note(waiting.note_id);
    end loop;
  end if;

  return public.list_route_delivery_persons();
end;
$$;

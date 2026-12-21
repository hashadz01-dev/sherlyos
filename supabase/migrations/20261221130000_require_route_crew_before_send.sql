-- Store Keeper send waits until the route day has a vehicle, driver, and helper.
-- A partial plan can still be saved; the handoff itself is refused.

create or replace function public.send_delivery_run(
  target_run uuid,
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
  header public.delivery_runs%rowtype;
  replay public.delivery_run_events%rowtype;
  removed_json jsonb;
  removed_count integer;
  remaining integer;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select * into replay
  from public.delivery_run_events
  where delivery_run_events.idempotency_key = cleaned_key;
  if found then
    if replay.run_id is distinct from target_run or replay.event_type is distinct from 'sent' then
      raise exception 'idempotency key does not match the original request' using errcode = '23514';
    end if;
    if not app_private.can_view_delivery_run(replay.run_id) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    return public.get_delivery_run(replay.run_id);
  end if;

  perform app_private.assert_permission('delivery_runs.manage');

  select * into header from public.delivery_runs where delivery_runs.id = target_run for update;
  if not found or not app_private.can_work_at_branch(header.branch_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.assert_operational_active_branch(header.branch_id);

  if header.version is distinct from expected_version then
    raise exception 'run sheet was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status is distinct from 'draft' then
    raise exception 'run sheet cannot change from % to sent', header.status using errcode = '23514';
  end if;

  if header.delivery_date < app_private.india_today() then
    raise exception 'delivery date has already passed' using errcode = '23514';
  end if;

  with removed as (
    delete from public.delivery_run_notes
    using public.delivery_notes, public.orders
    where delivery_run_notes.run_id = header.id
      and delivery_notes.id = delivery_run_notes.delivery_note_id
      and orders.id = delivery_run_notes.order_id
      and (
        delivery_notes.status is distinct from 'sent'
        or orders.status is distinct from 'verified'
        or delivery_notes.delivery_date is distinct from header.delivery_date
        or delivery_notes.delivery_person_id is distinct from header.delivery_person_id
      )
    returning delivery_notes.id as note_id, delivery_notes.delivery_note_number as note_number
  )
  select
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('delivery_note_id', removed.note_id, 'delivery_note_number', removed.note_number)
      ),
      '[]'::jsonb
    ),
    count(*)
  into removed_json, removed_count
  from removed;

  select count(*) into remaining
  from public.delivery_run_notes
  where delivery_run_notes.run_id = header.id;

  if remaining < 1 then
    raise exception 'run sheet has no delivery notes to send' using errcode = '23514';
  end if;

  -- Each note on the sheet must belong to a route day with vehicle, driver, and helper.
  if exists (
    select 1
    from public.delivery_run_notes
    join public.delivery_notes
      on delivery_notes.id = delivery_run_notes.delivery_note_id
    left join public.route_day_crew
      on route_day_crew.delivery_date = delivery_notes.delivery_date
     and route_day_crew.route_id = delivery_notes.delivery_route_id
    where delivery_run_notes.run_id = header.id
      and (
        delivery_notes.delivery_route_id is null
        or route_day_crew.vehicle_id is null
        or route_day_crew.driver_id is null
        or route_day_crew.driver_id is distinct from header.delivery_person_id
        or not exists (
          select 1
          from public.route_day_crew_helpers
          where route_day_crew_helpers.delivery_date = delivery_notes.delivery_date
            and route_day_crew_helpers.route_id = delivery_notes.delivery_route_id
        )
      )
  ) then
    raise exception 'Select a vehicle, driver, and helper before sending to the Store Keeper.'
      using errcode = '23514';
  end if;

  update public.delivery_runs
  set
    status = 'sent',
    sent_at = pg_catalog.clock_timestamp(),
    sent_by = auth.uid(),
    version = header.version + 1
  where delivery_runs.id = header.id;

  perform app_private.delivery_run_event(
    header.id, 'sent', 'draft', 'sent', header.version + 1,
    pg_catalog.jsonb_build_object('note_count', remaining, 'removed', removed_json),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(),
    'send_delivery_run',
    'delivery_runs',
    header.id,
    pg_catalog.jsonb_build_object('note_count', remaining, 'removed_count', removed_count)
  );

  return public.get_delivery_run(header.id);
end;
$$;

revoke all on function public.send_delivery_run(uuid, integer, text) from public, anon;
grant execute on function public.send_delivery_run(uuid, integer, text) to authenticated;

comment on function public.send_delivery_run(uuid, integer, text) is
  'Sends a draft run sheet to the Store Keeper after the route day has a vehicle, driver, and helper.';

-- Optional spoken cancellation reason on orders.
-- Stored in the same private order-voice-notes bucket under {order_id}/cancellation/{file}.

alter table public.orders
  add column if not exists cancellation_voice_note_path text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'orders_cancellation_voice_note_path_length'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_cancellation_voice_note_path_length check (
        cancellation_voice_note_path is null
        or (
          char_length(btrim(cancellation_voice_note_path)) between 10 and 500
          and cancellation_voice_note_path = btrim(cancellation_voice_note_path)
        )
      );
  end if;
end
$$;

comment on column public.orders.cancellation_voice_note_path is
  'Object path in order-voice-notes under {order_id}/cancellation/. Set only when cancelling.';

-- True when the object lives under {order_id}/cancellation/…
create or replace function app_private.is_order_cancellation_voice_path(object_name text)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  parts text[];
begin
  parts := storage.foldername(object_name);
  return coalesce(parts[2], '') = 'cancellation';
exception
  when others then
    return false;
end;
$$;

revoke all on function app_private.is_order_cancellation_voice_path(text)
  from public, anon, service_role;
grant execute on function app_private.is_order_cancellation_voice_path(text)
  to authenticated;

-- Storage insert: capture notes stay draft/held creator-only;
-- cancellation notes allow creator (draft/held/submitted) or Accounts (submitted/verified).
drop policy if exists order_voice_notes_insert on storage.objects;
create policy order_voice_notes_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'order-voice-notes'
    and (
      (
        not app_private.is_order_cancellation_voice_path(name)
        and (select app_private.has_permission('orders.capture'))
        and exists (
          select 1
          from public.orders
          where orders.id = app_private.order_id_from_voice_path(name)
            and orders.created_by = (select auth.uid())
            and orders.status in ('draft', 'held')
        )
      )
      or (
        app_private.is_order_cancellation_voice_path(name)
        and exists (
          select 1
          from public.orders
          where orders.id = app_private.order_id_from_voice_path(name)
            and (
              (
                orders.created_by = (select auth.uid())
                and (select app_private.has_permission('orders.capture'))
                and orders.status in ('draft', 'held', 'submitted')
              )
              or (
                (select app_private.has_permission('orders.verify'))
                and orders.status in ('submitted', 'verified')
              )
            )
        )
      )
    )
  );

drop function if exists public.cancel_order(uuid, integer, text, text);

create function public.cancel_order(
  target_order uuid,
  expected_version integer,
  cancellation_reason text,
  idempotency_key text,
  cancellation_voice_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  cleaned_reason text;
  cleaned_voice text := nullif(btrim(coalesce(cancellation_voice_path, '')), '');
  selected public.orders%rowtype;
  existing_event public.order_events%rowtype;
  open_note public.delivery_notes%rowtype;
  picking public.stock_picking_requests%rowtype;
  dispatch public.stock_dispatch_requests%rowtype;
  is_creator boolean;
  is_accounts boolean;
  path_order uuid;
begin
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
  into picking
  from public.stock_picking_requests
  where stock_picking_requests.order_id = selected.id
    and stock_picking_requests.status is distinct from 'cancelled'
  for update;

  if found then
    if picking.status in ('picking', 'picked', 'ready_for_dispatch') then
      raise exception 'cancel picking or finish dispatch before cancelling this order'
        using errcode = '23514';
    end if;
  end if;

  select *
  into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.order_id = selected.id
    and stock_dispatch_requests.status is distinct from 'cancelled'
  for update;

  if found then
    if dispatch.stock_consumed then
      raise exception 'dispatched stock cannot be reversed by order cancellation'
        using errcode = '23514';
    end if;
    raise exception 'cancel the preparing dispatch before cancelling this order'
      using errcode = '23514';
  end if;

  open_note := app_private.lock_open_delivery_note_for_order(selected.id);
  if open_note.id is not null then
    if open_note.status = 'acknowledged' then
      raise exception 'order cannot be cancelled while an acknowledged delivery note exists'
        using errcode = '23514';
    end if;

    raise exception
      'void the active delivery note before cancelling this order'
      using errcode = '23514';
  end if;

  is_creator := selected.created_by = (select auth.uid())
    and (select app_private.has_permission('orders.capture'));
  is_accounts := (select app_private.has_permission('orders.verify'));

  select *
  into existing_event
  from public.order_events
  where order_events.idempotency_key = cleaned_key;

  if found then
    if existing_event.order_id is distinct from selected.id
      or existing_event.event_type is distinct from 'cancelled'
      or existing_event.version is distinct from expected_version + 1
    then
      raise exception 'idempotency key does not match the original request'
        using errcode = '23514';
    end if;
    return public.get_order(selected.id);
  end if;

  if selected.status = 'cancelled' then
    raise exception 'order cannot change from cancelled to cancelled'
      using errcode = '23514';
  end if;

  if selected.version is distinct from expected_version then
    raise exception 'order was changed by someone else' using errcode = 'PT409';
  end if;

  cleaned_reason := app_private.clean_required_order_text(cancellation_reason, 500);

  if selected.status in ('draft', 'held') then
    if not is_creator then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif selected.status = 'submitted' then
    if not (is_creator or is_accounts) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif selected.status = 'verified' then
    if not is_accounts then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  else
    raise exception 'order cannot change from % to cancelled', selected.status
      using errcode = '23514';
  end if;

  if cleaned_voice is not null then
    if char_length(cleaned_voice) < 10 or char_length(cleaned_voice) > 500 then
      raise exception 'cancellation voice note path is invalid' using errcode = '23514';
    end if;
    if not app_private.is_order_cancellation_voice_path(cleaned_voice) then
      raise exception 'cancellation voice note path must use the cancellation folder'
        using errcode = '23514';
    end if;
    path_order := app_private.order_id_from_voice_path(cleaned_voice);
    if path_order is distinct from selected.id then
      raise exception 'cancellation voice note must belong to this order'
        using errcode = '23514';
    end if;
    if not exists (
      select 1
      from storage.objects
      where storage.objects.bucket_id = 'order-voice-notes'
        and storage.objects.name = cleaned_voice
    ) then
      raise exception 'cancellation voice note file was not uploaded'
        using errcode = 'P0002';
    end if;
  end if;

  if picking.id is not null and picking.status = 'allocated' then
    perform set_config('app.picking_write', 'on', true);
    update public.stock_reservations
    set status = 'released'
    where picking_request_id = picking.id
      and status = 'active';
    update public.stock_picking_requests
    set
      status = 'cancelled',
      cancelled_by = auth.uid(),
      cancelled_at = pg_catalog.clock_timestamp(),
      cancellation_reason = cleaned_reason,
      version = picking.version + 1
    where id = picking.id;
    perform app_private.picking_event(
      picking.id, 'cancelled', 'allocated', 'cancelled', picking.version + 1,
      pg_catalog.jsonb_build_object('reason', 'order cancelled'),
      null
    );
  end if;

  update public.orders
  set
    status = 'cancelled',
    cancelled_at = pg_catalog.clock_timestamp(),
    cancelled_by = (select auth.uid()),
    cancellation_reason = cleaned_reason,
    cancellation_voice_note_path = cleaned_voice,
    version = selected.version + 1
  where orders.id = selected.id;

  insert into public.order_events (
    order_id,
    event_type,
    from_status,
    to_status,
    actor_id,
    note,
    version,
    idempotency_key,
    line_snapshot
  )
  values (
    selected.id,
    'cancelled',
    selected.status,
    'cancelled',
    (select auth.uid()),
    cleaned_reason,
    selected.version + 1,
    cleaned_key,
    app_private.current_order_line_snapshot(selected.id)
  );

  return public.get_order(selected.id);
end;
$$;

revoke all on function public.cancel_order(uuid, integer, text, text, text)
  from public, anon, service_role;
grant execute on function public.cancel_order(uuid, integer, text, text, text)
  to authenticated;

comment on function public.cancel_order(uuid, integer, text, text, text) is
  'Creator cancels draft/held/submitted. Accounts cancels submitted/verified. Text note required; optional cancellation voice path under {order_id}/cancellation/.';

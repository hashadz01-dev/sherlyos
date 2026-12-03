-- Office Manager delivery scheduling and daily run sheets.
--
-- New order-to-delivery shape (the Store Keeper is no longer part of it):
--   Salesperson -> Accounts verify -> Accounts delivery note, sent to the OFFICE MANAGER
--   -> Office Manager schedules each note (date from the shop's route weekday, delivery person from
--      the route list; both can be changed)
--   -> Office Manager builds one run sheet per delivery person per day and sends it to the Godown
--      Manager the day before delivery
--   -> Godown Manager acknowledges the run sheet, which allocates every order on it, then packs
--      the goods himself and hands them to the delivery person. Dispatch, invoice notes, delivery
--      proof and returns are unchanged.
--
-- Delivery note statuses are unchanged (draft, generated, sent, acknowledged, voided):
--   sent         = Accounts has sent it to the Office Manager. It can be scheduled and rescheduled.
--   acknowledged = the Godown Manager has acknowledged the run sheet it is on.
-- Stock is held (picking reservation) when the Godown Manager acknowledges the run sheet, by calling
-- the existing reserve_order_allocation, so every stock rule there still applies. A note whose order
-- cannot be allocated is marked blocked on the run sheet; it never stops the rest of the run.
--
-- Orders that were already acknowledged under the old flow keep working: the Godown Manager can
-- still see them and pack them.

-- ---------------------------------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------------------------------

insert into public.permissions (code, description)
values
  (
    'delivery_notes.schedule',
    'Receive a delivery note sent by Accounts and set its delivery date and delivery person (Office Manager).'
  ),
  (
    'delivery_runs.manage',
    'Build, send and cancel daily delivery run sheets and set the delivery person of each route list (Office Manager).'
  ),
  (
    'delivery_runs.receive',
    'Receive a sent delivery run sheet and allocate its orders for packing (Godown Manager).'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('office_manager', 'delivery_notes.schedule'),
    ('office_manager', 'delivery_runs.manage'),
    ('godown_manager', 'delivery_runs.receive')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

-- The Godown Manager no longer acknowledges single delivery notes, and the Store Keeper no longer
-- packs. Receiving, damage and stock-count permissions of the Store Keeper are left alone.
delete from public.role_permissions
where (role_id, permission_id) in (
  select roles.id, permissions.id
  from (
    values
      ('godown_manager', 'delivery_notes.acknowledge'),
      ('store_keeper', 'picking.execute'),
      ('store_keeper', 'loading.assist')
  ) as revoked (role_code, permission_code)
  join public.roles on roles.code = revoked.role_code
  join public.permissions on permissions.code = revoked.permission_code
);

-- ---------------------------------------------------------------------------------------------
-- 2. Schedule columns on delivery notes
-- ---------------------------------------------------------------------------------------------

alter table public.delivery_notes
  add column delivery_date date,
  add column delivery_route_id uuid references public.sales_routes (id) on delete restrict,
  add column delivery_person_id uuid references public.profiles (id) on delete restrict,
  add column scheduled_at timestamptz,
  add column scheduled_by uuid references public.profiles (id) on delete restrict;

alter table public.delivery_notes
  add constraint delivery_notes_schedule_shape check (
    (
      delivery_date is null
      and delivery_person_id is null
      and scheduled_at is null
      and scheduled_by is null
    )
    or (
      delivery_date is not null
      and delivery_person_id is not null
      and scheduled_at is not null
      and scheduled_by is not null
    )
  );

comment on column public.delivery_notes.delivery_date is
  'Day the goods go to the shop. Set by the Office Manager; null until the note is scheduled.';
comment on column public.delivery_notes.delivery_route_id is
  'Sales route the delivery date came from. Null when the Office Manager chose a date by hand.';
comment on column public.delivery_notes.delivery_person_id is
  'Delivery person who carries this note on delivery_date.';

create index delivery_notes_delivery_date_idx
  on public.delivery_notes (delivery_date)
  where status = 'sent';

alter table public.delivery_note_events
  drop constraint delivery_note_events_type_check;

alter table public.delivery_note_events
  add constraint delivery_note_events_type_check check (
    event_type in ('created', 'generated', 'sent', 'scheduled', 'acknowledged', 'voided')
  );

-- ---------------------------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------------------------

-- Today's date in the business time zone. Delivery dates are calendar days in India.
create or replace function app_private.india_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (pg_catalog.now() at time zone 'Asia/Kolkata')::date;
$$;

-- The first date on or after from_date that falls on the named weekday; null for an unknown name.
create or replace function app_private.next_weekday_on_or_after(weekday_name text, from_date date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case
    when target.isodow is null then null
    else from_date + ((target.isodow - pg_catalog.date_part('isodow', from_date)::integer + 7) % 7)
  end
  from (
    select case weekday_name
      when 'monday' then 1
      when 'tuesday' then 2
      when 'wednesday' then 3
      when 'thursday' then 4
      when 'friday' then 5
      when 'saturday' then 6
    end as isodow
  ) as target;
$$;

-- An active user with the delivery person role.
create or replace function app_private.is_eligible_delivery_person(target_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    target_user is not null
    and exists (
      select 1 from public.profiles
      where profiles.id = target_user and profiles.is_active
    )
    and exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = target_user and roles.code = 'delivery_person'
    );
$$;

revoke all on function app_private.india_today() from public, anon;
revoke all on function app_private.next_weekday_on_or_after(text, date) from public, anon;
revoke all on function app_private.is_eligible_delivery_person(uuid) from public, anon;
grant execute on function app_private.india_today() to authenticated;
grant execute on function app_private.next_weekday_on_or_after(text, date) to authenticated;
grant execute on function app_private.is_eligible_delivery_person(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Which delivery person runs each route list
-- ---------------------------------------------------------------------------------------------

create table public.route_list_delivery_persons (
  route_list text primary key,
  delivery_person_id uuid not null references public.profiles (id) on delete restrict,
  updated_by uuid not null references public.profiles (id) on delete restrict,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint route_list_delivery_persons_name_length check (
    char_length(btrim(route_list)) between 1 and 80
    and route_list = btrim(route_list)
  )
);

comment on table public.route_list_delivery_persons is
  'Delivery person who carries the orders of every route in a route list (Tom, Liji, Mahin Manoj, Arun). Fills in the delivery person when the Office Manager schedules a delivery note.';

alter table public.route_list_delivery_persons enable row level security;
alter table public.route_list_delivery_persons force row level security;

create policy route_list_delivery_persons_select_authorized
  on public.route_list_delivery_persons
  for select
  to authenticated
  using (
    (select app_private.has_permission('delivery_runs.manage'))
    or (select app_private.has_permission('delivery_notes.schedule'))
    or (select app_private.has_permission('operations.monitor'))
  );

revoke all on table public.route_list_delivery_persons from public, anon, authenticated, service_role;
grant select on table public.route_list_delivery_persons to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Run sheets
-- ---------------------------------------------------------------------------------------------

create sequence public.delivery_run_seq;
revoke all on sequence public.delivery_run_seq from public, anon, authenticated;

create table public.delivery_runs (
  id uuid primary key default gen_random_uuid(),
  run_number text not null,
  branch_id uuid not null references public.branches (id) on delete restrict,
  delivery_date date not null,
  delivery_person_id uuid not null references public.profiles (id) on delete restrict,
  status text not null default 'draft',
  version integer not null default 1,
  created_by uuid not null references public.profiles (id) on delete restrict,
  sent_at timestamptz,
  sent_by uuid references public.profiles (id) on delete restrict,
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles (id) on delete restrict,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint delivery_runs_number_key unique (run_number),
  constraint delivery_runs_status_check check (
    status in ('draft', 'sent', 'acknowledged', 'cancelled')
  ),
  constraint delivery_runs_version_check check (version >= 1),
  constraint delivery_runs_sent_shape check (
    status = 'draft'
    or status = 'cancelled'
    or (sent_at is not null and sent_by is not null)
  ),
  constraint delivery_runs_acknowledged_shape check (
    status <> 'acknowledged'
    or (acknowledged_at is not null and acknowledged_by is not null)
  ),
  constraint delivery_runs_cancelled_shape check (
    status <> 'cancelled'
    or (cancelled_at is not null and cancelled_by is not null)
  )
);

-- One open draft per day, person and godown. Notes scheduled after a run was sent go on a new run.
create unique index delivery_runs_open_draft_key
  on public.delivery_runs (delivery_date, delivery_person_id, branch_id)
  where status = 'draft';

create index delivery_runs_delivery_date_idx on public.delivery_runs (delivery_date desc);
create index delivery_runs_branch_id_idx on public.delivery_runs (branch_id);
create index delivery_runs_delivery_person_id_idx on public.delivery_runs (delivery_person_id);

create trigger delivery_runs_set_updated_at
  before update on public.delivery_runs
  for each row execute function app_private.set_updated_at();

comment on table public.delivery_runs is
  'Daily run sheet: every delivery note one delivery person carries on one delivery date from one godown. Draft while the Office Manager builds it, sent to the Godown Manager the day before, acknowledged when he accepts it.';

create table public.delivery_run_notes (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.delivery_runs (id) on delete restrict,
  delivery_note_id uuid not null references public.delivery_notes (id) on delete restrict,
  order_id uuid not null references public.orders (id) on delete restrict,
  stop_sequence integer not null,
  allocation_status text not null default 'pending',
  allocation_message text,
  created_at timestamptz not null default pg_catalog.now(),
  constraint delivery_run_notes_note_key unique (delivery_note_id),
  constraint delivery_run_notes_stop_check check (stop_sequence >= 1),
  constraint delivery_run_notes_allocation_check check (
    allocation_status in ('pending', 'allocated', 'blocked')
  ),
  constraint delivery_run_notes_message_length check (
    allocation_message is null or char_length(allocation_message) <= 300
  )
);

create index delivery_run_notes_run_id_idx on public.delivery_run_notes (run_id, stop_sequence);
create index delivery_run_notes_order_id_idx on public.delivery_run_notes (order_id);

comment on table public.delivery_run_notes is
  'A delivery note on a run sheet, in route visit order. A note is on at most one run sheet; cancelling a draft run or removing a note frees it.';

create table public.delivery_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.delivery_runs (id) on delete restrict,
  event_type text not null,
  from_status text,
  to_status text not null,
  actor_id uuid not null,
  version integer not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint delivery_run_events_type_check check (
    event_type in ('created', 'notes_added', 'sent', 'acknowledged', 'cancelled')
  ),
  constraint delivery_run_events_status_check check (
    to_status in ('draft', 'sent', 'acknowledged', 'cancelled')
    and (from_status is null or from_status in ('draft', 'sent', 'acknowledged', 'cancelled'))
  ),
  constraint delivery_run_events_version_check check (version >= 1)
);

create unique index delivery_run_events_idempotency_key
  on public.delivery_run_events (idempotency_key)
  where idempotency_key is not null;

create index delivery_run_events_run_id_created_at_idx
  on public.delivery_run_events (run_id, created_at);

comment on table public.delivery_run_events is
  'Append-only run sheet history. actor_id is copied and has no foreign key.';

create or replace function app_private.reject_delivery_run_event_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    return new;
  end if;
  raise exception 'delivery run history is append-only' using errcode = '42501';
end;
$$;

create trigger delivery_run_events_append_only
  before insert or update or delete on public.delivery_run_events
  for each row execute function app_private.reject_delivery_run_event_change();

revoke all on function app_private.reject_delivery_run_event_change()
  from public, anon, authenticated, service_role;

-- Who may read a run sheet: Office Manager and monitors always; the Godown Manager only once it has
-- been sent to his godown.
create or replace function app_private.can_view_delivery_run(target_run uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.delivery_runs
    where delivery_runs.id = target_run
      and (
        (select app_private.has_permission('operations.monitor'))
        or (select app_private.has_permission('delivery_runs.manage'))
        or (
          (select app_private.has_permission('delivery_runs.receive'))
          and delivery_runs.status in ('sent', 'acknowledged')
          and (select app_private.can_work_at_branch(delivery_runs.branch_id))
        )
      )
  );
$$;

revoke all on function app_private.can_view_delivery_run(uuid) from public, anon;
grant execute on function app_private.can_view_delivery_run(uuid) to authenticated;

alter table public.delivery_runs enable row level security;
alter table public.delivery_run_notes enable row level security;
alter table public.delivery_run_events enable row level security;
alter table public.delivery_runs force row level security;
alter table public.delivery_run_notes force row level security;
alter table public.delivery_run_events force row level security;

create policy delivery_runs_select_authorized
  on public.delivery_runs
  for select
  to authenticated
  using ((select app_private.can_view_delivery_run(id)));

create policy delivery_run_notes_select_authorized
  on public.delivery_run_notes
  for select
  to authenticated
  using ((select app_private.can_view_delivery_run(run_id)));

create policy delivery_run_events_select_authorized
  on public.delivery_run_events
  for select
  to authenticated
  using ((select app_private.can_view_delivery_run(run_id)));

revoke all on table public.delivery_runs from public, anon, authenticated, service_role;
revoke all on table public.delivery_run_notes from public, anon, authenticated, service_role;
revoke all on table public.delivery_run_events from public, anon, authenticated, service_role;
grant select on table public.delivery_runs to authenticated;
grant select on table public.delivery_run_notes to authenticated;
grant select on table public.delivery_run_events to authenticated;

-- Run sheet history writer shared by the functions below.
create or replace function app_private.delivery_run_event(
  target_run uuid,
  event_name text,
  from_state text,
  to_state text,
  run_version integer,
  event_payload jsonb,
  event_key text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.delivery_run_events (
    run_id, event_type, from_status, to_status, actor_id, version, payload, idempotency_key
  )
  values (
    target_run, event_name, from_state, to_state, auth.uid(), run_version,
    coalesce(event_payload, '{}'::jsonb), event_key
  );
$$;

revoke all on function app_private.delivery_run_event(uuid, text, text, text, integer, jsonb, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 6. Delivery note visibility now includes the Office Manager and the receiving Godown Manager
-- ---------------------------------------------------------------------------------------------

create or replace function app_private.can_view_delivery_note(target_note uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.delivery_notes
    where delivery_notes.id = target_note
      and (
        (select app_private.has_permission('operations.monitor'))
        or (
          (select app_private.has_permission('delivery_notes.issue'))
          and (select app_private.can_work_at_branch(delivery_notes.branch_id))
        )
        or (
          (select app_private.has_permission('delivery_notes.schedule'))
          and (select app_private.can_work_at_branch(delivery_notes.branch_id))
        )
        or (
          (select app_private.has_permission('delivery_runs.receive'))
          and (select app_private.can_work_at_branch(delivery_notes.branch_id))
          and (
            -- Notes acknowledged under the old flow stay visible for packing and dispatch.
            delivery_notes.status = 'acknowledged'
            or exists (
              select 1
              from public.delivery_run_notes
              join public.delivery_runs on delivery_runs.id = delivery_run_notes.run_id
              where delivery_run_notes.delivery_note_id = delivery_notes.id
                and delivery_runs.status in ('sent', 'acknowledged')
            )
          )
        )
      )
  );
$$;

create or replace function public.get_company_print_identity()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('operations.monitor'))
      or (select app_private.has_permission('delivery_notes.issue'))
      or (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('delivery_runs.receive'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return app_private.read_company_print_identity();
end;
$$;

create or replace function public.list_delivery_notes(
  status_filter text default null,
  shop_filter uuid default null,
  branch_filter uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.btrim(coalesce(status_filter, '')), '');
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('operations.monitor'))
      or (select app_private.has_permission('delivery_notes.issue'))
      or (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('delivery_runs.receive'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if cleaned is not null
    and cleaned not in ('draft', 'generated', 'sent', 'acknowledged', 'voided')
  then
    raise exception 'delivery note status is invalid' using errcode = '23514';
  end if;

  if branch_filter is not null
    and not (
      (select app_private.has_permission('operations.monitor'))
      or (select app_private.can_work_at_branch(branch_filter))
    )
  then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;

  return coalesce(
    (
      select pg_catalog.jsonb_agg(row_payload order by row_payload ->> 'created_at' desc)
      from (
        select
          to_jsonb(delivery_notes)
          || pg_catalog.jsonb_build_object(
            'order_number', orders.order_number,
            'shop_name', shops.name,
            'delivery_person_name', (
              select profiles.full_name from public.profiles
              where profiles.id = delivery_notes.delivery_person_id
            ),
            'delivery_route_name', (
              select sales_routes.name from public.sales_routes
              where sales_routes.id = delivery_notes.delivery_route_id
            ),
            'total_cases', coalesce((
              select sum(delivery_note_lines.requested_cases)
              from public.delivery_note_lines
              where delivery_note_lines.delivery_note_id = delivery_notes.id
            ), 0)
          ) as row_payload
        from public.delivery_notes
        join public.orders on orders.id = delivery_notes.order_id
        join public.shops on shops.id = delivery_notes.shop_id
        where (select app_private.can_view_delivery_note(delivery_notes.id))
          and (cleaned is null or delivery_notes.status = cleaned)
          and (shop_filter is null or delivery_notes.shop_id = shop_filter)
          and (branch_filter is null or delivery_notes.branch_id = branch_filter)
      ) as listed
    ),
    '[]'::jsonb
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. Route list delivery persons
-- ---------------------------------------------------------------------------------------------

create or replace function public.list_route_delivery_persons()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('delivery_runs.manage'))
      or (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('operations.monitor'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'route_list', lists.route_list,
        'route_count', lists.route_count,
        'delivery_person_id', route_list_delivery_persons.delivery_person_id,
        'delivery_person_name', profiles.full_name
      )
      order by lists.first_sort, lists.route_list
    )
    from (
      select
        sales_routes.route_list,
        count(*) as route_count,
        min(sales_routes.sort_order) as first_sort
      from public.sales_routes
      where sales_routes.is_active and sales_routes.route_list is not null
      group by sales_routes.route_list
    ) as lists
    left join public.route_list_delivery_persons
      on route_list_delivery_persons.route_list = lists.route_list
    left join public.profiles
      on profiles.id = route_list_delivery_persons.delivery_person_id
  ), '[]'::jsonb);
end;
$$;

-- Sets the delivery person of a route list. A null person clears it.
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

  return public.list_route_delivery_persons();
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. Scheduling a delivery note
-- ---------------------------------------------------------------------------------------------

-- What the screen pre-fills: the shop's routes, each with its next delivery date and the delivery
-- person of its route list. The earliest date is the suggestion. Dates start tomorrow, so a run
-- sheet can still be sent the day before.
create or replace function public.get_delivery_schedule_suggestion(target_note uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
  earliest date := app_private.india_today() + 1;
  route_rows jsonb;
  best jsonb;
begin
  if (select auth.uid()) is null
    or target_note is null
    or not (
      (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('operations.monitor'))
    )
    or not (select app_private.can_view_delivery_note(target_note))
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected from public.delivery_notes where delivery_notes.id = target_note;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'route_id', found_routes.route_id,
        'route_name', found_routes.route_name,
        'route_list', found_routes.route_list,
        'weekday', found_routes.weekday,
        'next_date', found_routes.next_date,
        'delivery_person_id', found_routes.delivery_person_id,
        'delivery_person_name', found_routes.delivery_person_name
      )
      order by found_routes.next_date nulls last, found_routes.sort_order
    ),
    '[]'::jsonb
  )
  into route_rows
  from (
    select
      sales_routes.id as route_id,
      sales_routes.name as route_name,
      sales_routes.route_list,
      sales_routes.weekday,
      sales_routes.sort_order,
      app_private.next_weekday_on_or_after(sales_routes.weekday, earliest) as next_date,
      route_list_delivery_persons.delivery_person_id,
      profiles.full_name as delivery_person_name
    from public.shop_sales_route_memberships
    join public.sales_routes
      on sales_routes.id = shop_sales_route_memberships.route_id and sales_routes.is_active
    left join public.route_list_delivery_persons
      on route_list_delivery_persons.route_list = sales_routes.route_list
    left join public.profiles
      on profiles.id = route_list_delivery_persons.delivery_person_id
    where shop_sales_route_memberships.shop_id = selected.shop_id
  ) as found_routes;

  -- The array is already ordered by next date, so the first routed entry is the suggestion.
  if pg_catalog.jsonb_array_length(route_rows) > 0
    and (route_rows -> 0 ->> 'next_date') is not null
  then
    best := route_rows -> 0;
  end if;

  return pg_catalog.jsonb_build_object(
    'earliest_date', earliest,
    'routes', route_rows,
    'suggested', best,
    'reason', case
      when pg_catalog.jsonb_array_length(route_rows) = 0 then 'This shop is not on any route. Choose a date.'
      when best is null then 'The shop''s route has no delivery weekday. Choose a date.'
      else null
    end
  );
end;
$$;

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

  -- Order first, then note: the same lock order as every other delivery note change.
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

  -- No route runs on Sunday.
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

  -- A note on a draft run sheet is taken off it so it lands on the right sheet when rebuilt.
  -- A note on a sent run sheet is with the Godown Manager already and cannot be moved.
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

  return public.get_delivery_note(selected.id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 9. Building, sending and receiving run sheets
-- ---------------------------------------------------------------------------------------------

-- Groups the scheduled delivery notes of one day into draft run sheets, one per delivery person and
-- godown, with stops in route visit order. Running it again only adds notes that are not on a sheet
-- yet, so it is safe to repeat.
create or replace function public.build_delivery_runs(target_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  grp record;
  run_row public.delivery_runs%rowtype;
  added integer;
  base_stop integer;
  total_added integer := 0;
  touched uuid[] := '{}';
begin
  perform app_private.assert_permission('delivery_runs.manage');

  if target_date is null or target_date < app_private.india_today() then
    raise exception 'delivery date cannot be in the past' using errcode = '23514';
  end if;

  -- Two people building the same day at once would otherwise both create a draft.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('delivery_runs:' || target_date::text));

  for grp in
    select delivery_notes.branch_id, delivery_notes.delivery_person_id
    from public.delivery_notes
    join public.orders on orders.id = delivery_notes.order_id
    where delivery_notes.status = 'sent'
      and delivery_notes.delivery_date = target_date
      and orders.status = 'verified'
      and not exists (
        select 1 from public.delivery_run_notes
        where delivery_run_notes.delivery_note_id = delivery_notes.id
      )
      and app_private.can_work_at_branch(delivery_notes.branch_id)
    group by delivery_notes.branch_id, delivery_notes.delivery_person_id
    order by delivery_notes.branch_id, delivery_notes.delivery_person_id
  loop
    select * into run_row
    from public.delivery_runs
    where delivery_runs.delivery_date = target_date
      and delivery_runs.delivery_person_id = grp.delivery_person_id
      and delivery_runs.branch_id = grp.branch_id
      and delivery_runs.status = 'draft'
    for update;

    if not found then
      insert into public.delivery_runs (run_number, branch_id, delivery_date, delivery_person_id, created_by)
      values (
        'DR-'
          || pg_catalog.to_char(target_date, 'YYYYMMDD')
          || '-'
          || pg_catalog.lpad(pg_catalog.nextval('public.delivery_run_seq')::text, 6, '0'),
        grp.branch_id,
        target_date,
        grp.delivery_person_id,
        auth.uid()
      )
      returning * into run_row;

      perform app_private.delivery_run_event(
        run_row.id, 'created', null, 'draft', 1, '{}'::jsonb, null
      );
    end if;

    select coalesce(max(delivery_run_notes.stop_sequence), 0)
    into base_stop
    from public.delivery_run_notes
    where delivery_run_notes.run_id = run_row.id;

    with candidates as (
      select
        delivery_notes.id as note_id,
        delivery_notes.order_id as note_order_id,
        pg_catalog.row_number() over (
          order by
            coalesce(shop_sales_route_memberships.visit_sequence, 100000),
            shops.name,
            delivery_notes.id
        ) as seq
      from public.delivery_notes
      join public.orders on orders.id = delivery_notes.order_id
      join public.shops on shops.id = delivery_notes.shop_id
      left join public.shop_sales_route_memberships
        on shop_sales_route_memberships.shop_id = delivery_notes.shop_id
        and shop_sales_route_memberships.route_id = delivery_notes.delivery_route_id
      where delivery_notes.status = 'sent'
        and delivery_notes.delivery_date = target_date
        and delivery_notes.branch_id = grp.branch_id
        and delivery_notes.delivery_person_id = grp.delivery_person_id
        and orders.status = 'verified'
        and not exists (
          select 1 from public.delivery_run_notes
          where delivery_run_notes.delivery_note_id = delivery_notes.id
        )
    ),
    inserted as (
      insert into public.delivery_run_notes (run_id, delivery_note_id, order_id, stop_sequence)
      select run_row.id, candidates.note_id, candidates.note_order_id, base_stop + candidates.seq
      from candidates
      returning 1
    )
    select count(*) into added from inserted;

    if added > 0 then
      update public.delivery_runs
      set version = run_row.version + 1
      where delivery_runs.id = run_row.id;

      perform app_private.delivery_run_event(
        run_row.id, 'notes_added', 'draft', 'draft', run_row.version + 1,
        pg_catalog.jsonb_build_object('added', added), null
      );
    end if;

    total_added := total_added + added;
    touched := touched || run_row.id;
  end loop;

  return pg_catalog.jsonb_build_object('run_ids', to_jsonb(touched), 'added', total_added);
end;
$$;

-- Cancels a draft run sheet and frees its notes so they can be scheduled again or rebuilt.
create or replace function public.cancel_delivery_run(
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
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select * into replay
  from public.delivery_run_events
  where delivery_run_events.idempotency_key = cleaned_key;
  if found then
    if replay.run_id is distinct from target_run or replay.event_type is distinct from 'cancelled' then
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

  if header.version is distinct from expected_version then
    raise exception 'run sheet was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status is distinct from 'draft' then
    raise exception 'only a draft run sheet can be cancelled' using errcode = '23514';
  end if;

  delete from public.delivery_run_notes where delivery_run_notes.run_id = header.id;

  update public.delivery_runs
  set
    status = 'cancelled',
    cancelled_at = pg_catalog.clock_timestamp(),
    cancelled_by = auth.uid(),
    version = header.version + 1
  where delivery_runs.id = header.id;

  perform app_private.delivery_run_event(
    header.id, 'cancelled', 'draft', 'cancelled', header.version + 1, '{}'::jsonb, cleaned_key
  );

  return public.get_delivery_run(header.id);
end;
$$;

-- Sends a draft run sheet to the Godown Manager. Notes that have changed since they were added
-- (order held or cancelled, rescheduled to another day or person) are dropped from the sheet and
-- reported, so what the Godown Manager receives is always current.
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

-- The Godown Manager accepts a sent run sheet. Every delivery note on it becomes acknowledged and
-- its order is allocated through reserve_order_allocation. An order that cannot be allocated is
-- marked blocked with the reason; the others still go through.
create or replace function public.acknowledge_delivery_run(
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
  rec record;
  locked_order public.orders%rowtype;
  locked_note public.delivery_notes%rowtype;
  allocated_count integer := 0;
  blocked_count integer := 0;
begin
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);

  select * into replay
  from public.delivery_run_events
  where delivery_run_events.idempotency_key = cleaned_key;
  if found then
    if replay.run_id is distinct from target_run or replay.event_type is distinct from 'acknowledged' then
      raise exception 'idempotency key does not match the original request' using errcode = '23514';
    end if;
    if not app_private.can_view_delivery_run(replay.run_id) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    return public.get_delivery_run(replay.run_id);
  end if;

  perform app_private.assert_permission('delivery_runs.receive');
  perform app_private.assert_permission('picking.allocate');

  select * into header from public.delivery_runs where delivery_runs.id = target_run for update;
  if not found or not app_private.can_work_at_branch(header.branch_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform app_private.assert_operational_active_branch(header.branch_id);

  if header.version is distinct from expected_version then
    raise exception 'run sheet was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status is distinct from 'sent' then
    raise exception 'run sheet cannot change from % to acknowledged', header.status
      using errcode = '23514';
  end if;

  update public.delivery_runs
  set
    status = 'acknowledged',
    acknowledged_at = pg_catalog.clock_timestamp(),
    acknowledged_by = auth.uid(),
    version = header.version + 1
  where delivery_runs.id = header.id;

  for rec in
    select delivery_run_notes.id as run_note_id,
           delivery_run_notes.delivery_note_id as note_id,
           delivery_run_notes.order_id as note_order_id
    from public.delivery_run_notes
    where delivery_run_notes.run_id = header.id
    order by delivery_run_notes.stop_sequence
  loop
    -- Order first, then note, as everywhere else.
    select * into locked_order from public.orders where orders.id = rec.note_order_id for update;
    select * into locked_note from public.delivery_notes where delivery_notes.id = rec.note_id for update;

    if locked_order.status is distinct from 'verified'
      or locked_note.status is distinct from 'sent'
    then
      update public.delivery_run_notes
      set allocation_status = 'blocked',
          allocation_message = 'The order is no longer verified or the delivery note changed.'
      where delivery_run_notes.id = rec.run_note_id;
      blocked_count := blocked_count + 1;
      continue;
    end if;

    update public.delivery_notes
    set
      status = 'acknowledged',
      acknowledged_at = pg_catalog.clock_timestamp(),
      acknowledged_by = auth.uid(),
      version = locked_note.version + 1
    where delivery_notes.id = locked_note.id;

    insert into public.delivery_note_events (
      delivery_note_id, event_type, from_status, to_status, actor_id, version,
      idempotency_key, line_snapshot
    )
    values (
      locked_note.id,
      'acknowledged',
      'sent',
      'acknowledged',
      auth.uid(),
      locked_note.version + 1,
      'dra-' || pg_catalog.substr(pg_catalog.md5(cleaned_key || ':' || rec.note_id::text), 1, 32),
      app_private.current_delivery_note_line_snapshot(locked_note.id)
    );

    -- Allocation failure for one order must not undo the others, so it runs in its own block.
    begin
      perform public.reserve_order_allocation(
        locked_order.id,
        locked_order.version,
        'drp-' || pg_catalog.substr(pg_catalog.md5(cleaned_key || ':' || rec.note_order_id::text), 1, 32)
      );
      update public.delivery_run_notes
      set allocation_status = 'allocated', allocation_message = null
      where delivery_run_notes.id = rec.run_note_id;
      allocated_count := allocated_count + 1;
    exception
      when others then
        update public.delivery_run_notes
        set allocation_status = 'blocked',
            allocation_message = pg_catalog.left(sqlerrm, 300)
        where delivery_run_notes.id = rec.run_note_id;
        blocked_count := blocked_count + 1;
    end;
  end loop;

  perform app_private.delivery_run_event(
    header.id, 'acknowledged', 'sent', 'acknowledged', header.version + 1,
    pg_catalog.jsonb_build_object('allocated', allocated_count, 'blocked', blocked_count),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(),
    'acknowledge_delivery_run',
    'delivery_runs',
    header.id,
    pg_catalog.jsonb_build_object('allocated', allocated_count, 'blocked', blocked_count)
  );

  return public.get_delivery_run(header.id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 10. Reading schedules and run sheets
-- ---------------------------------------------------------------------------------------------

-- Delivery notes waiting with the Office Manager: sent by Accounts, not yet acknowledged by the
-- Godown Manager. Scheduled ones show their date, person and run sheet.
create or replace function public.list_delivery_schedule()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('delivery_runs.manage'))
      or (select app_private.has_permission('operations.monitor'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'delivery_note_id', delivery_notes.id,
        'delivery_note_number', delivery_notes.delivery_note_number,
        'version', delivery_notes.version,
        'branch_id', delivery_notes.branch_id,
        'order_id', orders.id,
        'order_number', orders.order_number,
        'shop_id', shops.id,
        'shop_name', shops.name,
        'sent_at', delivery_notes.sent_at,
        'total_cases', coalesce((
          select sum(delivery_note_lines.requested_cases)
          from public.delivery_note_lines
          where delivery_note_lines.delivery_note_id = delivery_notes.id
        ), 0),
        'delivery_date', delivery_notes.delivery_date,
        'delivery_route_id', delivery_notes.delivery_route_id,
        'delivery_route_name', sales_routes.name,
        'delivery_person_id', delivery_notes.delivery_person_id,
        'delivery_person_name', profiles.full_name,
        'run_id', delivery_runs.id,
        'run_number', delivery_runs.run_number,
        'run_status', delivery_runs.status
      )
      order by delivery_notes.delivery_date nulls first, shops.name, delivery_notes.delivery_note_number
    )
    from public.delivery_notes
    join public.orders on orders.id = delivery_notes.order_id
    join public.shops on shops.id = delivery_notes.shop_id
    left join public.sales_routes on sales_routes.id = delivery_notes.delivery_route_id
    left join public.profiles on profiles.id = delivery_notes.delivery_person_id
    left join public.delivery_run_notes on delivery_run_notes.delivery_note_id = delivery_notes.id
    left join public.delivery_runs on delivery_runs.id = delivery_run_notes.run_id
    where delivery_notes.status = 'sent'
      and (select app_private.can_view_delivery_note(delivery_notes.id))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_delivery_runs(
  date_from date default null,
  date_to date default null,
  status_filter text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.btrim(coalesce(status_filter, '')), '');
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('delivery_runs.manage'))
      or (select app_private.has_permission('delivery_runs.receive'))
      or (select app_private.has_permission('operations.monitor'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if cleaned is not null and cleaned not in ('draft', 'sent', 'acknowledged', 'cancelled') then
    raise exception 'run sheet status is invalid' using errcode = '23514';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      to_jsonb(delivery_runs)
      || pg_catalog.jsonb_build_object(
        'delivery_person_name', profiles.full_name,
        'godown_name', branches.name,
        'note_count', (
          select count(*) from public.delivery_run_notes
          where delivery_run_notes.run_id = delivery_runs.id
        ),
        'total_cases', coalesce((
          select sum(delivery_note_lines.requested_cases)
          from public.delivery_run_notes
          join public.delivery_note_lines
            on delivery_note_lines.delivery_note_id = delivery_run_notes.delivery_note_id
          where delivery_run_notes.run_id = delivery_runs.id
        ), 0),
        'blocked_count', (
          select count(*) from public.delivery_run_notes
          where delivery_run_notes.run_id = delivery_runs.id
            and delivery_run_notes.allocation_status = 'blocked'
        )
      )
      order by delivery_runs.delivery_date desc, delivery_runs.run_number
    )
    from public.delivery_runs
    join public.profiles on profiles.id = delivery_runs.delivery_person_id
    join public.branches on branches.id = delivery_runs.branch_id
    where (select app_private.can_view_delivery_run(delivery_runs.id))
      and (cleaned is null and delivery_runs.status <> 'cancelled' or delivery_runs.status = cleaned)
      and (date_from is null or delivery_runs.delivery_date >= date_from)
      and (date_to is null or delivery_runs.delivery_date <= date_to)
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_delivery_run(target_run uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.delivery_runs%rowtype;
begin
  if target_run is null or not (select app_private.can_view_delivery_run(target_run)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into header from public.delivery_runs where delivery_runs.id = target_run;

  return pg_catalog.jsonb_build_object(
    'run',
    to_jsonb(header)
    || pg_catalog.jsonb_build_object(
      'delivery_person_name', (
        select profiles.full_name from public.profiles where profiles.id = header.delivery_person_id
      ),
      'godown_name', (
        select branches.name from public.branches where branches.id = header.branch_id
      )
    ),
    'notes',
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'run_note_id', delivery_run_notes.id,
          'stop_sequence', delivery_run_notes.stop_sequence,
          'allocation_status', delivery_run_notes.allocation_status,
          'allocation_message', delivery_run_notes.allocation_message,
          'delivery_note_id', delivery_notes.id,
          'delivery_note_number', delivery_notes.delivery_note_number,
          'order_id', orders.id,
          'order_number', orders.order_number,
          'shop_id', shops.id,
          'shop_name', shops.name,
          'shop_address', shops.address,
          'shop_phone', shops.phone,
          'route_name', (
            select sales_routes.name from public.sales_routes
            where sales_routes.id = delivery_notes.delivery_route_id
          ),
          'total_cases', coalesce((
            select sum(delivery_note_lines.requested_cases)
            from public.delivery_note_lines
            where delivery_note_lines.delivery_note_id = delivery_notes.id
          ), 0),
          'picking', (
            select pg_catalog.jsonb_build_object(
              'id', stock_picking_requests.id,
              'request_number', stock_picking_requests.request_number,
              'status', stock_picking_requests.status
            )
            from public.stock_picking_requests
            where stock_picking_requests.order_id = orders.id
              and stock_picking_requests.status <> 'cancelled'
            order by stock_picking_requests.created_at desc
            limit 1
          ),
          'lines', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'product_id', delivery_note_lines.product_id,
                'sku', products.sku,
                'product_name', products.name,
                'requested_cases', delivery_note_lines.requested_cases
              )
              order by products.name
            )
            from public.delivery_note_lines
            join public.products on products.id = delivery_note_lines.product_id
            where delivery_note_lines.delivery_note_id = delivery_notes.id
          ), '[]'::jsonb)
        )
        order by delivery_run_notes.stop_sequence
      )
      from public.delivery_run_notes
      join public.delivery_notes on delivery_notes.id = delivery_run_notes.delivery_note_id
      join public.orders on orders.id = delivery_run_notes.order_id
      join public.shops on shops.id = delivery_notes.shop_id
      where delivery_run_notes.run_id = header.id
    ), '[]'::jsonb),
    -- One pool of products for the whole sheet: what the Godown Manager has to get ready.
    'products',
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'product_id', pooled.product_id,
          'sku', pooled.sku,
          'product_name', pooled.product_name,
          'total_cases', pooled.total_cases
        )
        order by pooled.product_name
      )
      from (
        select
          delivery_note_lines.product_id,
          products.sku,
          products.name as product_name,
          sum(delivery_note_lines.requested_cases) as total_cases
        from public.delivery_run_notes
        join public.delivery_note_lines
          on delivery_note_lines.delivery_note_id = delivery_run_notes.delivery_note_id
        join public.products on products.id = delivery_note_lines.product_id
        where delivery_run_notes.run_id = header.id
        group by delivery_note_lines.product_id, products.sku, products.name
      ) as pooled
    ), '[]'::jsonb),
    'events',
    coalesce((
      select pg_catalog.jsonb_agg(to_jsonb(delivery_run_events) order by delivery_run_events.created_at)
      from public.delivery_run_events
      where delivery_run_events.run_id = header.id
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 11. Packing without a Store Keeper
-- ---------------------------------------------------------------------------------------------

-- The Godown Manager packs his own run sheets, so packing no longer needs an assigned packer.
-- Anyone holding picking.execute at the godown can pack; only the Godown Manager holds it now.
create or replace function app_private.assert_picking_executor(header public.stock_picking_requests)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.can_work_at_branch(header.branch_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not app_private.has_permission('picking.execute') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

-- Assigning a packer is gone with the Store Keeper's packing role.
drop function public.assign_picking_request(uuid, uuid, integer, text);

-- Single-note acknowledgement is replaced by acknowledge_delivery_run.
drop function public.acknowledge_delivery_note(uuid, integer, text);

-- Active delivery people for the schedule dropdowns. Unlike list_dispatch_assignees it is not tied
-- to one godown, because the route-list mapping screen has no godown to ask about.
create or replace function public.list_delivery_persons()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('delivery_runs.manage'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('id', profiles.id, 'full_name', profiles.full_name)
      order by profiles.full_name, profiles.id
    )
    from public.profiles
    where profiles.is_active
      and (select app_private.is_eligible_delivery_person(profiles.id))
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 12. Grants for the new functions
-- ---------------------------------------------------------------------------------------------

revoke all on function public.list_route_delivery_persons() from public, anon;
revoke all on function public.set_route_list_delivery_person(text, uuid) from public, anon;
revoke all on function public.get_delivery_schedule_suggestion(uuid) from public, anon;
revoke all on function public.schedule_delivery_note(uuid, integer, date, uuid, uuid, text) from public, anon;
revoke all on function public.build_delivery_runs(date) from public, anon;
revoke all on function public.cancel_delivery_run(uuid, integer, text) from public, anon;
revoke all on function public.send_delivery_run(uuid, integer, text) from public, anon;
revoke all on function public.acknowledge_delivery_run(uuid, integer, text) from public, anon;
revoke all on function public.list_delivery_schedule() from public, anon;
revoke all on function public.list_delivery_runs(date, date, text) from public, anon;
revoke all on function public.get_delivery_run(uuid) from public, anon;
revoke all on function public.list_delivery_persons() from public, anon;

grant execute on function public.list_route_delivery_persons() to authenticated;
grant execute on function public.set_route_list_delivery_person(text, uuid) to authenticated;
grant execute on function public.get_delivery_schedule_suggestion(uuid) to authenticated;
grant execute on function public.schedule_delivery_note(uuid, integer, date, uuid, uuid, text) to authenticated;
grant execute on function public.build_delivery_runs(date) to authenticated;
grant execute on function public.cancel_delivery_run(uuid, integer, text) to authenticated;
grant execute on function public.send_delivery_run(uuid, integer, text) to authenticated;
grant execute on function public.acknowledge_delivery_run(uuid, integer, text) to authenticated;
grant execute on function public.list_delivery_schedule() to authenticated;
grant execute on function public.list_delivery_runs(date, date, text) to authenticated;
grant execute on function public.get_delivery_run(uuid) to authenticated;
grant execute on function public.list_delivery_persons() to authenticated;

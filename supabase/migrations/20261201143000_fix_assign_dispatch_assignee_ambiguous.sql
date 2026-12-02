-- Fix assign_dispatch_delivery: parameter `assignee` collided with
-- stock_dispatch_assignments.assignee in the unassign UPDATE (42702 ambiguous).

create or replace function public.assign_dispatch_delivery(
  target_dispatch uuid,
  assignee uuid default null,
  expected_version integer default null,
  idempotency_key text default null,
  target_vehicle uuid default null,
  assignees uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  cleaned_key text;
  header public.stock_dispatch_requests;
  replay uuid;
  worker public.profiles%rowtype;
  has_role boolean := false;
  selected_vehicle public.vehicles%rowtype;
  next_vehicle uuid;
  crew uuid[];
  person uuid;
  current_crew uuid[];
  unchanged boolean := false;
begin
  if expected_version is null or idempotency_key is null then
    raise exception 'expected_version and idempotency_key are required'
      using errcode = '23514';
  end if;

  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  replay := app_private.replay_dispatch_event(cleaned_key, 'assigned', target_dispatch);
  if replay is not null then
    return app_private.dispatch_payload(replay);
  end if;

  perform set_config('app.dispatch_write', 'on', true);

  select * into header
  from public.stock_dispatch_requests
  where id = target_dispatch
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_dispatch_assigner(header.branch_id);

  if header.version is distinct from expected_version then
    raise exception 'dispatch was changed by someone else' using errcode = 'PT409';
  end if;

  if header.status is distinct from 'preparing' or header.stock_consumed then
    raise exception 'delivery must be assigned before confirming dispatch'
      using errcode = '23514';
  end if;

  -- Prefer assignees[]; fall back to single assignee for legacy positional calls.
  if assignees is not null and cardinality(assignees) >= 1 then
    select array_agg(uid order by ord)
    into crew
    from (
      select t.uid, min(t.ord) as ord
      from unnest(assignees) with ordinality as t(uid, ord)
      where t.uid is not null
      group by t.uid
    ) deduped;
  elsif assignee is not null then
    crew := array[assignee];
  else
    raise exception 'select at least one delivery person'
      using errcode = '23514';
  end if;

  if crew is null or cardinality(crew) < 1 then
    raise exception 'select at least one delivery person'
      using errcode = '23514';
  end if;

  foreach person in array crew
  loop
    select * into worker from public.profiles where profiles.id = person;
    if not found or worker.is_active is distinct from true then
      raise exception 'delivery personnel must be an active employee'
        using errcode = '23514';
    end if;

    select exists (
      select 1
      from public.user_roles
      join public.roles on roles.id = user_roles.role_id
      where user_roles.user_id = person
        and roles.code = 'delivery_person'
    )
    into has_role;

    if not has_role then
      raise exception 'assignee must have the delivery personnel role'
        using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.user_branch_assignments
      where user_branch_assignments.user_id = person
        and user_branch_assignments.branch_id = header.branch_id
    ) and not exists (
      select 1
      from public.user_roles
      join public.role_permissions on role_permissions.role_id = user_roles.role_id
      join public.permissions on permissions.id = role_permissions.permission_id
      where user_roles.user_id = person
        and permissions.code in ('branches.access_all', 'delivery_person.godowns.all')
    ) then
      raise exception 'delivery personnel must be assigned to this godown'
        using errcode = '23514';
    end if;
  end loop;

  next_vehicle := coalesce(target_vehicle, header.vehicle_id);
  if next_vehicle is null then
    raise exception 'select a vehicle before assigning delivery'
      using errcode = '23514';
  end if;

  selected_vehicle := app_private.lock_vehicle_for_dispatch(
    next_vehicle, header.id, header.branch_id
  );
  next_vehicle := selected_vehicle.id;

  select coalesce(array_agg(stock_dispatch_assignments.assignee order by
    case when stock_dispatch_assignments.assignee = header.assigned_to then 0 else 1 end,
    stock_dispatch_assignments.assigned_at,
    stock_dispatch_assignments.id
  ), '{}'::uuid[])
  into current_crew
  from public.stock_dispatch_assignments
  where stock_dispatch_assignments.dispatch_id = header.id
    and stock_dispatch_assignments.unassigned_at is null;

  if current_crew = crew
    and header.vehicle_id is not distinct from next_vehicle
    and header.assigned_to is not distinct from crew[1]
  then
    unchanged := true;
  end if;

  if unchanged then
    perform app_private.dispatch_event(
      header.id, 'assigned', header.status, header.status, header.version,
      pg_catalog.jsonb_build_object(
        'assignees', to_jsonb(crew),
        'assignee', crew[1],
        'vehicle_id', next_vehicle,
        'unchanged', true
      ),
      cleaned_key
    );
    return app_private.dispatch_payload(header.id);
  end if;

  -- Close crew members no longer selected (qualify column vs function parameter).
  update public.stock_dispatch_assignments
  set
    unassigned_at = pg_catalog.clock_timestamp(),
    unassigned_by = auth.uid(),
    reason = 'reassigned'
  where stock_dispatch_assignments.dispatch_id = header.id
    and stock_dispatch_assignments.unassigned_at is null
    and stock_dispatch_assignments.assignee <> all (crew);

  -- Insert missing open rows; refresh vehicle on rows that remain.
  -- Alias must not reuse PL/pgSQL `person` (foreach loop variable) — 42702.
  insert into public.stock_dispatch_assignments (
    dispatch_id, assignee, assigned_by, vehicle_id
  )
  select header.id, crew_member, auth.uid(), next_vehicle
  from unnest(crew) as crew_member
  where not exists (
    select 1
    from public.stock_dispatch_assignments
    where stock_dispatch_assignments.dispatch_id = header.id
      and stock_dispatch_assignments.assignee = crew_member
      and stock_dispatch_assignments.unassigned_at is null
  );

  update public.stock_dispatch_assignments
  set vehicle_id = next_vehicle
  where stock_dispatch_assignments.dispatch_id = header.id
    and stock_dispatch_assignments.unassigned_at is null;

  update public.stock_dispatch_requests
  set
    assigned_to = crew[1],
    assigned_by = auth.uid(),
    assigned_at = pg_catalog.clock_timestamp(),
    vehicle_id = next_vehicle,
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'assigned', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object(
      'assignees', to_jsonb(crew),
      'assignee', crew[1],
      'vehicle_id', next_vehicle
    ),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'assign_dispatch_delivery', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object(
      'assignees', to_jsonb(crew),
      'assignee', crew[1],
      'vehicle_id', next_vehicle
    )
  );

  return app_private.dispatch_payload(header.id);
exception
  when unique_violation then
    raise exception 'vehicle is already assigned to an active delivery'
      using errcode = '23514';
end;
$function$;

comment on function public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid, uuid[]) is
  'Office Manager / assigner sets delivery crew + vehicle before GM confirm. Qualifies assignment.assignee to avoid parameter clash.';

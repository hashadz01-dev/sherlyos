-- Assign delivery person + vehicle while dispatch is preparing,
-- before Confirm dispatch consumes stock.

create or replace function public.assign_dispatch_delivery(
  target_dispatch uuid,
  assignee uuid,
  expected_version integer,
  idempotency_key text,
  target_vehicle uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_key text;
  header public.stock_dispatch_requests;
  replay uuid;
  worker public.profiles%rowtype;
  has_role boolean := false;
  selected_vehicle public.vehicles%rowtype;
  next_vehicle uuid;
begin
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

  -- Assignment happens on the preparing document, before stock consumption.
  if header.status is distinct from 'preparing' or header.stock_consumed then
    raise exception 'delivery must be assigned before confirming dispatch'
      using errcode = '23514';
  end if;

  select * into worker from public.profiles where profiles.id = assignee;
  if not found or worker.is_active is distinct from true then
    raise exception 'delivery personnel must be an active employee'
      using errcode = '23514';
  end if;

  select exists (
    select 1
    from public.user_roles
    join public.roles on roles.id = user_roles.role_id
    where user_roles.user_id = assignee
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
    where user_branch_assignments.user_id = assignee
      and user_branch_assignments.branch_id = header.branch_id
  ) and not exists (
    select 1
    from public.user_roles
    join public.role_permissions on role_permissions.role_id = user_roles.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where user_roles.user_id = assignee
      and permissions.code in ('branches.access_all', 'delivery_person.godowns.all')
  ) then
    raise exception 'delivery personnel must be assigned to this godown'
      using errcode = '23514';
  end if;

  next_vehicle := coalesce(target_vehicle, header.vehicle_id);
  if next_vehicle is null then
    raise exception 'select a vehicle before assigning delivery'
      using errcode = '23514';
  end if;

  selected_vehicle := app_private.lock_vehicle_for_dispatch(
    next_vehicle, header.id, header.branch_id
  );
  next_vehicle := selected_vehicle.id;

  if header.assigned_to is not distinct from assignee
    and header.vehicle_id is not distinct from next_vehicle
  then
    perform app_private.dispatch_event(
      header.id, 'assigned', header.status, header.status, header.version,
      pg_catalog.jsonb_build_object(
        'assignee', assignee,
        'vehicle_id', next_vehicle,
        'unchanged', true
      ),
      cleaned_key
    );
    return app_private.dispatch_payload(header.id);
  end if;

  update public.stock_dispatch_assignments
  set
    unassigned_at = pg_catalog.clock_timestamp(),
    unassigned_by = auth.uid(),
    reason = 'reassigned'
  where dispatch_id = header.id
    and unassigned_at is null;

  insert into public.stock_dispatch_assignments (
    dispatch_id, assignee, assigned_by, vehicle_id
  )
  values (header.id, assignee, auth.uid(), next_vehicle);

  update public.stock_dispatch_requests
  set
    assigned_to = assignee,
    assigned_by = auth.uid(),
    assigned_at = pg_catalog.clock_timestamp(),
    vehicle_id = next_vehicle,
    version = header.version + 1
  where id = header.id;

  perform app_private.dispatch_event(
    header.id, 'assigned', header.status, header.status, header.version + 1,
    pg_catalog.jsonb_build_object('assignee', assignee, 'vehicle_id', next_vehicle),
    cleaned_key
  );

  perform app_private.write_audit(
    auth.uid(), 'assign_dispatch_delivery', 'stock_dispatch_requests', header.id,
    pg_catalog.jsonb_build_object('assignee', assignee, 'vehicle_id', next_vehicle)
  );

  return app_private.dispatch_payload(header.id);
exception
  when unique_violation then
    raise exception 'vehicle is already assigned to an active delivery'
      using errcode = '23514';
end;
$$;

revoke all on function public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid)
  from public, anon, service_role;
grant execute on function public.assign_dispatch_delivery(uuid, uuid, integer, text, uuid)
  to authenticated;

-- Fail closed if confirm tries to consume without crew + vehicle.
create or replace function app_private.stock_dispatch_require_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.stock_consumed is true
    and (old.stock_consumed is distinct from true)
  then
    if new.assigned_to is null or new.vehicle_id is null then
      raise exception 'assign delivery personnel and vehicle before confirming dispatch'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists stock_dispatch_require_assignment
  on public.stock_dispatch_requests;

create trigger stock_dispatch_require_assignment
before update of stock_consumed on public.stock_dispatch_requests
for each row
execute function app_private.stock_dispatch_require_assignment();

revoke all on function app_private.stock_dispatch_require_assignment()
  from public, anon, authenticated, service_role;

-- Include company-wide delivery persons in the assign dropdown.
create or replace function public.list_dispatch_assignees(target_branch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_dispatch_assigner(target_branch);

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', profiles.id,
      'full_name', profiles.full_name
    ) order by profiles.full_name, profiles.id)
    from public.profiles
    where profiles.is_active
      and exists (
        select 1
        from public.user_roles
        join public.roles on roles.id = user_roles.role_id
        where user_roles.user_id = profiles.id
          and roles.code = 'delivery_person'
      )
      and (
        exists (
          select 1
          from public.user_branch_assignments
          where user_branch_assignments.user_id = profiles.id
            and user_branch_assignments.branch_id = target_branch
        )
        or exists (
          select 1
          from public.user_roles
          join public.role_permissions
            on role_permissions.role_id = user_roles.role_id
          join public.permissions
            on permissions.id = role_permissions.permission_id
          where user_roles.user_id = profiles.id
            and permissions.code in ('branches.access_all', 'delivery_person.godowns.all')
        )
      )
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_dispatch_assignees(uuid)
  from public, anon, service_role;
grant execute on function public.list_dispatch_assignees(uuid) to authenticated;

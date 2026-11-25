-- Office Manager owns vehicle + delivery-crew assignment on preparing dispatches.
-- Godown Manager keeps prepare/confirm (physical delivery handover / stock consume).
-- Assigners use can_work_at_branch so company-wide Office Manager scope works.

insert into public.permissions (code, description)
values (
  'office_manager.godowns.all',
  'Work across every active godown for authorized Office Manager actions. Does not grant warehouse stock mutations, Accounts verification, or Admin.'
)
on conflict (code) do nothing;

update public.permissions
set description =
  'Assign vehicle and delivery personnel (Office Manager). Required before Godown Manager confirms dispatch.'
where code = 'deliveries.assign';

-- Move deliveries.assign from Godown Manager to Office Manager (+ Admin override).
delete from public.role_permissions
where role_id = (select id from public.roles where code = 'godown_manager')
  and permission_id = (select id from public.permissions where code = 'deliveries.assign');

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code in (
  'deliveries.assign',
  'dispatch.view',
  'vehicles.view',
  'shops.read',
  'office_manager.godowns.all',
  'operations.monitor'
)
where roles.code = 'office_manager'
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'deliveries.assign'
where roles.code = 'admin'
on conflict do nothing;

-- Company-wide active-godown scope for Office Manager (same pattern as Accounts/GM).
create or replace function app_private.can_work_at_branch(target_branch uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select app_private.has_permission('branches.access_all'))
    or (
      (
        (select app_private.has_permission('accounts.godowns.all'))
        or (select app_private.has_permission('godown_manager.godowns.all'))
        or (select app_private.has_permission('store_keeper.godowns.all'))
        or (select app_private.has_permission('delivery_person.godowns.all'))
        or (select app_private.has_permission('office_manager.godowns.all'))
      )
      and exists (
        select 1
        from public.branches
        where branches.id = target_branch
          and branches.is_active
      )
    )
    or exists (
      select 1
      from public.user_branch_assignments
      join public.branches on branches.id = user_branch_assignments.branch_id
      where user_branch_assignments.user_id = (select auth.uid())
        and user_branch_assignments.branch_id = target_branch
        and branches.is_active
    );
$$;

comment on function app_private.can_work_at_branch(uuid) is
  'Site scope only. Admin access_all includes inactive godowns. Accounts, Godown Manager, Store Keeper, Delivery Person, and Office Manager godowns.all are every active godown. Callers must still assert the action permission.';

-- Assigners plan across active godowns; do not require consumed-delivery scope.
create or replace function app_private.assert_dispatch_assigner(target_branch uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_permission('deliveries.assign');
  if not app_private.can_work_at_branch(target_branch) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.assert_dispatch_assigner(uuid)
  from public, anon, authenticated, service_role;

drop policy if exists branches_select_assigned_or_all on public.branches;

create policy branches_select_assigned_or_all
  on public.branches
  for select
  to authenticated
  using (
    (select app_private.has_permission('branches.access_all'))
    or (select app_private.has_permission('employees.read'))
    or (
      (
        (select app_private.has_permission('accounts.godowns.all'))
        or (select app_private.has_permission('godown_manager.godowns.all'))
        or (select app_private.has_permission('store_keeper.godowns.all'))
        or (select app_private.has_permission('delivery_person.godowns.all'))
        or (select app_private.has_permission('office_manager.godowns.all'))
      )
      and branches.is_active
    )
    or exists (
      select 1
      from public.user_branch_assignments
      where user_branch_assignments.user_id = (select auth.uid())
        and user_branch_assignments.branch_id = branches.id
    )
  );

-- Office Manager may see ready-for-dispatch handoffs (read-only until GM prepares).
create or replace function public.list_dispatch_queue(status_filter text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned text;
  rows jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  cleaned := nullif(btrim(coalesce(status_filter, '')), '');
  if cleaned is not null and cleaned not in (
    'ready_for_dispatch',
    'preparing',
    'dispatched',
    'in_transit',
    'delivered',
    'exception',
    'cancelled'
  ) then
    raise exception 'dispatch status filter is invalid' using errcode = '23514';
  end if;

  if cleaned is null or cleaned = 'ready_for_dispatch' then
    if app_private.has_permission('dispatch.view')
      or app_private.has_permission('dispatch.confirm')
      or app_private.has_permission('deliveries.assign')
      or app_private.has_permission('operations.monitor')
    then
      rows := rows || coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', 'handoff',
          'id', stock_picking_requests.id,
          'request_number', stock_picking_requests.request_number,
          'order_id', orders.id,
          'order_number', orders.order_number,
          'branch_id', orders.branch_id,
          'status', 'ready_for_dispatch',
          'picking_version', stock_picking_requests.version,
          'created_at', stock_picking_requests.handed_off_at
        ) order by stock_picking_requests.handed_off_at desc, stock_picking_requests.id)
        from public.stock_picking_requests
        join public.orders on orders.id = stock_picking_requests.order_id
        where stock_picking_requests.status = 'ready_for_dispatch'
          and app_private.can_work_at_branch(orders.branch_id)
          and not exists (
            select 1
            from public.stock_dispatch_requests
            where stock_dispatch_requests.picking_request_id = stock_picking_requests.id
              and stock_dispatch_requests.status is distinct from 'cancelled'
          )
      ), '[]'::jsonb);
    end if;
  end if;

  rows := rows || coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', 'dispatch',
      'id', header.id,
      'request_number', header.request_number,
      'order_id', header.order_id,
      'order_number', orders.order_number,
      'branch_id', header.branch_id,
      'status', header.status,
      'version', header.version,
      'stock_consumed', header.stock_consumed,
      'assigned_to', header.assigned_to,
      'assigned_to_name', app_private.dispatch_active_assignee_names(header.id),
      'created_at', header.created_at
    ) order by header.updated_at desc, header.id)
    from public.stock_dispatch_requests header
    join public.orders on orders.id = header.order_id
    where app_private.dispatch_can_view(header)
      and (
        cleaned is null
        or (cleaned = 'ready_for_dispatch' and header.status = 'preparing')
        or header.status = cleaned
      )
  ), '[]'::jsonb);

  return coalesce(rows, '[]'::jsonb);
end;
$$;

comment on function public.list_dispatch_queue(text) is
  'Dispatch queue for Godown Manager handover and Office Manager vehicle/crew assignment.';

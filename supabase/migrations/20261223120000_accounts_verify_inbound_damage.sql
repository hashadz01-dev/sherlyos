-- Store Keeper records refill-supply and unloading damage. Accounts verifies it.
-- Warehouse, loading, transit, and shop-return verification stay on damage.verify.
-- Accounts does not receive damage.record, damage.verify, or damage.disposition.

insert into public.permissions (code, description)
values (
  'damage.inbound.verify',
  'Verify, return, or reject submitted refill-supply and unloading damage. Accounts reviews Store Keeper receiving damage. Does not grant warehouse verification or stock disposition.'
)
on conflict (code) do update
set description = excluded.description;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'damage.inbound.verify'
where roles.code = 'accounts'
on conflict do nothing;

create or replace function app_private.damage_inbound_scenario(scenario text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select scenario in ('refill_supply', 'unloading');
$$;

revoke all on function app_private.damage_inbound_scenario(text)
  from public, anon, authenticated, service_role;

comment on function app_private.damage_inbound_scenario(text) is
  'True for DMG-01 refill supply and DMG-02 unloading. Accounts verifies these; Store Keeper records them.';

create or replace function app_private.can_read_damage_module()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    app_private.has_permission('damage.read')
    or app_private.has_permission('damage.record')
    or app_private.has_permission('damage.shop_return.record')
    or app_private.has_permission('damage.verify')
    or app_private.has_permission('damage.inbound.verify')
    or app_private.has_permission('operations.monitor')
    or app_private.has_permission('deliveries.execute');
$$;

revoke all on function app_private.can_read_damage_module()
  from public, anon, authenticated, service_role;

comment on function app_private.can_read_damage_module() is
  'Shared damage read gate, including Accounts inbound verification without warehouse damage.read.';

create or replace function app_private.assert_damage_decision_auth(scenario text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Receiving damage is an Accounts review, matching receipt verification.
  if app_private.damage_inbound_scenario(scenario) then
    if not app_private.has_permission('damage.inbound.verify') then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    return;
  end if;

  perform app_private.assert_permission('damage.verify');
end;
$$;

revoke all on function app_private.assert_damage_decision_auth(text)
  from public, anon, authenticated, service_role;

comment on function app_private.assert_damage_decision_auth(text) is
  'Inbound verify/return/reject require damage.inbound.verify. Other scenarios still require damage.verify.';

create or replace function app_private.can_view_damage_report(
  target_godown uuid,
  scenario text,
  reporter uuid,
  target_dispatch uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.stock_dispatch_requests;
begin
  if auth.uid() is null then
    return false;
  end if;

  if app_private.has_permission('operations.monitor') then
    return true;
  end if;

  if app_private.has_permission('damage.read')
    and app_private.can_work_at_branch(target_godown)
  then
    return true;
  end if;

  -- Accounts sees receiving damage only. Warehouse reports stay hidden.
  if app_private.damage_inbound_scenario(scenario)
    and app_private.has_permission('damage.inbound.verify')
    and app_private.can_work_at_branch(target_godown)
  then
    return true;
  end if;

  if scenario = 'shop_return'
    and reporter = auth.uid()
    and app_private.has_permission('damage.shop_return.record')
  then
    return true;
  end if;

  if scenario = 'transit'
    and reporter = auth.uid()
    and app_private.has_permission('deliveries.execute')
    and target_dispatch is not null
  then
    select * into header
    from public.stock_dispatch_requests
    where stock_dispatch_requests.id = target_dispatch
      and stock_dispatch_requests.branch_id = target_godown;
    if found and app_private.is_active_dispatch_assignee(header) then
      return true;
    end if;
  end if;

  return false;
end;
$$;

create or replace function public.damage_stock_hold_ready_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.can_read_damage_module() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'stock_hold_ready', app_private.damage_stock_hold_ready()
  );
end;
$$;

create or replace function public.verify_damage_report(
  target_report uuid,
  expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.damage_reports;
begin
  perform set_config('app.damage_write', 'on', true);
  selected := app_private.lock_damage_report(target_report);
  perform app_private.assert_damage_decision_auth(selected.scenario);
  perform app_private.assert_damage_version(selected, expected_version);
  perform app_private.assert_damage_godown_active_unlocked(selected.godown_id);

  if selected.status is distinct from 'submitted' then
    raise exception 'damage report cannot be verified' using errcode = '42501';
  end if;

  if selected.reporter_user_id is not distinct from auth.uid() then
    raise exception 'the reporter cannot verify this damage report' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.damage_evidence
    where damage_evidence.damage_report_id = selected.id
      and damage_evidence.verified_at is not null
  ) then
    raise exception 'photographic evidence is required' using errcode = '23514';
  end if;

  if selected.scenario = 'shop_return' then
    if selected.physical_custody_confirmed_at is null
      or selected.physical_custody_confirmed_by is null
    then
      raise exception 'shop-return damage requires confirmed physical custody'
        using errcode = '23514';
    end if;

    perform app_private.apply_damage_stock_isolation(selected.id);
  end if;

  if app_private.damage_requires_stock_hold(selected.scenario)
    and not exists (
      select 1 from public.damage_stock_holds
      where damage_report_id = selected.id
        and status in ('active', 'transferred')
    )
  then
    raise exception 'damage stock isolation is not ready' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.damage_report_lines
    where damage_report_id = selected.id
      and quantity_cases is distinct from (
        select coalesce(sum(damage_stock_holds.quantity_cases), 0)
        from public.damage_stock_holds
        where damage_stock_holds.damage_report_line_id = damage_report_lines.id
          and damage_stock_holds.status in ('active', 'transferred')
      )
      and app_private.damage_requires_stock_hold(selected.scenario)
  ) then
    raise exception 'verified quantities cannot exceed isolated quantities'
      using errcode = '23514';
  end if;

  update public.damage_reports
  set
    status = 'verified',
    verifier_user_id = auth.uid(),
    verified_at = pg_catalog.clock_timestamp(),
    version = selected.version + 1
  where damage_reports.id = selected.id;

  -- Re-read verified row so clawback sees status = verified.
  select * into selected
  from public.damage_reports
  where damage_reports.id = selected.id;

  if selected.scenario = 'shop_return' then
    perform app_private.clawback_sales_commission_for_shop_return(selected.id);
  end if;

  perform app_private.record_damage_event(
    selected.id, 'verified', 'submitted', 'verified', '{}'::jsonb
  );
  perform app_private.write_audit(
    auth.uid(), 'verify_damage_report', 'damage_reports', selected.id, '{}'::jsonb
  );
  return app_private.damage_report_payload(selected.id);
end;
$$;

comment on function public.verify_damage_report(uuid, integer) is
  'Independent verification. Inbound refill/unloading is Accounts. Other scenarios require damage.verify. Shop-return posts quarantine intake after custody. Reporter cannot self-verify.';

create or replace function public.return_damage_report(
  target_report uuid,
  expected_version integer,
  reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.damage_reports;
  cleaned_reason text;
begin
  perform set_config('app.damage_write', 'on', true);
  selected := app_private.lock_damage_report(target_report);
  perform app_private.assert_damage_decision_auth(selected.scenario);
  perform app_private.assert_damage_version(selected, expected_version);
  perform app_private.assert_damage_godown_active_unlocked(selected.godown_id);
  cleaned_reason := app_private.clean_verification_text(reason, true);

  if selected.status is distinct from 'submitted' then
    raise exception 'damage report cannot be returned' using errcode = '42501';
  end if;

  if selected.scenario = 'shop_return' then
    raise exception 'submitted shop-return damage cannot return to draft'
      using errcode = '23514';
  end if;

  perform app_private.release_damage_holds(selected.id, 'returned');

  update public.damage_reports
  set
    status = 'returned',
    returned_at = pg_catalog.clock_timestamp(),
    returned_by = auth.uid(),
    return_reason = cleaned_reason,
    version = selected.version + 1
  where id = selected.id;

  perform app_private.record_damage_event(
    selected.id, 'returned', selected.status, 'returned',
    jsonb_build_object('reason', cleaned_reason)
  );
  return app_private.damage_report_payload(selected.id);
end;
$$;

create or replace function public.reject_damage_report(
  target_report uuid,
  expected_version integer,
  reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.damage_reports;
  cleaned_reason text;
begin
  perform set_config('app.damage_write', 'on', true);
  selected := app_private.lock_damage_report(target_report);
  perform app_private.assert_damage_decision_auth(selected.scenario);
  perform app_private.assert_damage_version(selected, expected_version);
  perform app_private.assert_damage_godown_active_unlocked(selected.godown_id);
  cleaned_reason := app_private.clean_verification_text(reason, true);

  if selected.status is distinct from 'submitted' then
    raise exception 'damage report cannot be rejected' using errcode = '42501';
  end if;

  if selected.reporter_user_id is not distinct from auth.uid() then
    raise exception 'the reporter cannot verify this damage report' using errcode = '42501';
  end if;

  perform app_private.release_damage_holds(selected.id, 'rejected');

  update public.damage_reports
  set
    status = 'rejected',
    rejected_at = pg_catalog.clock_timestamp(),
    rejected_by = auth.uid(),
    rejection_reason = cleaned_reason,
    version = selected.version + 1
  where id = selected.id;

  perform app_private.record_damage_event(
    selected.id, 'rejected', selected.status, 'rejected',
    jsonb_build_object('reason', cleaned_reason)
  );
  return app_private.damage_report_payload(selected.id);
end;
$$;

create or replace function public.get_damage_dashboard(target_godown uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  visible_ids uuid[];
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not app_private.can_read_damage_module() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select coalesce(array_agg(damage_reports.id), '{}'::uuid[])
  into visible_ids
  from public.damage_reports
  where (target_godown is null or damage_reports.godown_id = target_godown)
    and app_private.can_view_damage_report(
      damage_reports.godown_id,
      damage_reports.scenario,
      damage_reports.reporter_user_id,
      damage_reports.dispatch_id
    );

  return pg_catalog.jsonb_build_object(
    'stock_hold_ready', app_private.damage_stock_hold_ready(),
    'totals', pg_catalog.jsonb_build_object(
      'reports', coalesce(pg_catalog.cardinality(visible_ids), 0),
      'pending_verification', (
        select count(*)::integer from public.damage_reports
        where id = any (visible_ids) and status = 'submitted'
      ),
      'verified', (
        select count(*)::integer from public.damage_reports
        where id = any (visible_ids) and status = 'verified'
      ),
      'active_hold_cases', coalesce((
        select sum(damage_stock_holds.quantity_cases)::integer
        from public.damage_stock_holds
        where damage_stock_holds.damage_report_id = any (visible_ids)
          and damage_stock_holds.status in ('active', 'transferred')
      ), 0),
      'quarantined_cases', coalesce((
        select sum(damage_stock_holds.quantity_cases)::integer
        from public.damage_stock_holds
        join public.crates on crates.id = damage_stock_holds.crate_id
        where damage_stock_holds.damage_report_id = any (visible_ids)
          and damage_stock_holds.status in ('active', 'transferred')
          and (
            damage_stock_holds.hold_kind = 'quarantine_intake'
            or crates.location_role = 'quarantine'
          )
      ), 0),
      'pending_exceptional', (
        select count(*)::integer
        from public.damage_exceptional_requests
        where damage_exceptional_requests.damage_report_id = any (visible_ids)
          and damage_exceptional_requests.status in ('requested', 'approved')
      ),
      -- Historical posted cartons. Never added into active_hold_cases.
      'ordinary_writeoff_cases', coalesce((
        select sum(damage_stock_holds.quantity_cases)::integer
        from public.damage_stock_holds
        where damage_stock_holds.damage_report_id = any (visible_ids)
          and damage_stock_holds.status = 'written_off'
          and exists (
            select 1
            from public.damage_report_events
            where damage_report_events.damage_report_id =
              damage_stock_holds.damage_report_id
              and damage_report_events.action = 'ordinary_writeoff'
          )
      ), 0),
      'exceptional_writeoff_cases', coalesce((
        select sum(damage_stock_holds.quantity_cases)::integer
        from public.damage_stock_holds
        where damage_stock_holds.damage_report_id = any (visible_ids)
          and damage_stock_holds.status = 'written_off'
          and exists (
            select 1
            from public.damage_report_events
            where damage_report_events.damage_report_id =
              damage_stock_holds.damage_report_id
              and damage_report_events.action = 'exceptional_posted'
          )
      ), 0),
      'returned_supplier_cases', coalesce((
        select sum(damage_stock_holds.quantity_cases)::integer
        from public.damage_stock_holds
        where damage_stock_holds.damage_report_id = any (visible_ids)
          and damage_stock_holds.status = 'returned_supplier'
      ), 0)
    ),
    'queues', pg_catalog.jsonb_build_object(
      'recent_submitted', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', q.id,
          'report_number', q.report_number,
          'scenario', q.scenario,
          'status', q.status,
          'godown_name', q.godown_name,
          'created_at', q.created_at
        ))
        from (
          select damage_reports.id, damage_reports.report_number, damage_reports.scenario,
            damage_reports.status, branches.name as godown_name, damage_reports.created_at
          from public.damage_reports
          join public.branches on branches.id = damage_reports.godown_id
          where damage_reports.id = any (visible_ids)
            and damage_reports.status = 'submitted'
          order by damage_reports.created_at desc
          limit 8
        ) q
      ), '[]'::jsonb),
      'awaiting_verification', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', q.id,
          'report_number', q.report_number,
          'scenario', q.scenario,
          'status', q.status,
          'godown_name', q.godown_name,
          'created_at', q.created_at
        ))
        from (
          select damage_reports.id, damage_reports.report_number, damage_reports.scenario,
            damage_reports.status, branches.name as godown_name, damage_reports.created_at
          from public.damage_reports
          join public.branches on branches.id = damage_reports.godown_id
          where damage_reports.id = any (visible_ids)
            and damage_reports.status = 'submitted'
          order by damage_reports.created_at asc
          limit 8
        ) q
      ), '[]'::jsonb),
      'awaiting_custody', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', q.id,
          'report_number', q.report_number,
          'scenario', q.scenario,
          'status', q.status,
          'godown_name', q.godown_name,
          'created_at', q.created_at
        ))
        from (
          select damage_reports.id, damage_reports.report_number, damage_reports.scenario,
            damage_reports.status, branches.name as godown_name, damage_reports.created_at
          from public.damage_reports
          join public.branches on branches.id = damage_reports.godown_id
          where damage_reports.id = any (visible_ids)
            and damage_reports.scenario = 'shop_return'
            and damage_reports.status = 'submitted'
            and damage_reports.physical_custody_confirmed_at is null
          order by damage_reports.created_at asc
          limit 8
        ) q
      ), '[]'::jsonb),
      'awaiting_disposition', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', q.id,
          'report_number', q.report_number,
          'scenario', q.scenario,
          'status', q.status,
          'godown_name', q.godown_name,
          'created_at', q.created_at
        ))
        from (
          select damage_reports.id, damage_reports.report_number, damage_reports.scenario,
            damage_reports.status, branches.name as godown_name, damage_reports.created_at
          from public.damage_reports
          join public.branches on branches.id = damage_reports.godown_id
          where damage_reports.id = any (visible_ids)
            and damage_reports.status = 'verified'
            and exists (
              select 1 from public.damage_stock_holds
              where damage_stock_holds.damage_report_id = damage_reports.id
                and damage_stock_holds.status in ('active', 'transferred')
            )
          order by damage_reports.created_at asc
          limit 8
        ) q
      ), '[]'::jsonb),
      'exceptional_pending', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', q.id,
          'report_number', q.report_number,
          'scenario', q.scenario,
          'status', q.status,
          'godown_name', q.godown_name,
          'disposition_kind', q.disposition_kind,
          'exceptional_status', q.exceptional_status,
          'created_at', q.created_at
        ))
        from (
          select damage_reports.id, damage_reports.report_number, damage_reports.scenario,
            damage_reports.status, branches.name as godown_name,
            damage_exceptional_requests.disposition_kind,
            damage_exceptional_requests.status as exceptional_status,
            damage_exceptional_requests.requested_at as created_at
          from public.damage_exceptional_requests
          join public.damage_reports
            on damage_reports.id = damage_exceptional_requests.damage_report_id
          join public.branches on branches.id = damage_reports.godown_id
          where damage_reports.id = any (visible_ids)
            and damage_exceptional_requests.status in ('requested', 'approved')
          order by damage_exceptional_requests.requested_at asc
          limit 8
        ) q
      ), '[]'::jsonb),
      'recently_resolved', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', q.id,
          'report_number', q.report_number,
          'scenario', q.scenario,
          'status', q.status,
          'godown_name', q.godown_name,
          'created_at', q.created_at
        ))
        from (
          select damage_reports.id, damage_reports.report_number, damage_reports.scenario,
            damage_reports.status, branches.name as godown_name, damage_reports.updated_at as created_at
          from public.damage_reports
          join public.branches on branches.id = damage_reports.godown_id
          where damage_reports.id = any (visible_ids)
            and damage_reports.status in ('verified', 'rejected', 'cancelled')
            and not exists (
              select 1 from public.damage_stock_holds
              where damage_stock_holds.damage_report_id = damage_reports.id
                and damage_stock_holds.status in ('active', 'transferred')
            )
          order by damage_reports.updated_at desc
          limit 8
        ) q
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.verify_damage_report(uuid, integer)
  from public, anon, service_role;
grant execute on function public.verify_damage_report(uuid, integer)
  to authenticated;

revoke all on function public.return_damage_report(uuid, integer, text)
  from public, anon, service_role;
grant execute on function public.return_damage_report(uuid, integer, text)
  to authenticated;

revoke all on function public.reject_damage_report(uuid, integer, text)
  from public, anon, service_role;
grant execute on function public.reject_damage_report(uuid, integer, text)
  to authenticated;

revoke all on function public.damage_stock_hold_ready_status()
  from public, anon, service_role;
grant execute on function public.damage_stock_hold_ready_status()
  to authenticated;

revoke all on function public.get_damage_dashboard(uuid)
  from public, anon, service_role;
grant execute on function public.get_damage_dashboard(uuid)
  to authenticated;

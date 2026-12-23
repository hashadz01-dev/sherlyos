-- Store Keepers, drivers, and other reporters submit damage. Accounts verifies every scenario.
-- Store Keeper keeps custody, quarantine, and stock disposition. damage.verify stays off Accounts.
-- Verification does not post stock. Warehouse write-off remains a later Store Keeper step.

update public.permissions
set description =
  'Verify, return, or reject submitted damage reports from Store Keepers, drivers, and other reporters. Accounts reviews quantities and evidence. Does not grant recording, custody, quarantine, or stock disposition.'
where code = 'damage.inbound.verify';

create or replace function app_private.assert_damage_decision_auth(scenario text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Every submitted damage report is an Accounts review, matching receipt verification.
  if not app_private.has_permission('damage.inbound.verify') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.assert_damage_decision_auth(text)
  from public, anon, authenticated, service_role;

comment on function app_private.assert_damage_decision_auth(text) is
  'Verify, return, and reject require damage.inbound.verify for every scenario. Store Keeper damage.verify stays on custody and warehouse recording.';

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

  -- Accounts inspects every submitted scenario at authorized godowns.
  if app_private.has_permission('damage.inbound.verify')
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

comment on function public.verify_damage_report(uuid, integer) is
  'Independent Accounts verification for every scenario. Shop-return posts quarantine intake after Store Keeper custody. Reporter cannot self-verify. Does not post warehouse write-off.';

comment on function public.return_damage_report(uuid, integer, text) is
  'Accounts returns a submitted damage report for correction. Shop-return cannot return to draft.';

comment on function public.reject_damage_report(uuid, integer, text) is
  'Accounts rejects a submitted damage report. Reporter cannot reject their own report.';

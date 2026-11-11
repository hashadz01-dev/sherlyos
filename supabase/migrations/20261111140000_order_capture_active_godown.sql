-- Salesperson order capture nominates a fulfilling godown without requiring
-- a godown assignment yet. Allocation / picking still use can_work_at_branch.
-- Does not flip operational flags.

create or replace function app_private.assert_order_branch(target_branch uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if target_branch is null
    or not exists (
      select 1
      from public.branches
      where branches.id = target_branch
        and branches.is_active
    )
  then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;

  -- Capture may choose any active godown; later fulfilment gates stay scoped.
  if app_private.has_permission('orders.capture') then
    return;
  end if;

  if not app_private.can_work_at_branch(target_branch) then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;
end;
$$;

comment on function app_private.assert_order_branch(uuid) is
  'Active godown required. orders.capture may nominate any active godown on draft/edit; other callers still need can_work_at_branch.';

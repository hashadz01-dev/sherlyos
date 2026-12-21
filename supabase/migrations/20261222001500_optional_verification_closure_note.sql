-- Closure notes are optional. A closed verification still needs closer, time, and result.
-- Empty notes are stored as null; a provided note still trims and stays within 500 characters.

alter table public.stock_verifications
  drop constraint if exists stock_verifications_closure_check;

alter table public.stock_verifications
  add constraint stock_verifications_closure_check check (
    (
      status = 'closed'
      and closed_by is not null
      and closed_at is not null
      and closure_result is not null
    )
    or (
      status <> 'closed'
      and closed_by is null
      and closed_at is null
      and closure_result is null
    )
  );

create or replace function public.close_stock_verification(
  target_verification uuid,
  closure_result text,
  closure_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_verifications;
  line record;
  note text;
  current_ids uuid[];
  movement_total integer;
  physical integer;
  reconciled integer;
  variance integer;
  variance_count integer := 0;
begin
  perform app_private.assert_permission('stock.verify');
  header := app_private.lock_stock_verification(target_verification);

  -- counting: GM self-complete. submitted/review: after SK submit. recount: after return.
  if header.status not in ('counting', 'submitted', 'recount', 'review') then
    raise exception 'verification cannot change status' using errcode = '42501';
  end if;

  if closure_result not in ('matched', 'variance_recorded', 'correction_requested') then
    raise exception 'closure result does not match the verification' using errcode = '23514';
  end if;

  -- Blank notes become null instead of blocking close.
  note := app_private.clean_verification_text(closure_note, false);

  perform zones.id
  from public.zones
  where zones.id in (
    select stock_verification_scopes.zone_id
    from public.stock_verification_scopes
    where stock_verification_scopes.verification_id = header.id
  )
  order by zones.id
  for update;

  perform crates.id
  from public.crates
  where crates.id in (
    select stock_verification_scopes.crate_id
    from public.stock_verification_scopes
    where stock_verification_scopes.verification_id = header.id
  )
  order by crates.id
  for update;

  if exists (
    select 1
    from public.stock_verification_lines
    where stock_verification_lines.verification_id = header.id
      and stock_verification_lines.recount_requested
  ) then
    raise exception 'recount is not finished' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.stock_verification_lines
    where stock_verification_lines.verification_id = header.id
      and stock_verification_lines.counted_cases is null
  ) then
    raise exception 'count is missing' using errcode = '23514';
  end if;

  -- Same readiness gates as submit when closing directly from counting.
  if header.status = 'counting' then
    for line in
      select *
      from public.stock_verification_lines
      where stock_verification_lines.verification_id = header.id
    loop
      if line.counted_cases is distinct from line.expected_cases
        and line.recount_cases is null
      then
        raise exception 'recount is required for mismatched lines' using errcode = '23514';
      end if;

      physical := coalesce(line.recount_cases, line.counted_cases);
      if physical is distinct from line.expected_cases
        and line.variance_reason_code is null
      then
        raise exception 'a variance reason is required' using errcode = '23514';
      end if;
    end loop;
  end if;

  if exists (
    select 1
    from public.stock_ledger
    join public.stock_verification_scopes
      on stock_verification_scopes.verification_id = header.id
     and stock_verification_scopes.crate_id = stock_ledger.crate_id
    where not exists (
      select 1
      from public.stock_verification_snapshot_entries snapshot_entries
      where snapshot_entries.verification_id = header.id
        and snapshot_entries.ledger_id = stock_ledger.id
    )
    and not exists (
      select 1
      from public.stock_verification_lines
      where stock_verification_lines.verification_id = header.id
        and stock_verification_lines.crate_id = stock_ledger.crate_id
        and stock_verification_lines.product_id = stock_ledger.product_id
    )
  ) then
    raise exception 'movement must be reconciled' using errcode = '23514';
  end if;

  for line in
    select
      stock_verification_lines.id,
      stock_verification_lines.crate_id,
      stock_verification_lines.product_id,
      stock_verification_lines.expected_cases,
      stock_verification_lines.counted_cases,
      stock_verification_lines.recount_cases,
      stock_verification_lines.acknowledged_ledger_ids,
      stock_verification_lines.reviewed_at,
      stock_verification_lines.inactive_reviewed_at,
      stock_verification_lines.reviewed_product_active,
      stock_verification_lines.reviewed_crate_active,
      stock_verification_lines.reviewed_zone_active,
      products.is_active as product_is_active,
      crates.is_active as crate_is_active,
      zones.is_active as zone_is_active
    from public.stock_verification_lines
    join public.products on products.id = stock_verification_lines.product_id
    join public.crates on crates.id = stock_verification_lines.crate_id
    join public.zones on zones.id = crates.zone_id
    where stock_verification_lines.verification_id = header.id
    order by stock_verification_lines.id
    for update of stock_verification_lines
  loop
    current_ids := app_private.verification_movement_ids(header.id, line.crate_id, line.product_id);
    movement_total := app_private.verification_movement_total(header.id, line.crate_id, line.product_id);
    physical := coalesce(line.recount_cases, line.counted_cases);
    reconciled := line.expected_cases + movement_total;
    variance := physical - reconciled;

    if not app_private.same_uuid_set(line.acknowledged_ledger_ids, current_ids)
      and (coalesce(pg_catalog.cardinality(current_ids), 0) > 0 or variance <> 0)
    then
      raise exception 'movement must be reconciled' using errcode = '23514';
    end if;

    if variance <> 0 and (line.recount_cases is null or line.reviewed_at is null) then
      if line.recount_cases is null then
        raise exception 'recount is required' using errcode = '23514';
      end if;
      raise exception 'discrepancy must be reviewed' using errcode = '23514';
    end if;

    if (not line.product_is_active or not line.crate_is_active or not line.zone_is_active)
      and (
        line.inactive_reviewed_at is null
        or line.reviewed_product_active is distinct from line.product_is_active
        or line.reviewed_crate_active is distinct from line.crate_is_active
        or line.reviewed_zone_active is distinct from line.zone_is_active
      )
    then
      raise exception 'inactive object must be reviewed' using errcode = '23514';
    end if;

    if variance <> 0 then
      variance_count := variance_count + 1;
    end if;

    update public.stock_verification_lines
    set
      ledger_movement_cases = movement_total,
      reconciled_expected_cases = reconciled,
      final_variance_cases = variance
    where stock_verification_lines.id = line.id;
  end loop;

  if exists (
    select 1
    from public.stock_verification_scopes
    join public.crates on crates.id = stock_verification_scopes.crate_id
    join public.zones on zones.id = stock_verification_scopes.zone_id
    where stock_verification_scopes.verification_id = header.id
      and (not crates.is_active or not zones.is_active)
      and (
        stock_verification_scopes.inactive_reviewed_at is null
        or stock_verification_scopes.reviewed_crate_active is distinct from crates.is_active
        or stock_verification_scopes.reviewed_zone_active is distinct from zones.is_active
      )
  ) then
    raise exception 'inactive object must be reviewed' using errcode = '23514';
  end if;

  if not exists (
    select 1
    from public.stock_verification_evidence
    where stock_verification_evidence.verification_id = header.id
      and stock_verification_evidence.verified_at is not null
  ) then
    raise exception 'photo evidence is required' using errcode = '23514';
  end if;

  if closure_result = 'matched' and variance_count > 0 then
    raise exception 'closure result does not match the verification' using errcode = '23514';
  end if;

  if closure_result <> 'matched' and variance_count = 0 then
    raise exception 'closure result does not match the verification' using errcode = '23514';
  end if;

  update public.stock_verifications
  set
    status = 'closed',
    submitted_by = coalesce(header.submitted_by, auth.uid()),
    submitted_at = coalesce(header.submitted_at, pg_catalog.clock_timestamp()),
    submission_revision = case
      when header.submitted_at is null then header.submission_revision + 1
      else header.submission_revision
    end,
    closed_by = auth.uid(),
    closed_at = pg_catalog.clock_timestamp(),
    closure_result = close_stock_verification.closure_result,
    closure_note = note,
    correction_request_status = case
      when close_stock_verification.closure_result = 'correction_requested' then 'requested'
      else 'none'
    end
  where stock_verifications.id = header.id;

  perform app_private.write_audit(
    auth.uid(),
    'close_stock_verification',
    'stock_verifications',
    header.id,
    pg_catalog.jsonb_build_object(
      'verification_id', header.id,
      'closure_result', closure_result,
      'variance_lines', variance_count,
      'closed_from_status', header.status
    )
  );
end;
$$;

comment on function public.close_stock_verification(uuid, text, text) is
  'Closes a daily count. Closure note is optional. Does not post inventory.';

revoke all on function public.close_stock_verification(uuid, text, text) from public, anon, service_role;
grant execute on function public.close_stock_verification(uuid, text, text) to authenticated;

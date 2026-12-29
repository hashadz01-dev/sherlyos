-- Saving a recount must leave the line in a status the table already allows.
-- The Store Keeper recount path wrote 'recounted', which the status check rejects,
-- so a correct recount could not be saved. 'counted' is the status used after a recount.

create or replace function public.save_verification_recount(
  target_line uuid,
  counted_cases jsonb,
  expected_version integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_verifications;
  line public.stock_verification_lines;
  quantity integer;
  movement_ids uuid[];
  pre_submit boolean;
begin
  perform app_private.assert_verification_counter();

  select stock_verification_lines.verification_id
  into line.verification_id
  from public.stock_verification_lines
  where stock_verification_lines.id = target_line;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  header := app_private.lock_stock_verification(line.verification_id);

  select *
  into line
  from public.stock_verification_lines
  where stock_verification_lines.id = target_line
  for update;

  -- A mismatch may be recounted while the check is still being counted.
  pre_submit := header.status = 'counting'
    and line.counted_cases is not null
    and line.counted_cases is distinct from line.expected_cases;

  if header.status = 'recount' and line.recount_requested then
    null;
  elsif pre_submit then
    null;
  else
    raise exception 'recount was not requested' using errcode = '42501';
  end if;

  if line.line_version is distinct from expected_version then
    raise exception 'count was changed by someone else' using errcode = '40001';
  end if;

  quantity := app_private.receipt_case_count(counted_cases);
  movement_ids := app_private.verification_movement_ids(header.id, line.crate_id, line.product_id);

  insert into public.stock_verification_counts (
    verification_id, line_id, count_kind, counted_cases, counted_by, line_version
  )
  values (header.id, line.id, 'recount', quantity, auth.uid(), line.line_version + 1);

  update public.stock_verification_lines
  set
    recount_cases = quantity,
    recounted_by = auth.uid(),
    recounted_at = pg_catalog.clock_timestamp(),
    recount_requested = case when header.status = 'recount' then false else recount_requested end,
    -- Allowed values are uncounted, counted, recount_required, and reviewed.
    discrepancy_status = 'counted',
    line_version = stock_verification_lines.line_version + 1,
    acknowledged_ledger_ids = case
      when quantity = line.expected_cases + app_private.verification_movement_total(header.id, line.crate_id, line.product_id)
        then coalesce(movement_ids, '{}'::uuid[])
      else stock_verification_lines.acknowledged_ledger_ids
    end
  where stock_verification_lines.id = line.id;

  perform app_private.write_audit(
    auth.uid(),
    'save_verification_recount',
    'stock_verification_lines',
    line.id,
    pg_catalog.jsonb_build_object(
      'verification_id', header.id,
      'counted_cases', quantity,
      'line_version', line.line_version + 1,
      'pre_submit', pre_submit
    )
  );
end;
$$;

revoke all on function public.save_verification_recount(uuid, jsonb, integer)
  from public, anon, service_role;
grant execute on function public.save_verification_recount(uuid, jsonb, integer) to authenticated;

notify pgrst, 'reload schema';

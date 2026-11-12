-- M8.2 Daily Stock Verification: Store Keeper–first counting with Godown Manager review.
-- Local migration only. Does not post stock, change ledger writers, or touch activation flags.
-- Count approval (close) remains separate from stock-adjustment authorization.

-- ---------------------------------------------------------------------------
-- Narrow permissions: start/submit without granting full stock.verify to SK.
-- ---------------------------------------------------------------------------
insert into public.permissions (code, description)
values
  (
    'stock.count.start',
    'Start a daily stock verification session and select godown/zone/crate scope. Does not grant review or close.'
  ),
  (
    'stock.count.submit',
    'Submit a completed daily count report for Godown Manager review. Does not grant close or adjustment posting.'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code in ('stock.count.start', 'stock.count.submit')
where roles.code in ('store_keeper', 'godown_manager', 'admin')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Additive header / line columns for planned scope, return remarks, reasons.
-- ---------------------------------------------------------------------------
alter table public.stock_verifications
  add column if not exists planned_crate_count integer,
  add column if not exists daily_scope_kind text,
  add column if not exists manager_return_note text,
  add column if not exists submission_revision integer not null default 0,
  add column if not exists returned_by uuid references public.profiles (id) on delete restrict,
  add column if not exists returned_at timestamptz;

alter table public.stock_verifications
  drop constraint if exists stock_verifications_planned_check;
alter table public.stock_verifications
  add constraint stock_verifications_planned_check
  check (planned_crate_count is null or planned_crate_count between 1 and 100000);

alter table public.stock_verifications
  drop constraint if exists stock_verifications_scope_kind_check;
alter table public.stock_verifications
  add constraint stock_verifications_scope_kind_check
  check (daily_scope_kind is null or daily_scope_kind in ('full', 'partial'));

alter table public.stock_verifications
  drop constraint if exists stock_verifications_return_note_check;
alter table public.stock_verifications
  add constraint stock_verifications_return_note_check
  check (manager_return_note is null or pg_catalog.char_length(manager_return_note) between 1 and 500);

alter table public.stock_verifications
  drop constraint if exists stock_verifications_return_pair_check;
alter table public.stock_verifications
  add constraint stock_verifications_return_pair_check
  check (
    (returned_by is null and returned_at is null)
    or (returned_by is not null and returned_at is not null)
  );

alter table public.stock_verification_lines
  add column if not exists variance_reason_code text,
  add column if not exists variance_reason_note text;

alter table public.stock_verification_lines
  drop constraint if exists stock_verification_lines_variance_reason_code_check;
alter table public.stock_verification_lines
  add constraint stock_verification_lines_variance_reason_code_check
  check (
    variance_reason_code is null
    or variance_reason_code in (
      'counting_error',
      'unrecorded_damage',
      'loading_difference',
      'delivery_return_pending',
      'stock_in_not_posted',
      'godown_transfer_pending',
      'wrong_crate_allocation',
      'other'
    )
  );

alter table public.stock_verification_lines
  drop constraint if exists stock_verification_lines_variance_reason_note_check;
alter table public.stock_verification_lines
  add constraint stock_verification_lines_variance_reason_note_check
  check (variance_reason_note is null or pg_catalog.char_length(variance_reason_note) between 1 and 500);

-- Backfill planned crates from scope size for existing open/closed rows.
-- guard_stock_verification() rejects any change to closed headers, so disable
-- user triggers only for this additive metadata fill (no status/identity change).
alter table public.stock_verifications disable trigger user;
update public.stock_verifications
set
  planned_crate_count = coalesce(
    planned_crate_count,
    (
      select count(*)::integer
      from public.stock_verification_scopes
      where stock_verification_scopes.verification_id = stock_verifications.id
    )
  ),
  daily_scope_kind = coalesce(daily_scope_kind, 'partial')
where planned_crate_count is null;
alter table public.stock_verifications enable trigger user;

-- ---------------------------------------------------------------------------
-- Authorization helpers
-- ---------------------------------------------------------------------------
create or replace function app_private.assert_verification_starter()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
    or not (
      app_private.has_permission('stock.verify')
      or app_private.has_permission('stock.count.start')
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.assert_verification_submitter()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
    or not (
      app_private.has_permission('stock.verify')
      or app_private.has_permission('stock.count.submit')
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.normalize_variance_reason_code(raw_code text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := pg_catalog.lower(pg_catalog.btrim(coalesce(raw_code, '')));
begin
  if cleaned = '' then
    raise exception 'a variance reason is required' using errcode = '23514';
  end if;
  if cleaned not in (
    'counting_error',
    'unrecorded_damage',
    'loading_difference',
    'delivery_return_pending',
    'stock_in_not_posted',
    'godown_transfer_pending',
    'wrong_crate_allocation',
    'other'
  ) then
    raise exception 'variance reason is invalid' using errcode = '23514';
  end if;
  return cleaned;
end;
$$;

revoke all on function app_private.assert_verification_starter() from public, anon, authenticated, service_role;
revoke all on function app_private.assert_verification_submitter() from public, anon, authenticated, service_role;
revoke all on function app_private.normalize_variance_reason_code(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Options / preview: SK with stock.count.start may load scope pickers.
-- ---------------------------------------------------------------------------
create or replace function public.list_verification_options()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_verification_starter();

  return pg_catalog.jsonb_build_object(
    'godowns', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', branches.id,
        'code', branches.code,
        'name', branches.name
      ) order by branches.code)
      from public.branches
      where branches.is_active
        and app_private.can_work_at_branch(branches.id)
    ), '[]'::jsonb),
    'zones', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', zones.id,
        'branch_id', zones.branch_id,
        'code', zones.code,
        'name', zones.name
      ) order by zones.code)
      from public.zones
      join public.branches on branches.id = zones.branch_id
      where zones.is_active
        and branches.is_active
        and app_private.can_work_at_branch(zones.branch_id)
    ), '[]'::jsonb),
    'crates', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', crates.id,
        'zone_id', crates.zone_id,
        'code', crates.code,
        'name', crates.name
      ) order by crates.code)
      from public.crates
      join public.zones on zones.id = crates.zone_id
      join public.branches on branches.id = zones.branch_id
      where crates.is_active
        and zones.is_active
        and branches.is_active
        and app_private.can_work_at_branch(zones.branch_id)
    ), '[]'::jsonb),
    'products', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', products.id,
        'sku', products.sku,
        'name', products.name
      ) order by products.sku)
      from public.products
      where products.is_active
    ), '[]'::jsonb)
  );
end;
$$;


create or replace function public.preview_verification_scope(
  target_godown uuid,
  zone_ids uuid[],
  crate_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_verification_starter();

  if auth.uid() is null or not app_private.can_work_at_branch(target_godown) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.crates
    join public.zones on zones.id = crates.zone_id
    join public.branches on branches.id = zones.branch_id
    where crates.id = any (crate_ids)
      and (
        not crates.is_active
        or not zones.is_active
        or not branches.is_active
        or zones.branch_id is distinct from target_godown
      )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_verification_scope(target_godown, zone_ids, crate_ids);

  return pg_catalog.jsonb_build_object(
    'crate_count', pg_catalog.cardinality(crate_ids),
    'product_count', (
      select count(*)
      from public.stock_balances
      where stock_balances.crate_id = any (crate_ids)
        and stock_balances.quantity > 0
    ),
    'expected_cases', coalesce((
      select sum(stock_balances.quantity)::integer
      from public.stock_balances
      where stock_balances.crate_id = any (crate_ids)
        and stock_balances.quantity > 0
    ), 0),
    'lines', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'zone_code', zones.code,
        'crate_id', crates.id,
        'crate_code', crates.code,
        'product_id', products.id,
        'sku', products.sku,
        'product_name', products.name,
        'expected_cases', stock_balances.quantity
      ) order by zones.code, crates.code, products.sku)
      from public.stock_balances
      join public.crates on crates.id = stock_balances.crate_id
      join public.zones on zones.id = crates.zone_id
      join public.products on products.id = stock_balances.product_id
      where stock_balances.crate_id = any (crate_ids)
        and stock_balances.quantity > 0
    ), '[]'::jsonb)
  );
end;
$$;


-- ---------------------------------------------------------------------------
-- Start: SK/GM with stock.count.start; capture planned crates.
-- ---------------------------------------------------------------------------
create or replace function public.start_stock_verification(
  target_godown uuid,
  verification_date date,
  zone_ids uuid[],
  crate_ids uuid[],
  planned_crate_count integer default null,
  daily_scope_kind text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
  selected_branch uuid;
  snapshot_time timestamptz;
  planned integer;
  scope_kind text;
  godown_crate_total integer;
begin
  perform app_private.assert_verification_starter();

  if auth.uid() is null or not app_private.can_work_at_branch(target_godown) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if verification_date is null
    or verification_date < date '2020-01-01'
    or verification_date > current_date + 1
  then
    raise exception 'business date is invalid' using errcode = '23514';
  end if;

  perform app_private.assert_distinct_ids(zone_ids, 'zone');
  perform app_private.assert_distinct_ids(crate_ids, 'crate');

  if exists (
    select 1
    from public.stock_verifications
    where stock_verifications.godown_id = target_godown
      and stock_verifications.status <> 'closed'
  ) then
    raise exception 'an open verification already exists for this godown' using errcode = '23505';
  end if;

  selected_branch := app_private.prepare_stock_locations(crate_ids);
  if selected_branch is distinct from target_godown then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_verification_scope(target_godown, zone_ids, crate_ids);

  select count(*)::integer
  into godown_crate_total
  from public.crates
  join public.zones on zones.id = crates.zone_id
  where zones.branch_id = target_godown
    and crates.is_active
    and zones.is_active;

  planned := coalesce(planned_crate_count, pg_catalog.cardinality(crate_ids));
  if planned < pg_catalog.cardinality(crate_ids) then
    raise exception 'planned crates cannot be less than selected crates' using errcode = '23514';
  end if;

  scope_kind := coalesce(
    daily_scope_kind,
    case
      when planned >= godown_crate_total and pg_catalog.cardinality(crate_ids) >= godown_crate_total
        then 'full'
      else 'partial'
    end
  );
  if scope_kind not in ('full', 'partial') then
    raise exception 'daily scope is invalid' using errcode = '23514';
  end if;

  perform stock_balances.crate_id
  from public.stock_balances
  where stock_balances.crate_id = any (crate_ids)
  order by stock_balances.crate_id, stock_balances.product_id
  for update;

  snapshot_time := pg_catalog.clock_timestamp();

  insert into public.stock_verifications (
    verification_number,
    godown_id,
    business_date,
    status,
    snapshot_at,
    snapshot_ledger_boundary,
    started_by,
    started_at,
    planned_crate_count,
    daily_scope_kind
  )
  values (
    'DV-' || pg_catalog.to_char(verification_date, 'YYYYMMDD') || '-' || pg_catalog.lpad(pg_catalog.nextval('public.stock_verification_seq')::text, 6, '0'),
    target_godown,
    verification_date,
    'counting',
    snapshot_time,
    'ledger-id-set',
    auth.uid(),
    snapshot_time,
    planned,
    scope_kind
  )
  returning id into created_id;

  insert into public.stock_verification_scopes (verification_id, zone_id, crate_id)
  select created_id, crates.zone_id, crates.id
  from public.crates
  where crates.id = any (crate_ids)
  order by crates.id;

  insert into public.stock_verification_snapshot_entries (verification_id, ledger_id)
  select created_id, stock_ledger.id
  from public.stock_ledger
  where stock_ledger.crate_id = any (crate_ids);

  insert into public.stock_verification_lines (
    verification_id, crate_id, product_id, expected_cases
  )
  select created_id, stock_balances.crate_id, stock_balances.product_id, stock_balances.quantity
  from public.stock_balances
  where stock_balances.crate_id = any (crate_ids)
    and stock_balances.quantity > 0
  order by stock_balances.crate_id, stock_balances.product_id;

  perform app_private.write_audit(
    auth.uid(),
    'start_stock_verification',
    'stock_verifications',
    created_id,
    pg_catalog.jsonb_build_object(
      'verification_id', created_id,
      'godown_id', target_godown,
      'business_date', verification_date,
      'crate_count', pg_catalog.cardinality(crate_ids),
      'planned_crate_count', planned,
      'daily_scope_kind', scope_kind
    )
  );

  return created_id;
exception
  when unique_violation then
    raise exception 'an open verification already exists for this godown' using errcode = '23505';
end;
$$;

-- ---------------------------------------------------------------------------
-- Variance reason during counting / recount (Store Keeper).
-- ---------------------------------------------------------------------------
create or replace function public.set_verification_variance_reason(
  target_line uuid,
  reason_code text,
  reason_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_verifications;
  line public.stock_verification_lines;
  code text;
  note text;
  physical integer;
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

  if header.status not in ('counting', 'recount') then
    raise exception 'verification cannot change status' using errcode = '42501';
  end if;

  if line.counted_cases is null then
    raise exception 'count is missing' using errcode = '23514';
  end if;

  physical := coalesce(line.recount_cases, line.counted_cases);
  if physical = line.expected_cases then
    update public.stock_verification_lines
    set
      variance_reason_code = null,
      variance_reason_note = null
    where stock_verification_lines.id = line.id;
    return;
  end if;

  code := app_private.normalize_variance_reason_code(reason_code);
  if code = 'other' then
    note := app_private.clean_verification_text(reason_note, true);
  else
    note := app_private.clean_verification_text(reason_note, false);
  end if;

  update public.stock_verification_lines
  set
    variance_reason_code = code,
    variance_reason_note = note,
    discrepancy_reason = coalesce(note, replace(code, '_', ' '))
  where stock_verification_lines.id = line.id;

  perform app_private.write_audit(
    auth.uid(),
    'set_verification_variance_reason',
    'stock_verification_lines',
    line.id,
    pg_catalog.jsonb_build_object(
      'verification_id', header.id,
      'reason_code', code
    )
  );
end;
$$;

-- Allow SK to record a recount during counting when first count mismatches,
-- without waiting for a manager request. Manager-requested path unchanged.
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
    discrepancy_status = 'recounted',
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

-- ---------------------------------------------------------------------------
-- Submit: SK may submit; gates for recount, reason, evidence; allow resubmit.
-- ---------------------------------------------------------------------------
create or replace function public.submit_stock_verification(target_verification uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_verifications;
  line record;
  physical integer;
begin
  perform app_private.assert_verification_submitter();
  header := app_private.lock_stock_verification(target_verification);

  if header.status not in ('counting', 'recount') then
    raise exception 'verification cannot change status' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.stock_verification_lines
    where stock_verification_lines.verification_id = header.id
      and stock_verification_lines.counted_cases is null
  ) then
    raise exception 'count is missing' using errcode = '23514';
  end if;

  if header.status = 'recount' and exists (
    select 1
    from public.stock_verification_lines
    where stock_verification_lines.verification_id = header.id
      and stock_verification_lines.recount_requested
      and stock_verification_lines.recount_cases is null
  ) then
    raise exception 'recount is not finished' using errcode = '23514';
  end if;

  for line in
    select *
    from public.stock_verification_lines
    where stock_verification_lines.verification_id = header.id
  loop
    if line.counted_cases is distinct from line.expected_cases
      and line.recount_cases is null
      and header.status = 'counting'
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

  if not exists (
    select 1
    from public.stock_verification_evidence
    where stock_verification_evidence.verification_id = header.id
      and stock_verification_evidence.verified_at is not null
  ) then
    raise exception 'verification evidence is required' using errcode = '23514';
  end if;

  update public.stock_verifications
  set
    status = 'submitted',
    submitted_by = auth.uid(),
    submitted_at = pg_catalog.clock_timestamp(),
    submission_revision = stock_verifications.submission_revision + 1,
    manager_return_note = null,
    returned_by = null,
    returned_at = null
  where stock_verifications.id = header.id;

  perform app_private.write_audit(
    auth.uid(),
    'submit_stock_verification',
    'stock_verifications',
    header.id,
    pg_catalog.jsonb_build_object(
      'verification_id', header.id,
      'submission_revision', header.submission_revision + 1
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Manager return with mandatory remarks + line recount targets.
-- ---------------------------------------------------------------------------
create or replace function public.return_stock_verification(
  target_verification uuid,
  return_note text,
  line_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.stock_verifications;
  note text;
  line_id uuid;
begin
  perform app_private.assert_permission('stock.verify');
  header := app_private.lock_stock_verification(target_verification);

  if header.status not in ('submitted', 'review') then
    raise exception 'verification cannot change status' using errcode = '42501';
  end if;

  note := app_private.clean_verification_text(return_note, true);
  perform app_private.assert_distinct_ids(line_ids, 'line');

  if coalesce(pg_catalog.cardinality(line_ids), 0) = 0 then
    raise exception 'select at least one line to recount' using errcode = '23514';
  end if;

  if exists (
    select 1
    from unnest(line_ids) as requested(id)
    where not exists (
      select 1
      from public.stock_verification_lines
      where stock_verification_lines.id = requested.id
        and stock_verification_lines.verification_id = header.id
    )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  foreach line_id in array line_ids
  loop
    update public.stock_verification_lines
    set
      recount_requested = true,
      discrepancy_status = 'recount_required'
    where stock_verification_lines.id = line_id;
  end loop;

  update public.stock_verifications
  set
    status = 'recount',
    manager_return_note = note,
    returned_by = auth.uid(),
    returned_at = pg_catalog.clock_timestamp(),
    reviewed_by = auth.uid(),
    reviewed_at = pg_catalog.clock_timestamp()
  where stock_verifications.id = header.id;

  perform app_private.write_audit(
    auth.uid(),
    'return_stock_verification',
    'stock_verifications',
    header.id,
    pg_catalog.jsonb_build_object(
      'verification_id', header.id,
      'line_count', pg_catalog.cardinality(line_ids),
      'return_note', note
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Close: deny self-approval when closer submitted the report.
-- ---------------------------------------------------------------------------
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

  -- Separation of duties: submitter cannot close their own report.
  if header.submitted_by is not null and header.submitted_by = auth.uid() then
    raise exception 'self approval is not allowed' using errcode = '42501';
  end if;

  if header.status not in ('submitted', 'recount', 'review') then
    raise exception 'verification cannot change status' using errcode = '42501';
  end if;

  if closure_result not in ('matched', 'variance_recorded', 'correction_requested') then
    raise exception 'closure result does not match the verification' using errcode = '23514';
  end if;

  note := app_private.clean_verification_text(closure_note, true);

  -- Lock order: this verification row, then its zones, then its crates.
  -- Product, crate, and zone deactivation lock the same open verification
  -- rows, ordered by id, before they change is_active or lock a location.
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
      'variance_lines', variance_count
    )
  );
end;
$$;


create or replace function public.list_stock_verifications()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_verification_reader();

  return pg_catalog.jsonb_build_object(
    'verifications', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', stock_verifications.id,
        'verification_number', stock_verifications.verification_number,
        'godown_id', stock_verifications.godown_id,
        'godown_name', branches.name,
        'business_date', stock_verifications.business_date,
        'status', stock_verifications.status,
        'started_by_name', starters.full_name,
        'started_at', stock_verifications.started_at,
        'submitted_by', stock_verifications.submitted_by,
        'submitted_at', stock_verifications.submitted_at,
        'closure_result', stock_verifications.closure_result,
        'planned_crate_count', stock_verifications.planned_crate_count,
        'daily_scope_kind', stock_verifications.daily_scope_kind,
        'manager_return_note', stock_verifications.manager_return_note,
        'submission_revision', stock_verifications.submission_revision,
        'returned_at', stock_verifications.returned_at,
        'crate_count', (
          select count(*)
          from public.stock_verification_scopes
          where stock_verification_scopes.verification_id = stock_verifications.id
        ),
        'line_count', (
          select count(*)
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = stock_verifications.id
        ),
        'counted_count', (
          select count(*)
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = stock_verifications.id
            and stock_verification_lines.counted_cases is not null
        ),
        'discrepancy_count', (
          select count(*)
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = stock_verifications.id
            and (
              (
                stock_verifications.status = 'closed'
                and coalesce(stock_verification_lines.final_variance_cases, 0) <> 0
              )
              or (
                stock_verifications.status <> 'closed'
                and stock_verification_lines.counted_cases is not null
                and coalesce(stock_verification_lines.recount_cases, stock_verification_lines.counted_cases)
                  <> stock_verification_lines.expected_cases
                    + app_private.verification_movement_total(
                      stock_verifications.id,
                      stock_verification_lines.crate_id,
                      stock_verification_lines.product_id
                    )
              )
            )
        ),
        'scope_codes', coalesce((
          select pg_catalog.string_agg(crates.code, ', ' order by crates.code)
          from public.stock_verification_scopes
          join public.crates on crates.id = stock_verification_scopes.crate_id
          where stock_verification_scopes.verification_id = stock_verifications.id
        ), ''),
        'completion_pct', case
          when coalesce(stock_verifications.planned_crate_count, 0) = 0 then null
          else round(
            (
              (
                select count(distinct stock_verification_scopes.crate_id)::numeric
                from public.stock_verification_scopes
                where stock_verification_scopes.verification_id = stock_verifications.id
                  and not exists (
                    select 1
                    from public.stock_verification_lines
                    where stock_verification_lines.verification_id = stock_verifications.id
                      and stock_verification_lines.crate_id = stock_verification_scopes.crate_id
                      and stock_verification_lines.counted_cases is null
                  )
              )
              / stock_verifications.planned_crate_count::numeric
            ) * 100
          , 0)
        end
      ) order by stock_verifications.business_date desc, stock_verifications.started_at desc)
      from public.stock_verifications
      join public.branches on branches.id = stock_verifications.godown_id
      join public.profiles starters on starters.id = stock_verifications.started_by
      where app_private.can_view_stock_verification(stock_verifications.godown_id)
    ), '[]'::jsonb),
    'indicators', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'godown_id', branches.id,
        'godown_name', branches.name,
        'last_verification_date', (
          select max(stock_verifications.business_date)
          from public.stock_verifications
          where stock_verifications.godown_id = branches.id
            and stock_verifications.status = 'closed'
        ),
        'missing_today', not exists (
          select 1
          from public.stock_verifications
          where stock_verifications.godown_id = branches.id
            and stock_verifications.business_date = current_date
        ),
        'open_verification_id', (
          select stock_verifications.id
          from public.stock_verifications
          where stock_verifications.godown_id = branches.id
            and stock_verifications.status <> 'closed'
          limit 1
        )
      ) order by branches.code)
      from public.branches
      where branches.is_active
        and (
          app_private.has_permission('operations.monitor')
          or app_private.can_work_at_branch(branches.id)
        )
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.list_daily_stock_verification_summary(target_date date default current_date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_verification_reader();

  return coalesce((
    select pg_catalog.jsonb_agg(row_payload order by row_payload ->> 'godown_code')
    from (
      select pg_catalog.jsonb_build_object(
        'godown_id', branches.id,
        'godown_code', branches.code,
        'godown_name', branches.name,
        'godown_type', case
          when branches.code ~* '^gd[_-]?7$' or branches.name ~* 'surplus|reserved'
            then 'Surplus / Overflow'
          else 'Operational'
        end,
        'check_date', target_date,
        'verification_id', latest.id,
        'verification_number', latest.verification_number,
        'status', latest.status,
        'closure_result', latest.closure_result,
        'lead_checker', starters.full_name,
        'planned_crates', coalesce(latest.planned_crate_count, 0),
        'checked_crates', coalesce((
          select count(distinct stock_verification_scopes.crate_id)
          from public.stock_verification_scopes
          where stock_verification_scopes.verification_id = latest.id
            and not exists (
              select 1
              from public.stock_verification_lines
              where stock_verification_lines.verification_id = latest.id
                and stock_verification_lines.crate_id = stock_verification_scopes.crate_id
                and stock_verification_lines.counted_cases is null
            )
        ), 0),
        'completion_pct', case
          when coalesce(latest.planned_crate_count, 0) = 0 then 0
          else round(
            (
              coalesce((
                select count(distinct stock_verification_scopes.crate_id)::numeric
                from public.stock_verification_scopes
                where stock_verification_scopes.verification_id = latest.id
                  and not exists (
                    select 1
                    from public.stock_verification_lines
                    where stock_verification_lines.verification_id = latest.id
                      and stock_verification_lines.crate_id = stock_verification_scopes.crate_id
                      and stock_verification_lines.counted_cases is null
                  )
              ), 0)
              / latest.planned_crate_count::numeric
            ) * 100
          , 0)
        end,
        'system_cases', coalesce((
          select sum(stock_verification_lines.expected_cases)
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = latest.id
        ), 0),
        'physical_cases', coalesce((
          select sum(stock_verification_lines.counted_cases)
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = latest.id
        ), 0),
        'final_confirmed_cases', coalesce((
          select sum(coalesce(stock_verification_lines.recount_cases, stock_verification_lines.counted_cases))
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = latest.id
        ), 0),
        'short_cases', coalesce((
          select sum(greatest(stock_verification_lines.expected_cases - stock_verification_lines.counted_cases, 0))
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = latest.id
            and stock_verification_lines.counted_cases is not null
        ), 0),
        'excess_cases', coalesce((
          select sum(greatest(stock_verification_lines.counted_cases - stock_verification_lines.expected_cases, 0))
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = latest.id
            and stock_verification_lines.counted_cases is not null
        ), 0),
        'variance_lines', coalesce((
          select count(*)
          from public.stock_verification_lines
          where stock_verification_lines.verification_id = latest.id
            and stock_verification_lines.counted_cases is not null
            and stock_verification_lines.counted_cases is distinct from stock_verification_lines.expected_cases
        ), 0),
        'pending_review', case when latest.status in ('submitted', 'review') then 1 else 0 end,
        'day_status', case
          when latest.id is null then 'Not Started'
          when latest.status = 'counting' then 'Counting'
          when latest.status = 'recount' then 'Recount Requested'
          when latest.status = 'submitted' then 'Pending Review'
          when latest.status = 'review' then 'Pending Review'
          when latest.status = 'closed' and latest.closure_result = 'matched' then
            case
              when coalesce(latest.planned_crate_count, 0) >
                (
                  select count(*) from public.stock_verification_scopes
                  where stock_verification_scopes.verification_id = latest.id
                )
              then 'Incomplete'
              else 'Verified'
            end
          when latest.status = 'closed' and latest.closure_result = 'variance_recorded' then 'Variance Recorded'
          when latest.status = 'closed' and latest.closure_result = 'correction_requested' then 'Adjustment Pending'
          else coalesce(latest.status, 'Not Started')
        end,
        'approved_adjustments', coalesce((
          select count(*)
          from public.stock_adjustment_requests
          where stock_adjustment_requests.verification_id = latest.id
            and stock_adjustment_requests.status in ('approved', 'posted')
        ), 0),
        'rejected_adjustments', coalesce((
          select count(*)
          from public.stock_adjustment_requests
          where stock_adjustment_requests.verification_id = latest.id
            and stock_adjustment_requests.status = 'rejected'
        ), 0),
        'correction_ready', coalesce((
          select count(*)
          from public.stock_adjustment_requests
          where stock_adjustment_requests.verification_id = latest.id
            and stock_adjustment_requests.status = 'approved'
        ), 0)
      ) as row_payload
      from public.branches
      left join lateral (
        select stock_verifications.*
        from public.stock_verifications
        where stock_verifications.godown_id = branches.id
          and stock_verifications.business_date = target_date
        order by stock_verifications.started_at desc
        limit 1
      ) latest on true
      left join public.profiles starters on starters.id = latest.started_by
      where branches.is_active
        and (
          app_private.has_permission('operations.monitor')
          or app_private.can_work_at_branch(branches.id)
        )
    ) rows
  ), '[]'::jsonb);
end;
$$;

-- Extend get payload fields via stock_verification_payload if present.
-- Rebuild thin wrappers that read header columns already selected with *.

revoke all on function public.set_verification_variance_reason(uuid, text, text) from public, anon, service_role;
revoke all on function public.return_stock_verification(uuid, text, uuid[]) from public, anon, service_role;
revoke all on function public.list_daily_stock_verification_summary(date) from public, anon, service_role;

grant execute on function public.set_verification_variance_reason(uuid, text, text) to authenticated;
grant execute on function public.return_stock_verification(uuid, text, uuid[]) to authenticated;
grant execute on function public.list_daily_stock_verification_summary(date) to authenticated;

comment on function public.return_stock_verification(uuid, text, uuid[]) is
  'Godown Manager returns a submitted daily count with mandatory remarks and recount line targets. Does not change inventory.';

comment on function public.list_daily_stock_verification_summary(date) is
  'Management KPI summary by godown for a check date. Read-only; no stock posting.';

comment on function public.set_verification_variance_reason(uuid, text, text) is
  'Store Keeper / counter records a structured workbook variance reason before submit.';

-- Enrich detail payload with M8.2 fields without rewriting the full payload builder.
create or replace function public.get_stock_verification(target_verification uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  payload jsonb;
  header public.stock_verifications;
begin
  payload := app_private.stock_verification_payload(target_verification);

  select *
  into header
  from public.stock_verifications
  where stock_verifications.id = target_verification;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  payload := pg_catalog.jsonb_set(
    payload,
    '{verification}',
    (payload -> 'verification') || pg_catalog.jsonb_build_object(
      'planned_crate_count', header.planned_crate_count,
      'daily_scope_kind', header.daily_scope_kind,
      'manager_return_note', header.manager_return_note,
      'submission_revision', header.submission_revision,
      'returned_by', header.returned_by,
      'returned_at', header.returned_at,
      'returned_by_name', (
        select profiles.full_name from public.profiles where profiles.id = header.returned_by
      )
    )
  );

  payload := pg_catalog.jsonb_set(
    payload,
    '{lines}',
    coalesce((
      select pg_catalog.jsonb_agg(
        line_obj || pg_catalog.jsonb_build_object(
          'variance_reason_code', stock_verification_lines.variance_reason_code,
          'variance_reason_note', stock_verification_lines.variance_reason_note
        )
        order by line_obj ->> 'zone_code', line_obj ->> 'crate_code', line_obj ->> 'sku'
      )
      from pg_catalog.jsonb_array_elements(payload -> 'lines') as line_obj
      join public.stock_verification_lines
        on stock_verification_lines.id = (line_obj ->> 'id')::uuid
    ), '[]'::jsonb)
  );

  return payload;
end;
$$;

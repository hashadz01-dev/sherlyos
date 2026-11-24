-- Archived copy of an already-applied development-cloud migration statement.
-- Do not move this file into supabase/migrations and do not apply it again.
-- Cloud version: 20261124132700 (local source: 20261124190000_sales_commission_return_clawback.sql)
-- Shop-return negative commission: claw back commission for returned cases
-- when a shop_return damage report is verified, then clear that debt from
-- later sale credits (FIFO) before the remainder is payable.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.sales_commission_clawbacks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.sales_commission_plans (id) on delete restrict,
  salesperson_id uuid not null references public.profiles (id) on delete restrict,
  damage_report_id uuid not null references public.damage_reports (id) on delete restrict,
  shop_id uuid references public.shops (id) on delete set null,
  returned_value numeric(14, 2) not null,
  clawback_amount numeric(14, 2) not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_clawbacks_amounts_check check (
    returned_value >= 0 and clawback_amount > 0
  ),
  -- One clawback header per report + salesperson (split if multi-seller shop).
  constraint sales_commission_clawbacks_report_salesperson_uidx
    unique (damage_report_id, salesperson_id)
);

create index if not exists sales_commission_clawbacks_plan_idx
  on public.sales_commission_clawbacks (plan_id, created_at);

create index if not exists sales_commission_clawbacks_salesperson_idx
  on public.sales_commission_clawbacks (salesperson_id, created_at);

comment on table public.sales_commission_clawbacks is
  'Commission clawed back after verified shop-return damage. Cleared by later sale credits.';

create table if not exists public.sales_commission_clawback_lines (
  id uuid primary key default gen_random_uuid(),
  clawback_id uuid not null
    references public.sales_commission_clawbacks (id) on delete cascade,
  damage_report_line_id uuid not null
    references public.damage_report_lines (id) on delete restrict,
  product_id uuid not null references public.products (id) on delete restrict,
  invoice_note_id uuid not null references public.invoice_notes (id) on delete restrict,
  invoice_note_line_id uuid not null
    references public.invoice_note_lines (id) on delete restrict,
  credit_ledger_id uuid not null
    references public.sales_commission_ledger (id) on delete restrict,
  quantity_cases integer not null,
  unit_value numeric(14, 4) not null,
  line_value numeric(14, 2) not null,
  rate_pct_applied numeric(5, 2) not null,
  commission_amount numeric(14, 2) not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_clawback_lines_qty_check check (quantity_cases >= 1),
  constraint sales_commission_clawback_lines_amounts_check check (
    unit_value >= 0
    and line_value >= 0
    and commission_amount >= 0
    and rate_pct_applied >= 0
    and rate_pct_applied <= 100
  )
);

create index if not exists sales_commission_clawback_lines_invoice_line_idx
  on public.sales_commission_clawback_lines (invoice_note_line_id);

comment on table public.sales_commission_clawback_lines is
  'FIFO allocation of returned cases against credited invoice lines.';

create table if not exists public.sales_commission_clearings (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.sales_commission_plans (id) on delete restrict,
  salesperson_id uuid not null references public.profiles (id) on delete restrict,
  clawback_id uuid not null
    references public.sales_commission_clawbacks (id) on delete restrict,
  credit_ledger_id uuid not null
    references public.sales_commission_ledger (id) on delete restrict,
  amount numeric(14, 2) not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_clearings_amount_check check (amount > 0),
  constraint sales_commission_clearings_credit_clawback_uidx
    unique (credit_ledger_id, clawback_id)
);

create index if not exists sales_commission_clearings_plan_idx
  on public.sales_commission_clearings (plan_id, created_at);

create index if not exists sales_commission_clearings_clawback_idx
  on public.sales_commission_clearings (clawback_id);

comment on table public.sales_commission_clearings is
  'New sale credits applied FIFO against outstanding shop-return clawbacks.';

alter table public.sales_commission_clawbacks enable row level security;
alter table public.sales_commission_clawback_lines enable row level security;
alter table public.sales_commission_clearings enable row level security;

create policy sales_commission_clawbacks_select
  on public.sales_commission_clawbacks
  for select
  to authenticated
  using (app_private.sales_commission_can_view(salesperson_id));

create policy sales_commission_clawback_lines_select
  on public.sales_commission_clawback_lines
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.sales_commission_clawbacks
      where sales_commission_clawbacks.id = sales_commission_clawback_lines.clawback_id
        and app_private.sales_commission_can_view(
          sales_commission_clawbacks.salesperson_id
        )
    )
  );

create policy sales_commission_clearings_select
  on public.sales_commission_clearings
  for select
  to authenticated
  using (app_private.sales_commission_can_view(salesperson_id));

-- ---------------------------------------------------------------------------
-- Clear outstanding clawbacks from a fresh credit (FIFO).
-- ---------------------------------------------------------------------------

create or replace function app_private.apply_sales_commission_clearing(
  p_plan_id uuid,
  p_salesperson_id uuid,
  p_credit_ledger_id uuid,
  p_commission_amount numeric
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  remaining numeric(14, 2) := greatest(coalesce(p_commission_amount, 0), 0);
  claw public.sales_commission_clawbacks;
  already_cleared numeric(14, 2);
  outstanding numeric(14, 2);
  take numeric(14, 2);
begin
  if remaining <= 0 or p_plan_id is null or p_credit_ledger_id is null then
    return 0;
  end if;

  for claw in
    select *
    from public.sales_commission_clawbacks
    where sales_commission_clawbacks.plan_id = p_plan_id
      and sales_commission_clawbacks.salesperson_id = p_salesperson_id
    order by sales_commission_clawbacks.created_at asc, sales_commission_clawbacks.id asc
    for update
  loop
    exit when remaining <= 0;

    select coalesce(sum(sales_commission_clearings.amount), 0)
    into already_cleared
    from public.sales_commission_clearings
    where sales_commission_clearings.clawback_id = claw.id;

    outstanding := claw.clawback_amount - already_cleared;
    if outstanding <= 0 then
      continue;
    end if;

    take := least(remaining, outstanding);
    insert into public.sales_commission_clearings (
      plan_id,
      salesperson_id,
      clawback_id,
      credit_ledger_id,
      amount
    )
    values (
      p_plan_id,
      p_salesperson_id,
      claw.id,
      p_credit_ledger_id,
      take
    )
    on conflict (credit_ledger_id, clawback_id) do nothing;

    remaining := remaining - take;
  end loop;

  return greatest(coalesce(p_commission_amount, 0) - remaining, 0);
end;
$$;

revoke all on function app_private.apply_sales_commission_clearing(
  uuid, uuid, uuid, numeric
) from public, anon, authenticated, service_role;

comment on function app_private.apply_sales_commission_clearing(uuid, uuid, uuid, numeric) is
  'Applies a new commission credit against outstanding clawbacks FIFO. Returns amount cleared.';

-- ---------------------------------------------------------------------------
-- Clawback after verified shop-return (idempotent per report + salesperson).
-- ---------------------------------------------------------------------------

create or replace function app_private.clawback_sales_commission_for_shop_return(
  p_damage_report_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  report public.damage_reports;
  dline public.damage_report_lines;
  remaining integer;
  sold record;
  already_cases integer;
  available integer;
  take_cases integer;
  unit_value numeric(14, 4);
  line_value numeric(14, 2);
  piece_commission numeric(14, 2);
  claw_id uuid;
begin
  if p_damage_report_id is null then
    return;
  end if;

  select * into report
  from public.damage_reports
  where damage_reports.id = p_damage_report_id;

  if report.id is null
    or report.scenario is distinct from 'shop_return'
    or report.status is distinct from 'verified'
    or report.shop_id is null
  then
    return;
  end if;

  -- Idempotent: one successful pass owns all clawbacks for this report.
  if exists (
    select 1
    from public.sales_commission_clawbacks
    where sales_commission_clawbacks.damage_report_id = report.id
  ) then
    return;
  end if;

  for dline in
    select *
    from public.damage_report_lines
    where damage_report_lines.damage_report_id = report.id
    order by damage_report_lines.sort_order, damage_report_lines.id
  loop
    remaining := dline.quantity_cases;

    -- FIFO across credited invoice lines for this shop + product.
    for sold in
      select
        invoice_note_lines.id as invoice_note_line_id,
        invoice_note_lines.invoice_note_id,
        invoice_note_lines.shipped_cases,
        invoice_note_lines.line_amount,
        ledger.id as credit_ledger_id,
        ledger.plan_id,
        ledger.salesperson_id,
        ledger.rate_pct_applied,
        ledger.delivered_at,
        ledger.credited_at
      from public.invoice_note_lines
      join public.invoice_notes
        on invoice_notes.id = invoice_note_lines.invoice_note_id
      join public.sales_commission_ledger as ledger
        on ledger.invoice_note_id = invoice_notes.id
      where invoice_notes.shop_id = report.shop_id
        and invoice_notes.status = 'reviewed'
        and invoice_note_lines.product_id = dline.product_id
        and invoice_note_lines.shipped_cases > 0
      order by ledger.delivered_at asc, ledger.credited_at asc, invoice_note_lines.id asc
    loop
      exit when remaining < 1;

      select coalesce(sum(sales_commission_clawback_lines.quantity_cases), 0)
      into already_cases
      from public.sales_commission_clawback_lines
      where sales_commission_clawback_lines.invoice_note_line_id = sold.invoice_note_line_id;

      available := sold.shipped_cases - already_cases;
      if available < 1 then
        continue;
      end if;

      take_cases := least(remaining, available);
      unit_value := round(sold.line_amount / sold.shipped_cases::numeric, 4);
      line_value := round(unit_value * take_cases, 2);
      piece_commission := round(line_value * sold.rate_pct_applied / 100.0, 2);

      if piece_commission <= 0 then
        remaining := remaining - take_cases;
        continue;
      end if;

      -- Header per salesperson on this report (created on first piece, then accumulated).
      select sales_commission_clawbacks.id
      into claw_id
      from public.sales_commission_clawbacks
      where sales_commission_clawbacks.damage_report_id = report.id
        and sales_commission_clawbacks.salesperson_id = sold.salesperson_id;

      if claw_id is null then
        insert into public.sales_commission_clawbacks (
          plan_id,
          salesperson_id,
          damage_report_id,
          shop_id,
          returned_value,
          clawback_amount
        )
        values (
          sold.plan_id,
          sold.salesperson_id,
          report.id,
          report.shop_id,
          line_value,
          piece_commission
        )
        returning id into claw_id;
      else
        update public.sales_commission_clawbacks
        set
          returned_value = sales_commission_clawbacks.returned_value + line_value,
          clawback_amount = sales_commission_clawbacks.clawback_amount + piece_commission
        where sales_commission_clawbacks.id = claw_id;
      end if;

      insert into public.sales_commission_clawback_lines (
        clawback_id,
        damage_report_line_id,
        product_id,
        invoice_note_id,
        invoice_note_line_id,
        credit_ledger_id,
        quantity_cases,
        unit_value,
        line_value,
        rate_pct_applied,
        commission_amount
      )
      values (
        claw_id,
        dline.id,
        dline.product_id,
        sold.invoice_note_id,
        sold.invoice_note_line_id,
        sold.credit_ledger_id,
        take_cases,
        unit_value,
        line_value,
        sold.rate_pct_applied,
        piece_commission
      );

      remaining := remaining - take_cases;
    end loop;
  end loop;
end;
$$;

revoke all on function app_private.clawback_sales_commission_for_shop_return(uuid)
  from public, anon, authenticated, service_role;

comment on function app_private.clawback_sales_commission_for_shop_return(uuid) is
  'After verified shop-return, claw commission for returned cases against FIFO credited invoice lines.';

-- ---------------------------------------------------------------------------
-- Accrue: credit then clear outstanding clawbacks from the new credit.
-- ---------------------------------------------------------------------------

create or replace function app_private.accrue_sales_commission_for_invoice(
  p_invoice_note_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  note public.invoice_notes;
  dispatch public.stock_dispatch_requests;
  ord public.orders;
  plan_row public.sales_commission_plans;
  progress_before numeric(14, 2);
  rate_pct numeric(5, 2);
  commission numeric(14, 2);
  delivered_day date;
  ledger_id uuid;
begin
  if p_invoice_note_id is null then
    return;
  end if;

  if exists (
    select 1
    from public.sales_commission_ledger
    where sales_commission_ledger.invoice_note_id = p_invoice_note_id
  ) then
    return;
  end if;

  select * into note
  from public.invoice_notes
  where invoice_notes.id = p_invoice_note_id;

  if note.id is null or note.status is distinct from 'reviewed' then
    return;
  end if;

  if note.grand_total is null or note.grand_total <= 0 then
    return;
  end if;

  select * into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = note.dispatch_id;

  if dispatch.id is null
    or dispatch.status is distinct from 'delivered'
    or dispatch.delivered_at is null
  then
    return;
  end if;

  select * into ord
  from public.orders
  where orders.id = note.order_id;

  if ord.id is null or ord.created_by is null then
    return;
  end if;

  delivered_day := (dispatch.delivered_at at time zone 'Asia/Kolkata')::date;

  select * into plan_row
  from public.sales_commission_plans as plans
  where plans.salesperson_id = ord.created_by
    and plans.status = 'active'
    and plans.period_start <= delivered_day
    and plans.period_end >= delivered_day
  order by plans.period_start desc
  limit 1
  for update;

  if plan_row.id is null then
    return;
  end if;

  select coalesce(sum(ledger.invoice_amount), 0)
  into progress_before
  from public.sales_commission_ledger as ledger
  where ledger.plan_id = plan_row.id;

  if progress_before >= plan_row.target_amount then
    rate_pct := plan_row.revised_rate_pct;
  else
    rate_pct := plan_row.base_rate_pct;
  end if;

  commission := round(note.grand_total * rate_pct / 100.0, 2);

  insert into public.sales_commission_ledger (
    plan_id,
    salesperson_id,
    order_id,
    dispatch_id,
    invoice_note_id,
    invoice_amount,
    rate_pct_applied,
    commission_amount,
    progress_before,
    progress_after,
    delivered_at
  )
  values (
    plan_row.id,
    ord.created_by,
    note.order_id,
    note.dispatch_id,
    note.id,
    note.grand_total,
    rate_pct,
    commission,
    progress_before,
    progress_before + note.grand_total,
    dispatch.delivered_at
  )
  on conflict (invoice_note_id) do nothing
  returning id into ledger_id;

  -- Conflict no-op leaves ledger_id null; only clear when we just credited.
  if ledger_id is not null and commission > 0 then
    perform app_private.apply_sales_commission_clearing(
      plan_row.id,
      ord.created_by,
      ledger_id,
      commission
    );
  end if;
end;
$$;

revoke all on function app_private.accrue_sales_commission_for_invoice(uuid)
  from public, anon, authenticated, service_role;

comment on function app_private.accrue_sales_commission_for_invoice(uuid) is
  'Credit commission when invoice is reviewed and dispatch delivered. Clears clawbacks from the new credit. Idempotent.';

-- ---------------------------------------------------------------------------
-- Progress payload includes negative commission + payable.
-- ---------------------------------------------------------------------------

create or replace function public.get_sales_commission_progress(
  p_plan_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  plan_row public.sales_commission_plans;
  delivered_sum numeric(14, 2);
  commission_sum numeric(14, 2);
  clawback_sum numeric(14, 2);
  cleared_sum numeric(14, 2);
  negative_outstanding numeric(14, 2);
  payable_sum numeric(14, 2);
  ledger_count integer;
  rate_in_force numeric(5, 2);
  pct_to_target numeric(8, 2);
  salesperson_name text;
begin
  select * into plan_row
  from public.sales_commission_plans
  where sales_commission_plans.id = p_plan_id;

  if plan_row.id is null then
    raise exception 'plan not found' using errcode = 'P0002';
  end if;

  if not app_private.sales_commission_can_view(plan_row.salesperson_id) then
    raise exception 'not authorized to view this commission plan' using errcode = '42501';
  end if;

  select coalesce(profiles.full_name, 'Salesperson')
  into salesperson_name
  from public.profiles
  where profiles.id = plan_row.salesperson_id;

  select
    coalesce(sum(ledger.invoice_amount), 0),
    coalesce(sum(ledger.commission_amount), 0),
    count(*)::integer
  into delivered_sum, commission_sum, ledger_count
  from public.sales_commission_ledger as ledger
  where ledger.plan_id = plan_row.id;

  select coalesce(sum(sales_commission_clawbacks.clawback_amount), 0)
  into clawback_sum
  from public.sales_commission_clawbacks
  where sales_commission_clawbacks.plan_id = plan_row.id;

  select coalesce(sum(sales_commission_clearings.amount), 0)
  into cleared_sum
  from public.sales_commission_clearings
  where sales_commission_clearings.plan_id = plan_row.id;

  negative_outstanding := greatest(clawback_sum - cleared_sum, 0);
  -- Payable is gross earned minus all clawbacks (clearings are the mechanism).
  payable_sum := greatest(commission_sum - clawback_sum, 0);

  if delivered_sum >= plan_row.target_amount then
    rate_in_force := plan_row.revised_rate_pct;
  else
    rate_in_force := plan_row.base_rate_pct;
  end if;

  pct_to_target := case
    when plan_row.target_amount > 0
      then round(least(delivered_sum / plan_row.target_amount * 100.0, 9999), 2)
    else 0
  end;

  return jsonb_build_object(
    'plan', jsonb_build_object(
      'id', plan_row.id,
      'salesperson_id', plan_row.salesperson_id,
      'salesperson_name', salesperson_name,
      'period_start', plan_row.period_start,
      'period_end', plan_row.period_end,
      'target_amount', plan_row.target_amount,
      'base_rate_pct', plan_row.base_rate_pct,
      'revised_rate_pct', plan_row.revised_rate_pct,
      'status', plan_row.status,
      'created_at', plan_row.created_at,
      'updated_at', plan_row.updated_at
    ),
    'progress', jsonb_build_object(
      'delivered_invoice_sum', delivered_sum,
      'commission_earned', commission_sum,
      'negative_commission', negative_outstanding,
      'commission_cleared', cleared_sum,
      'commission_payable', payable_sum,
      'ledger_count', ledger_count,
      'pct_to_target', pct_to_target,
      'rate_in_force_pct', rate_in_force,
      'target_attained', delivered_sum >= plan_row.target_amount
    ),
    'ledger', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', ledger.id,
          'order_id', ledger.order_id,
          'dispatch_id', ledger.dispatch_id,
          'invoice_note_id', ledger.invoice_note_id,
          'invoice_amount', ledger.invoice_amount,
          'rate_pct_applied', ledger.rate_pct_applied,
          'commission_amount', ledger.commission_amount,
          'progress_before', ledger.progress_before,
          'progress_after', ledger.progress_after,
          'delivered_at', ledger.delivered_at,
          'credited_at', ledger.credited_at
        )
        order by ledger.delivered_at desc, ledger.credited_at desc
      )
      from public.sales_commission_ledger as ledger
      where ledger.plan_id = plan_row.id
    ), '[]'::jsonb),
    'clawbacks', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', claw.id,
          'damage_report_id', claw.damage_report_id,
          'returned_value', claw.returned_value,
          'clawback_amount', claw.clawback_amount,
          'created_at', claw.created_at
        )
        order by claw.created_at desc
      )
      from public.sales_commission_clawbacks as claw
      where claw.plan_id = plan_row.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_sales_commission_progress(uuid)
  from public, anon, service_role;
grant execute on function public.get_sales_commission_progress(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Hook: verified shop-return posts clawback.
-- ---------------------------------------------------------------------------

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
  perform app_private.assert_permission('damage.verify');
  selected := app_private.lock_damage_report(target_report);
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
  'Independent verification. Shop-return posts quarantine intake and commission clawback after custody. Reporter cannot self-verify.';

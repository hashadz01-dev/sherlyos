-- Archived copy of an already-applied development-cloud migration statement.
-- Do not move this file into supabase/migrations and do not apply it again.
-- Cloud version: 20261124134000 (local source: 20261124200000_sales_commission_product_targets.sql)
-- Per-product commission targets: each product has its own INR target,
-- base %, and revised %. Accrual and progress are product-scoped; plan-level
-- target_amount is kept as the sum of product targets for list summaries.

-- ---------------------------------------------------------------------------
-- Plan product lines
-- ---------------------------------------------------------------------------

create table if not exists public.sales_commission_plan_products (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.sales_commission_plans (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  target_amount numeric(14, 2) not null,
  base_rate_pct numeric(5, 2) not null,
  revised_rate_pct numeric(5, 2) not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_plan_products_plan_product_uidx unique (plan_id, product_id),
  constraint sales_commission_plan_products_target_check check (target_amount > 0),
  constraint sales_commission_plan_products_base_rate_check
    check (base_rate_pct >= 0 and base_rate_pct <= 100),
  constraint sales_commission_plan_products_revised_rate_check
    check (revised_rate_pct >= 0 and revised_rate_pct <= 100)
);

create index if not exists sales_commission_plan_products_plan_idx
  on public.sales_commission_plan_products (plan_id, sort_order, product_id);

comment on table public.sales_commission_plan_products is
  'Per-product INR sales target with base/revised commission rates for a plan period.';

alter table public.sales_commission_plan_products enable row level security;

create policy sales_commission_plan_products_select
  on public.sales_commission_plan_products
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.sales_commission_plans
      where sales_commission_plans.id = sales_commission_plan_products.plan_id
        and app_private.sales_commission_can_view(sales_commission_plans.salesperson_id)
    )
  );

-- Per-product credit detail under an invoice ledger header.
create table if not exists public.sales_commission_ledger_lines (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null
    references public.sales_commission_ledger (id) on delete cascade,
  plan_id uuid not null references public.sales_commission_plans (id) on delete restrict,
  product_id uuid not null references public.products (id) on delete restrict,
  invoice_note_line_id uuid
    references public.invoice_note_lines (id) on delete set null,
  line_amount numeric(14, 2) not null,
  rate_pct_applied numeric(5, 2) not null,
  commission_amount numeric(14, 2) not null,
  progress_before numeric(14, 2) not null,
  progress_after numeric(14, 2) not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_ledger_lines_amounts_check check (
    line_amount > 0
    and commission_amount >= 0
    and rate_pct_applied >= 0
    and rate_pct_applied <= 100
    and progress_after >= progress_before
  ),
  constraint sales_commission_ledger_lines_ledger_product_uidx unique (ledger_id, product_id)
);

create index if not exists sales_commission_ledger_lines_plan_product_idx
  on public.sales_commission_ledger_lines (plan_id, product_id, created_at);

comment on table public.sales_commission_ledger_lines is
  'Product-scoped commission credit for a reviewed invoice. Rate follows that product target.';

alter table public.sales_commission_ledger_lines enable row level security;

create policy sales_commission_ledger_lines_select
  on public.sales_commission_ledger_lines
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.sales_commission_ledger
      where sales_commission_ledger.id = sales_commission_ledger_lines.ledger_id
        and app_private.sales_commission_can_view(sales_commission_ledger.salesperson_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Accrue: per-product rates against each product's progress.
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
  delivered_day date;
  ledger_id uuid;
  inv_line record;
  product_target public.sales_commission_plan_products;
  progress_before numeric(14, 2);
  rate_pct numeric(5, 2);
  line_commission numeric(14, 2);
  total_invoice numeric(14, 2) := 0;
  total_commission numeric(14, 2) := 0;
  header_progress_before numeric(14, 2);
  line_count integer := 0;
  weighted_rate numeric(14, 4) := 0;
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

  -- Need at least one plan product; otherwise legacy plan-level accrual is retired.
  if not exists (
    select 1
    from public.sales_commission_plan_products
    where sales_commission_plan_products.plan_id = plan_row.id
  ) then
    return;
  end if;

  select coalesce(sum(ledger.invoice_amount), 0)
  into header_progress_before
  from public.sales_commission_ledger as ledger
  where ledger.plan_id = plan_row.id;

  -- Temporary header so line FKs can attach; amounts rewritten after lines.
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
    0.01,
    0,
    0,
    header_progress_before,
    header_progress_before,
    dispatch.delivered_at
  )
  on conflict (invoice_note_id) do nothing
  returning id into ledger_id;

  if ledger_id is null then
    return;
  end if;

  -- One ledger line per product (invoice lines for the same SKU are summed).
  for inv_line in
    select
      invoice_note_lines.product_id,
      sum(invoice_note_lines.line_amount)::numeric(14, 2) as line_amount,
      min(invoice_note_lines.id) as invoice_note_line_id
    from public.invoice_note_lines
    where invoice_note_lines.invoice_note_id = note.id
      and invoice_note_lines.line_amount > 0
    group by invoice_note_lines.product_id
    order by min(invoice_note_lines.line_no), invoice_note_lines.product_id
  loop
    select * into product_target
    from public.sales_commission_plan_products
    where sales_commission_plan_products.plan_id = plan_row.id
      and sales_commission_plan_products.product_id = inv_line.product_id;

    if product_target.id is null then
      continue;
    end if;

    select coalesce(sum(sales_commission_ledger_lines.line_amount), 0)
    into progress_before
    from public.sales_commission_ledger_lines
    where sales_commission_ledger_lines.plan_id = plan_row.id
      and sales_commission_ledger_lines.product_id = inv_line.product_id
      and sales_commission_ledger_lines.ledger_id is distinct from ledger_id;

    if progress_before >= product_target.target_amount then
      rate_pct := product_target.revised_rate_pct;
    else
      rate_pct := product_target.base_rate_pct;
    end if;

    line_commission := round(inv_line.line_amount * rate_pct / 100.0, 2);

    insert into public.sales_commission_ledger_lines (
      ledger_id,
      plan_id,
      product_id,
      invoice_note_line_id,
      line_amount,
      rate_pct_applied,
      commission_amount,
      progress_before,
      progress_after
    )
    values (
      ledger_id,
      plan_row.id,
      inv_line.product_id,
      inv_line.invoice_note_line_id,
      inv_line.line_amount,
      rate_pct,
      line_commission,
      progress_before,
      progress_before + inv_line.line_amount
    );

    total_invoice := total_invoice + inv_line.line_amount;
    total_commission := total_commission + line_commission;
    line_count := line_count + 1;
    weighted_rate := weighted_rate + (rate_pct * inv_line.line_amount);
  end loop;

  if line_count < 1 or total_invoice <= 0 then
    delete from public.sales_commission_ledger
    where sales_commission_ledger.id = ledger_id;
    return;
  end if;

  update public.sales_commission_ledger
  set
    invoice_amount = total_invoice,
    commission_amount = total_commission,
    rate_pct_applied = round(weighted_rate / total_invoice, 2),
    progress_before = header_progress_before,
    progress_after = header_progress_before + total_invoice
  where sales_commission_ledger.id = ledger_id;

  if total_commission > 0 then
    perform app_private.apply_sales_commission_clearing(
      plan_row.id,
      ord.created_by,
      ledger_id,
      total_commission
    );
  end if;
end;
$$;

revoke all on function app_private.accrue_sales_commission_for_invoice(uuid)
  from public, anon, authenticated, service_role;

comment on function app_private.accrue_sales_commission_for_invoice(uuid) is
  'Credits commission per plan product using that product base/revised rate. Clears clawbacks. Idempotent.';

-- ---------------------------------------------------------------------------
-- Clawback: use product ledger-line rate when present.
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
  rate_pct numeric(5, 2);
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

    for sold in
      select
        invoice_note_lines.id as invoice_note_line_id,
        invoice_note_lines.invoice_note_id,
        invoice_note_lines.shipped_cases,
        invoice_note_lines.line_amount,
        ledger.id as credit_ledger_id,
        ledger.plan_id,
        ledger.salesperson_id,
        coalesce(ledger_lines.rate_pct_applied, ledger.rate_pct_applied) as rate_pct_applied,
        ledger.delivered_at,
        ledger.credited_at
      from public.invoice_note_lines
      join public.invoice_notes
        on invoice_notes.id = invoice_note_lines.invoice_note_id
      join public.sales_commission_ledger as ledger
        on ledger.invoice_note_id = invoice_notes.id
      left join public.sales_commission_ledger_lines as ledger_lines
        on ledger_lines.ledger_id = ledger.id
        and ledger_lines.product_id = invoice_note_lines.product_id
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
      rate_pct := sold.rate_pct_applied;
      piece_commission := round(line_value * rate_pct / 100.0, 2);

      if piece_commission <= 0 then
        remaining := remaining - take_cases;
        continue;
      end if;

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
        rate_pct,
        piece_commission
      );

      remaining := remaining - take_cases;
    end loop;
  end loop;
end;
$$;

revoke all on function app_private.clawback_sales_commission_for_shop_return(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Progress payload with product targets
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
  pct_to_target numeric(8, 2);
  salesperson_name text;
  product_target_sum numeric(14, 2);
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

  select coalesce(sum(pp.target_amount), 0)
  into product_target_sum
  from public.sales_commission_plan_products as pp
  where pp.plan_id = plan_row.id;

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
  payable_sum := greatest(commission_sum - clawback_sum, 0);

  pct_to_target := case
    when product_target_sum > 0
      then round(least(delivered_sum / product_target_sum * 100.0, 9999), 2)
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
      'target_amount', case
        when product_target_sum > 0 then product_target_sum
        else plan_row.target_amount
      end,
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
      'rate_in_force_pct', null,
      'target_attained', case
        when product_target_sum > 0 then delivered_sum >= product_target_sum
        else delivered_sum >= plan_row.target_amount
      end
    ),
    'products', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', pp.id,
          'product_id', pp.product_id,
          'product_sku', products.sku,
          'product_name', products.name,
          'target_amount', pp.target_amount,
          'base_rate_pct', pp.base_rate_pct,
          'revised_rate_pct', pp.revised_rate_pct,
          'delivered_amount', coalesce(grain.delivered_amount, 0),
          'commission_earned', coalesce(grain.commission_earned, 0),
          'pct_to_target', case
            when pp.target_amount > 0
              then round(
                least(coalesce(grain.delivered_amount, 0) / pp.target_amount * 100.0, 9999),
                2
              )
            else 0
          end,
          'rate_in_force_pct', case
            when coalesce(grain.delivered_amount, 0) >= pp.target_amount
              then pp.revised_rate_pct
            else pp.base_rate_pct
          end,
          'target_attained', coalesce(grain.delivered_amount, 0) >= pp.target_amount,
          'sort_order', pp.sort_order
        )
        order by pp.sort_order, products.sku
      )
      from public.sales_commission_plan_products as pp
      join public.products on products.id = pp.product_id
      left join lateral (
        select
          coalesce(sum(ll.line_amount), 0) as delivered_amount,
          coalesce(sum(ll.commission_amount), 0) as commission_earned
        from public.sales_commission_ledger_lines as ll
        where ll.plan_id = pp.plan_id
          and ll.product_id = pp.product_id
      ) grain on true
      where pp.plan_id = plan_row.id
    ), '[]'::jsonb),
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
-- Upsert plan with product target rows
-- ---------------------------------------------------------------------------

drop function if exists public.upsert_sales_commission_plan(
  uuid, date, date, numeric, numeric, numeric, uuid, text
);

create or replace function public.upsert_sales_commission_plan(
  p_salesperson_id uuid,
  p_period_start date,
  p_period_end date,
  p_products jsonb,
  p_plan_id uuid default null,
  p_status text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.sales_commission_plans;
  overlap_id uuid;
  product_count integer := 0;
  target_sum numeric(14, 2) := 0;
  first_base numeric(5, 2) := 0;
  first_revised numeric(5, 2) := 0;
  item jsonb;
  p_product uuid;
  p_target numeric;
  p_base numeric;
  p_revised numeric;
  sort_no integer := 0;
  seen_products uuid[] := '{}';
begin
  perform app_private.assert_permission('sales.commission.manage');

  if p_salesperson_id is null then
    raise exception 'salesperson is required' using errcode = '23514';
  end if;
  if p_period_start is null or p_period_end is null or p_period_end < p_period_start then
    raise exception 'period_end must be on or after period_start' using errcode = '23514';
  end if;
  if p_status is distinct from 'active' and p_status is distinct from 'closed' then
    raise exception 'status must be active or closed' using errcode = '23514';
  end if;
  if p_products is null
    or pg_catalog.jsonb_typeof(p_products) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_products) < 1
  then
    raise exception 'at least one product target is required' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.profiles where profiles.id = p_salesperson_id
  ) then
    raise exception 'salesperson profile not found' using errcode = '23503';
  end if;

  -- Validate product rows before writing the plan.
  for item in select value from jsonb_array_elements(p_products)
  loop
    sort_no := sort_no + 1;
    begin
      p_product := (item ->> 'product_id')::uuid;
    exception
      when others then
        raise exception 'product is required' using errcode = '23514';
    end;
    if p_product is null then
      raise exception 'product is required' using errcode = '23514';
    end if;
    if p_product = any (seen_products) then
      raise exception 'duplicate product in commission plan' using errcode = '23505';
    end if;
    seen_products := array_append(seen_products, p_product);

    if not exists (
      select 1 from public.products
      where products.id = p_product and products.is_active
    ) then
      raise exception 'product is inactive or missing' using errcode = '23514';
    end if;

    p_target := round(coalesce((item ->> 'target_amount')::numeric, 0), 2);
    p_base := round(coalesce((item ->> 'base_rate_pct')::numeric, -1), 2);
    p_revised := round(coalesce((item ->> 'revised_rate_pct')::numeric, -1), 2);

    if p_target <= 0 then
      raise exception 'product target_amount must be positive' using errcode = '23514';
    end if;
    if p_base < 0 or p_base > 100 then
      raise exception 'product base_rate_pct must be between 0 and 100' using errcode = '23514';
    end if;
    if p_revised < 0 or p_revised > 100 then
      raise exception 'product revised_rate_pct must be between 0 and 100' using errcode = '23514';
    end if;

    product_count := product_count + 1;
    target_sum := target_sum + p_target;
    if product_count = 1 then
      first_base := p_base;
      first_revised := p_revised;
    end if;
  end loop;

  if p_status = 'active' then
    select plans.id into overlap_id
    from public.sales_commission_plans as plans
    where plans.salesperson_id = p_salesperson_id
      and plans.status = 'active'
      and (p_plan_id is null or plans.id is distinct from p_plan_id)
      and plans.period_start <= p_period_end
      and plans.period_end >= p_period_start
    limit 1;

    if overlap_id is not null then
      raise exception 'an active plan already overlaps this period for the salesperson'
        using errcode = '23505';
    end if;
  end if;

  if p_plan_id is null then
    insert into public.sales_commission_plans (
      salesperson_id,
      period_start,
      period_end,
      target_amount,
      base_rate_pct,
      revised_rate_pct,
      status,
      created_by
    )
    values (
      p_salesperson_id,
      p_period_start,
      p_period_end,
      target_sum,
      first_base,
      first_revised,
      p_status,
      auth.uid()
    )
    returning * into row;
  else
    update public.sales_commission_plans as plans
    set
      salesperson_id = p_salesperson_id,
      period_start = p_period_start,
      period_end = p_period_end,
      target_amount = target_sum,
      base_rate_pct = first_base,
      revised_rate_pct = first_revised,
      status = p_status,
      updated_at = clock_timestamp()
    where plans.id = p_plan_id
    returning * into row;

    if row.id is null then
      raise exception 'plan not found' using errcode = 'P0002';
    end if;

    delete from public.sales_commission_plan_products
    where sales_commission_plan_products.plan_id = row.id;
  end if;

  sort_no := 0;
  for item in select value from jsonb_array_elements(p_products)
  loop
    sort_no := sort_no + 1;
    insert into public.sales_commission_plan_products (
      plan_id,
      product_id,
      target_amount,
      base_rate_pct,
      revised_rate_pct,
      sort_order
    )
    values (
      row.id,
      (item ->> 'product_id')::uuid,
      round((item ->> 'target_amount')::numeric, 2),
      round((item ->> 'base_rate_pct')::numeric, 2),
      round((item ->> 'revised_rate_pct')::numeric, 2),
      sort_no
    );
  end loop;

  perform app_private.write_audit(
    auth.uid(),
    'upsert_sales_commission_plan',
    'sales_commission_plans',
    row.id,
    jsonb_build_object(
      'salesperson_id', row.salesperson_id,
      'period_start', row.period_start,
      'period_end', row.period_end,
      'product_count', product_count,
      'target_amount', target_sum,
      'status', row.status
    )
  );

  return public.get_sales_commission_progress(row.id);
end;
$$;

revoke all on function public.upsert_sales_commission_plan(
  uuid, date, date, jsonb, uuid, text
) from public, anon, service_role;
grant execute on function public.upsert_sales_commission_plan(
  uuid, date, date, jsonb, uuid, text
) to authenticated;

comment on function public.upsert_sales_commission_plan(uuid, date, date, jsonb, uuid, text) is
  'Create/update a commission plan with per-product INR targets and base/revised rates.';

notify pgrst, 'reload schema';

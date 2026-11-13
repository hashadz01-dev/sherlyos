-- Sales Commission Phase A
-- Admin sets INR invoice-value targets + base/revised % for calendar periods.
-- Credits accrue only when dispatch is delivered AND invoice note is reviewed.
-- Attribution: orders.created_by. Crossing delivery stays at base %.

insert into public.permissions (code, description)
values
  (
    'sales.commission.read',
    'Read sales commission plans and progress. Salesperson sees own plan only; admin sees all.'
  ),
  (
    'sales.commission.manage',
    'Create and update sales commission plans (target INR, base %, revised %, period). Admin only.'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'sales.commission.read'
where roles.code in ('admin', 'salesperson')
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'sales.commission.manage'
where roles.code = 'admin'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.sales_commission_plans (
  id uuid primary key default gen_random_uuid(),
  salesperson_id uuid not null references public.profiles (id) on delete restrict,
  period_start date not null,
  period_end date not null,
  target_amount numeric(14, 2) not null,
  base_rate_pct numeric(5, 2) not null,
  revised_rate_pct numeric(5, 2) not null,
  status text not null default 'active',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_plans_period_check check (period_end >= period_start),
  constraint sales_commission_plans_target_check check (target_amount > 0),
  constraint sales_commission_plans_base_rate_check
    check (base_rate_pct >= 0 and base_rate_pct <= 100),
  constraint sales_commission_plans_revised_rate_check
    check (revised_rate_pct >= 0 and revised_rate_pct <= 100),
  constraint sales_commission_plans_status_check check (status in ('active', 'closed'))
);

create index if not exists sales_commission_plans_salesperson_idx
  on public.sales_commission_plans (salesperson_id, period_start desc);

comment on table public.sales_commission_plans is
  'Admin-defined commission period: INR invoice target and base/revised percentages.';

create table if not exists public.sales_commission_ledger (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.sales_commission_plans (id) on delete restrict,
  salesperson_id uuid not null references public.profiles (id) on delete restrict,
  order_id uuid not null references public.orders (id) on delete restrict,
  dispatch_id uuid not null references public.stock_dispatch_requests (id) on delete restrict,
  invoice_note_id uuid not null references public.invoice_notes (id) on delete restrict,
  invoice_amount numeric(14, 2) not null,
  rate_pct_applied numeric(5, 2) not null,
  commission_amount numeric(14, 2) not null,
  progress_before numeric(14, 2) not null,
  progress_after numeric(14, 2) not null,
  delivered_at timestamptz not null,
  credited_at timestamptz not null default clock_timestamp(),
  constraint sales_commission_ledger_invoice_unique unique (invoice_note_id),
  constraint sales_commission_ledger_amounts_check check (
    invoice_amount > 0
    and commission_amount >= 0
    and rate_pct_applied >= 0
    and rate_pct_applied <= 100
    and progress_after >= progress_before
  )
);

create index if not exists sales_commission_ledger_plan_idx
  on public.sales_commission_ledger (plan_id, delivered_at);

create index if not exists sales_commission_ledger_salesperson_idx
  on public.sales_commission_ledger (salesperson_id, credited_at desc);

comment on table public.sales_commission_ledger is
  'Idempotent commission credits keyed by reviewed invoice note after POD.';

alter table public.sales_commission_plans enable row level security;
alter table public.sales_commission_ledger enable row level security;

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.sales_commission_can_manage()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('sales.commission.manage');
$$;

revoke all on function app_private.sales_commission_can_manage()
  from public, anon, authenticated, service_role;

create or replace function app_private.sales_commission_can_view(
  target_salesperson uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    app_private.has_permission('sales.commission.manage')
    or (
      app_private.has_permission('sales.commission.read')
      and target_salesperson is not distinct from auth.uid()
    );
$$;

revoke all on function app_private.sales_commission_can_view(uuid)
  from public, anon, authenticated, service_role;

comment on function app_private.sales_commission_can_view(uuid) is
  'Manage sees any salesperson; read is self-only.';

-- RLS: readable when can_view; no direct client writes (RPCs only).
create policy sales_commission_plans_select
  on public.sales_commission_plans
  for select
  to authenticated
  using (app_private.sales_commission_can_view(salesperson_id));

create policy sales_commission_ledger_select
  on public.sales_commission_ledger
  for select
  to authenticated
  using (app_private.sales_commission_can_view(salesperson_id));

-- ---------------------------------------------------------------------------
-- Accrue (idempotent). Crossing invoice stays at base %.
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
begin
  if p_invoice_note_id is null then
    return;
  end if;

  -- Already credited — safe no-op.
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

  -- Active plan covering delivery day for the order creator.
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

  -- Before this credit: at/above target → revised; else base (includes crossing).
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
  on conflict (invoice_note_id) do nothing;
end;
$$;

revoke all on function app_private.accrue_sales_commission_for_invoice(uuid)
  from public, anon, authenticated, service_role;

comment on function app_private.accrue_sales_commission_for_invoice(uuid) is
  'Credit commission when invoice is reviewed and dispatch delivered. Idempotent.';

-- Public thin wrapper for manual/admin replay (manage only).
create or replace function public.accrue_sales_commission_for_invoice(
  p_invoice_note_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_permission('sales.commission.manage');
  perform app_private.accrue_sales_commission_for_invoice(p_invoice_note_id);
  return jsonb_build_object('ok', true, 'invoice_note_id', p_invoice_note_id);
end;
$$;

revoke all on function public.accrue_sales_commission_for_invoice(uuid)
  from public, anon, service_role;
grant execute on function public.accrue_sales_commission_for_invoice(uuid)
  to authenticated;

-- Triggers: fire after either gate flips to ready.
create or replace function app_private.trg_sales_commission_on_invoice_reviewed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'reviewed' and old.status is distinct from 'reviewed' then
    perform app_private.accrue_sales_commission_for_invoice(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists sales_commission_on_invoice_reviewed on public.invoice_notes;
create trigger sales_commission_on_invoice_reviewed
  after update of status on public.invoice_notes
  for each row
  execute function app_private.trg_sales_commission_on_invoice_reviewed();

create or replace function app_private.trg_sales_commission_on_dispatch_delivered()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  note_id uuid;
begin
  if new.status = 'delivered'
    and new.delivered_at is not null
    and (
      old.status is distinct from 'delivered'
      or old.delivered_at is distinct from new.delivered_at
    )
  then
    for note_id in
      select invoice_notes.id
      from public.invoice_notes
      where invoice_notes.dispatch_id = new.id
        and invoice_notes.status = 'reviewed'
    loop
      perform app_private.accrue_sales_commission_for_invoice(note_id);
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists sales_commission_on_dispatch_delivered
  on public.stock_dispatch_requests;
create trigger sales_commission_on_dispatch_delivered
  after update of status, delivered_at on public.stock_dispatch_requests
  for each row
  execute function app_private.trg_sales_commission_on_dispatch_delivered();

-- ---------------------------------------------------------------------------
-- Progress payload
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
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_sales_commission_progress(uuid)
  from public, anon, service_role;
grant execute on function public.get_sales_commission_progress(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- List plans (scoped)
-- ---------------------------------------------------------------------------

create or replace function public.list_sales_commission_plans(
  p_salesperson_id uuid default null,
  p_status text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  can_manage boolean;
begin
  if not (
    app_private.has_permission('sales.commission.read')
    or app_private.has_permission('sales.commission.manage')
  ) then
    raise exception 'not authorized to list commission plans' using errcode = '42501';
  end if;

  can_manage := app_private.sales_commission_can_manage();

  if not can_manage then
    -- Salesperson: force self scope.
    p_salesperson_id := auth.uid();
  end if;

  return coalesce((
    select jsonb_agg(payload order by payload -> 'plan' ->> 'period_start' desc)
    from (
      select public.get_sales_commission_progress(plans.id) as payload
      from public.sales_commission_plans as plans
      where (p_salesperson_id is null or plans.salesperson_id = p_salesperson_id)
        and (p_status is null or plans.status = p_status)
        and app_private.sales_commission_can_view(plans.salesperson_id)
    ) as rows
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_sales_commission_plans(uuid, text)
  from public, anon, service_role;
grant execute on function public.list_sales_commission_plans(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Upsert plan (manage) — after get_sales_commission_progress exists
-- ---------------------------------------------------------------------------

create or replace function public.upsert_sales_commission_plan(
  p_salesperson_id uuid,
  p_period_start date,
  p_period_end date,
  p_target_amount numeric,
  p_base_rate_pct numeric,
  p_revised_rate_pct numeric,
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
begin
  perform app_private.assert_permission('sales.commission.manage');

  if p_salesperson_id is null then
    raise exception 'salesperson is required' using errcode = '23514';
  end if;
  if p_period_start is null or p_period_end is null or p_period_end < p_period_start then
    raise exception 'period_end must be on or after period_start' using errcode = '23514';
  end if;
  if p_target_amount is null or p_target_amount <= 0 then
    raise exception 'target_amount must be positive' using errcode = '23514';
  end if;
  if p_base_rate_pct is null or p_base_rate_pct < 0 or p_base_rate_pct > 100 then
    raise exception 'base_rate_pct must be between 0 and 100' using errcode = '23514';
  end if;
  if p_revised_rate_pct is null or p_revised_rate_pct < 0 or p_revised_rate_pct > 100 then
    raise exception 'revised_rate_pct must be between 0 and 100' using errcode = '23514';
  end if;
  if p_status is distinct from 'active' and p_status is distinct from 'closed' then
    raise exception 'status must be active or closed' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.profiles where profiles.id = p_salesperson_id
  ) then
    raise exception 'salesperson profile not found' using errcode = '23503';
  end if;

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
      round(p_target_amount, 2),
      round(p_base_rate_pct, 2),
      round(p_revised_rate_pct, 2),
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
      target_amount = round(p_target_amount, 2),
      base_rate_pct = round(p_base_rate_pct, 2),
      revised_rate_pct = round(p_revised_rate_pct, 2),
      status = p_status,
      updated_at = clock_timestamp()
    where plans.id = p_plan_id
    returning * into row;

    if row.id is null then
      raise exception 'plan not found' using errcode = 'P0002';
    end if;
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'upsert_sales_commission_plan',
    'sales_commission_plans',
    row.id,
    jsonb_build_object(
      'salesperson_id', row.salesperson_id,
      'period_start', row.period_start,
      'period_end', row.period_end,
      'target_amount', row.target_amount,
      'base_rate_pct', row.base_rate_pct,
      'revised_rate_pct', row.revised_rate_pct,
      'status', row.status
    )
  );

  return public.get_sales_commission_progress(row.id);
end;
$$;

revoke all on function public.upsert_sales_commission_plan(
  uuid, date, date, numeric, numeric, numeric, uuid, text
) from public, anon, service_role;
grant execute on function public.upsert_sales_commission_plan(
  uuid, date, date, numeric, numeric, numeric, uuid, text
) to authenticated;

notify pgrst, 'reload schema';

-- Payroll chain: calculate month → Payroll verifier accountant → Admin approval
-- → Payroll Cash accountant send. Admin assigns the two accountants on Overview.

insert into public.roles (code, name, description)
values
  (
    'payroll_verifier',
    'Payroll verifier accountant',
    'Verifies the calculated monthly payroll and sends it to Admin for approval.'
  ),
  (
    'payroll_cash_accountant',
    'Payroll Cash accountant',
    'Sends the approved monthly payroll amounts.'
  )
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('payroll_verifier', 'payroll.access'),
    ('payroll_verifier', 'payroll.review'),
    ('payroll_cash_accountant', 'payroll.access'),
    ('payroll_cash_accountant', 'payroll.disburse')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

alter table public.payroll_runs
  add column if not exists verifier_user_id uuid references public.profiles (id) on delete set null,
  add column if not exists cash_accountant_user_id uuid references public.profiles (id) on delete set null;

create or replace function app_private.payroll_actor_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid()
      and r.code = 'admin'
  );
$$;

create or replace function app_private.payroll_user_has_role(p_user_id uuid, p_role_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = p_user_id
      and r.code = p_role_code
  );
$$;

create or replace function public.payroll_month_chain(p_year_month text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ym text := btrim(p_year_month);
  run public.payroll_runs;
  period public.payroll_periods;
begin
  perform app_private.payroll_require('payroll.access');

  if ym !~ '^\d{4}-\d{2}$' then
    raise exception 'year_month must be YYYY-MM' using errcode = '22023';
  end if;

  select * into period from public.payroll_periods where year_month = ym;

  if period.id is not null then
    select * into run
    from public.payroll_runs
    where period_id = period.id
      and branch_id is null
    order by created_at desc
    limit 1;
  end if;

  return jsonb_build_object(
    'year_month', ym,
    'run', case when run.id is null then null else jsonb_build_object(
      'id', run.id,
      'status', run.status,
      'employee_count', run.employee_count,
      'gross_total', run.gross_total,
      'deduction_total', run.deduction_total,
      'net_total', run.net_total,
      'disbursed_reference', run.disbursed_reference,
      'verifier_user_id', run.verifier_user_id,
      'cash_accountant_user_id', run.cash_accountant_user_id,
      'verifier_name', (select full_name from public.profiles where id = run.verifier_user_id),
      'cash_accountant_name', (select full_name from public.profiles where id = run.cash_accountant_user_id)
    ) end,
    'lines', case when run.id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', line.id,
        'employee_id', line.employee_id,
        'full_name', line.full_name,
        'employee_code', line.employee_code,
        'designation', line.designation,
        'gross_amount', line.gross_amount,
        'deduction_amount', line.deduction_amount,
        'net_amount', line.net_amount
      ) order by line.full_name)
      from public.payroll_run_lines line
      where line.run_id = run.id
    ), '[]'::jsonb) end,
    'verifier_candidates', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) order by p.full_name)
      from public.profiles p
      where p.is_active
        and app_private.payroll_user_has_role(p.id, 'payroll_verifier')
    ), '[]'::jsonb),
    'cash_candidates', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) order by p.full_name)
      from public.profiles p
      where p.is_active
        and app_private.payroll_user_has_role(p.id, 'payroll_cash_accountant')
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.payroll_assign_month_accountants(
  p_year_month text,
  p_verifier_user_id uuid,
  p_cash_accountant_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
begin
  perform app_private.payroll_require('payroll.access');
  if not app_private.payroll_actor_is_admin() then
    raise exception 'only Admin can assign payroll accountants' using errcode = '42501';
  end if;

  -- Period lock after calculate must not block assignment; reuse the existing run.
  select payroll_runs.* into run
  from public.payroll_runs
  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
  where payroll_periods.year_month = btrim(p_year_month)
    and payroll_runs.branch_id is null
  order by payroll_runs.created_at desc
  limit 1;

  if run.id is null then
    run := app_private.payroll_ensure_company_month_run(p_year_month);
  end if;
  if run.status = 'disbursed' then
    raise exception 'cannot change accountants after payroll is sent' using errcode = 'P0001';
  end if;

  if p_verifier_user_id is not null
     and not app_private.payroll_user_has_role(p_verifier_user_id, 'payroll_verifier') then
    raise exception 'verifier must have the Payroll verifier accountant role' using errcode = '22023';
  end if;
  if p_cash_accountant_user_id is not null
     and not app_private.payroll_user_has_role(p_cash_accountant_user_id, 'payroll_cash_accountant') then
    raise exception 'cash accountant must have the Payroll Cash accountant role' using errcode = '22023';
  end if;

  update public.payroll_runs
  set
    verifier_user_id = p_verifier_user_id,
    cash_accountant_user_id = p_cash_accountant_user_id,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid(),
    version = version + 1
  where id = run.id
  returning * into run;

  perform app_private.payroll_append_event(
    run.id,
    'assign_payroll_accountants',
    jsonb_build_object(
      'verifier_user_id', run.verifier_user_id,
      'cash_accountant_user_id', run.cash_accountant_user_id
    )
  );

  return public.payroll_month_chain(p_year_month);
end;
$$;

create or replace function public.payroll_calculate_month(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
begin
  perform app_private.payroll_require('payroll.compute');

  select payroll_runs.* into run
  from public.payroll_runs
  join public.payroll_periods on payroll_periods.id = payroll_runs.period_id
  where payroll_periods.year_month = btrim(p_year_month)
    and payroll_runs.branch_id is null
  order by payroll_runs.created_at desc
  limit 1;

  if run.id is null then
    run := app_private.payroll_ensure_company_month_run(p_year_month);
  end if;
  if run.status not in ('open', 'locked', 'computed') then
    raise exception 'payroll can be calculated only before verification' using errcode = 'P0001';
  end if;

  if run.status = 'open' then
    run := public.payroll_lock_run(run.id);
  end if;

  run := public.payroll_compute_run(run.id);
  return public.payroll_month_chain(p_year_month);
end;
$$;

create or replace function public.payroll_transition_run(
  p_run_id uuid,
  p_action text,
  p_disbursed_reference text default null
)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  last_actor uuid;
  next_status text;
  required_perm text;
  from_status text;
begin
  select * into run from public.payroll_runs where id = p_run_id for update;
  if run.id is null then
    raise exception 'run not found' using errcode = 'P0001';
  end if;

  case p_action
    when 'hr_ok' then
      required_perm := 'payroll.hr_review';
      from_status := 'computed';
      next_status := 'hr_ok';
    when 'verify' then
      required_perm := 'payroll.review';
      from_status := 'computed';
      next_status := 'reviewed';
    when 'review' then
      required_perm := 'payroll.review';
      from_status := 'hr_ok';
      next_status := 'reviewed';
    when 'approve' then
      required_perm := 'payroll.approve';
      from_status := 'reviewed';
      next_status := 'approved';
    when 'disburse' then
      required_perm := 'payroll.disburse';
      from_status := 'approved';
      next_status := 'disbursed';
    else
      raise exception 'unknown action' using errcode = '22023';
  end case;

  perform app_private.payroll_require(required_perm);

  -- Old hr_ok rows can still move forward; verifier action starts from computed.
  if p_action = 'verify' then
    if run.status not in ('computed', 'hr_ok') then
      raise exception 'run status must be computed before verify' using errcode = 'P0001';
    end if;
  elsif run.status <> from_status then
    raise exception 'run status must be % before %', from_status, p_action
      using errcode = 'P0001';
  end if;

  if p_action = 'verify' then
    if run.verifier_user_id is null then
      raise exception 'Admin must assign a Payroll verifier accountant first' using errcode = 'P0001';
    end if;
    -- Admin must stay free to approve; four-eyes blocks the last verifier.
    if run.verifier_user_id <> auth.uid() then
      raise exception 'only the assigned Payroll verifier accountant can verify this payroll'
        using errcode = '42501';
    end if;
  end if;

  if p_action = 'approve' then
    if not app_private.payroll_actor_is_admin() then
      raise exception 'only Admin can approve payroll' using errcode = '42501';
    end if;

    select e.actor_id into last_actor
    from public.payroll_run_events e
    where e.run_id = p_run_id
      and e.action in ('verify_payroll_run', 'hr_ok_payroll_run', 'mark_reviewed_payroll_run')
    order by e.occurred_at desc
    limit 1;

    if last_actor is not null and last_actor = auth.uid() then
      raise exception 'four-eyes: approver cannot be the last verifier'
        using errcode = '42501';
    end if;
  end if;

  if p_action = 'disburse' then
    if run.cash_accountant_user_id is null then
      raise exception 'Admin must assign a Payroll Cash accountant first' using errcode = 'P0001';
    end if;
    if run.cash_accountant_user_id <> auth.uid() and not app_private.payroll_actor_is_admin() then
      raise exception 'only the assigned Payroll Cash accountant can send this payroll'
        using errcode = '42501';
    end if;
    if p_disbursed_reference is null or btrim(p_disbursed_reference) = '' then
      raise exception 'disbursed reference is required' using errcode = '22023';
    end if;

    update public.payroll_advances a
    set
      outstanding = greatest(a.outstanding - i.amount, 0),
      status = case when a.outstanding - i.amount <= 0 then 'settled' else 'open' end,
      settled_run_id = case when a.outstanding - i.amount <= 0 then p_run_id else a.settled_run_id end
    from public.payroll_run_lines l
    join public.payroll_run_line_items i
      on i.run_line_id = l.id and i.component_code = 'advance' and i.amount > 0
    where l.run_id = p_run_id
      and a.employee_id = l.employee_id
      and a.status = 'open'
      and a.id = (
        select a2.id
        from public.payroll_advances a2
        where a2.employee_id = l.employee_id and a2.status = 'open'
        order by a2.granted_on, a2.created_at
        limit 1
      );
  end if;

  update public.payroll_runs
  set
    status = next_status,
    disbursed_reference = case
      when p_action = 'disburse' then btrim(p_disbursed_reference)
      else disbursed_reference
    end,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid(),
    version = version + 1
  where id = p_run_id
  returning * into run;

  perform app_private.payroll_append_event(
    p_run_id,
    case p_action
      when 'hr_ok' then 'hr_ok_payroll_run'
      when 'verify' then 'verify_payroll_run'
      when 'review' then 'mark_reviewed_payroll_run'
      when 'approve' then 'approve_payroll_run'
      when 'disburse' then 'mark_disbursed_payroll_run'
    end,
    jsonb_build_object(
      'status', next_status,
      'disbursed_reference', run.disbursed_reference
    )
  );

  perform app_private.write_audit(
    auth.uid(),
    p_action,
    'PAYROLL_RUN',
    p_run_id,
    jsonb_build_object('status', next_status)
  );

  return run;
end;
$$;

revoke all on function public.payroll_month_chain(text) from public, anon;
grant execute on function public.payroll_month_chain(text) to authenticated;

revoke all on function public.payroll_assign_month_accountants(text, uuid, uuid) from public, anon;
grant execute on function public.payroll_assign_month_accountants(text, uuid, uuid) to authenticated;

revoke all on function public.payroll_calculate_month(text) from public, anon;
grant execute on function public.payroll_calculate_month(text) to authenticated;

revoke all on function public.payroll_transition_run(uuid, text, text) from public, anon;
grant execute on function public.payroll_transition_run(uuid, text, text) to authenticated;

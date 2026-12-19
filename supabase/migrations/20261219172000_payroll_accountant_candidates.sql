-- Overview accountant dropdowns list active Accountant, Senior Accountant,
-- and Accounts Assistant profiles that have a login. Assignment uses the same pool.

create or replace function app_private.payroll_user_is_accounts_staff(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employees e
    join public.profiles p on p.id = e.auth_user_id
    where e.auth_user_id = p_user_id
      and e.status = 'active'
      and p.is_active
      and lower(btrim(coalesce(e.designation, ''))) in (
        'accountant',
        'senior accountant',
        'accounts assistant'
      )
  );
$$;

create or replace function app_private.payroll_accounts_staff_candidates()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', e.auth_user_id,
        'full_name', e.full_name,
        'designation', e.designation
      )
      order by e.full_name
    ),
    '[]'::jsonb
  )
  from public.employees e
  join public.profiles p on p.id = e.auth_user_id
  where e.status = 'active'
    and e.auth_user_id is not null
    and p.is_active
    and lower(btrim(coalesce(e.designation, ''))) in (
      'accountant',
      'senior accountant',
      'accounts assistant'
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
  candidates jsonb;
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

  candidates := app_private.payroll_accounts_staff_candidates();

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
    'verifier_candidates', candidates,
    'cash_candidates', candidates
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
     and not app_private.payroll_user_is_accounts_staff(p_verifier_user_id)
     and not app_private.payroll_user_has_role(p_verifier_user_id, 'payroll_verifier') then
    raise exception 'verifier must be an Accountant or Accounts Assistant' using errcode = '22023';
  end if;
  if p_cash_accountant_user_id is not null
     and not app_private.payroll_user_is_accounts_staff(p_cash_accountant_user_id)
     and not app_private.payroll_user_has_role(p_cash_accountant_user_id, 'payroll_cash_accountant') then
    raise exception 'cash accountant must be an Accountant or Accounts Assistant' using errcode = '22023';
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

revoke all on function public.payroll_month_chain(text) from public, anon;
grant execute on function public.payroll_month_chain(text) to authenticated;

revoke all on function public.payroll_assign_month_accountants(text, uuid, uuid) from public, anon;
grant execute on function public.payroll_assign_month_accountants(text, uuid, uuid) to authenticated;

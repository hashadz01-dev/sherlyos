-- Fixed salary package on HR statutory (profile): Basic / DA / HRA earnings +
-- static PF / ESI deduction amounts. Month variables stay on payroll runs.

alter table public.employee_statutory
  add column if not exists da_ref numeric(14, 2),
  add column if not exists hra_ref numeric(14, 2),
  add column if not exists pf_contribution_ref numeric(14, 2),
  add column if not exists esi_contribution_ref numeric(14, 2);

alter table public.employee_statutory
  drop constraint if exists employee_statutory_pay_refs_nonneg;

alter table public.employee_statutory
  add constraint employee_statutory_pay_refs_nonneg check (
    (basic_salary_ref is null or basic_salary_ref >= 0)
    and (da_ref is null or da_ref >= 0)
    and (hra_ref is null or hra_ref >= 0)
    and (pf_contribution_ref is null or pf_contribution_ref >= 0)
    and (esi_contribution_ref is null or esi_contribution_ref >= 0)
  );

comment on column public.employee_statutory.da_ref is
  'Fixed DA amount for the employee package (not month-variable).';
comment on column public.employee_statutory.hra_ref is
  'Fixed HRA amount for the employee package (not month-variable).';
comment on column public.employee_statutory.pf_contribution_ref is
  'Static employee PF contribution amount shown on the HR profile.';
comment on column public.employee_statutory.esi_contribution_ref is
  'Static employee ESI contribution amount shown on the HR profile.';

-- Drop prior upsert signature before replacing with fixed-pay params.
drop function if exists public.upsert_employee_statutory(
  uuid, text, text, text, text, text, text, text, boolean, boolean, boolean, date, date, text, numeric, text, text
);

create or replace function public.upsert_employee_statutory(
  p_employee_id uuid,
  p_pan text default null,
  p_uan text default null,
  p_epf_member_id text default null,
  p_esic_number text default null,
  p_bank_account_number text default null,
  p_bank_ifsc text default null,
  p_bank_name text default null,
  p_pf_applicable boolean default false,
  p_esi_applicable boolean default false,
  p_pt_applicable boolean default false,
  p_pf_enrolled_on date default null,
  p_esi_enrolled_on date default null,
  p_salary_structure_ref text default null,
  p_basic_salary_ref numeric default null,
  p_da_ref numeric default null,
  p_hra_ref numeric default null,
  p_pf_contribution_ref numeric default null,
  p_esi_contribution_ref numeric default null,
  p_allowances_notes text default null,
  p_deductions_notes text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pay_basic numeric(14, 2) := round(coalesce(p_basic_salary_ref, 0), 2);
  pay_da numeric(14, 2) := round(coalesce(p_da_ref, 0), 2);
  pay_hra numeric(14, 2) := round(coalesce(p_hra_ref, 0), 2);
  open_pay_id uuid;
begin
  if auth.uid() is null or not app_private.has_permission('employees.statutory.manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee_id) then
    raise exception 'employee not found' using errcode = '42501';
  end if;
  if pay_basic < 0 or pay_da < 0 or pay_hra < 0
     or coalesce(p_pf_contribution_ref, 0) < 0
     or coalesce(p_esi_contribution_ref, 0) < 0 then
    raise exception 'pay amounts must be zero or positive' using errcode = '22023';
  end if;

  -- FORCE RLS + no client policies: only this gated RPC may write secrets.
  perform set_config('row_security', 'off', true);

  insert into public.employee_statutory (
    employee_id,
    pan,
    uan,
    epf_member_id,
    esic_number,
    bank_account_number,
    bank_ifsc,
    bank_name,
    pf_applicable,
    esi_applicable,
    pt_applicable,
    pf_enrolled_on,
    esi_enrolled_on,
    salary_structure_ref,
    basic_salary_ref,
    da_ref,
    hra_ref,
    pf_contribution_ref,
    esi_contribution_ref,
    allowances_notes,
    deductions_notes,
    updated_by
  )
  values (
    p_employee_id,
    nullif(btrim(coalesce(p_pan, '')), ''),
    nullif(btrim(coalesce(p_uan, '')), ''),
    nullif(btrim(coalesce(p_epf_member_id, '')), ''),
    nullif(btrim(coalesce(p_esic_number, '')), ''),
    nullif(btrim(coalesce(p_bank_account_number, '')), ''),
    nullif(btrim(coalesce(p_bank_ifsc, '')), ''),
    nullif(btrim(coalesce(p_bank_name, '')), ''),
    coalesce(p_pf_applicable, false),
    coalesce(p_esi_applicable, false),
    coalesce(p_pt_applicable, false),
    p_pf_enrolled_on,
    p_esi_enrolled_on,
    nullif(btrim(coalesce(p_salary_structure_ref, '')), ''),
    p_basic_salary_ref,
    p_da_ref,
    p_hra_ref,
    p_pf_contribution_ref,
    p_esi_contribution_ref,
    nullif(btrim(coalesce(p_allowances_notes, '')), ''),
    nullif(btrim(coalesce(p_deductions_notes, '')), ''),
    auth.uid()
  )
  on conflict (employee_id) do update set
    pan = excluded.pan,
    uan = excluded.uan,
    epf_member_id = excluded.epf_member_id,
    esic_number = excluded.esic_number,
    bank_account_number = excluded.bank_account_number,
    bank_ifsc = excluded.bank_ifsc,
    bank_name = excluded.bank_name,
    pf_applicable = excluded.pf_applicable,
    esi_applicable = excluded.esi_applicable,
    pt_applicable = excluded.pt_applicable,
    pf_enrolled_on = excluded.pf_enrolled_on,
    esi_enrolled_on = excluded.esi_enrolled_on,
    salary_structure_ref = excluded.salary_structure_ref,
    basic_salary_ref = excluded.basic_salary_ref,
    da_ref = excluded.da_ref,
    hra_ref = excluded.hra_ref,
    pf_contribution_ref = excluded.pf_contribution_ref,
    esi_contribution_ref = excluded.esi_contribution_ref,
    allowances_notes = excluded.allowances_notes,
    deductions_notes = excluded.deductions_notes,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid();

  -- Keep the open payroll package aligned with fixed earnings (travel/food unchanged).
  select id into open_pay_id
  from public.payroll_employee_pay
  where employee_id = p_employee_id
    and effective_to is null
  limit 1;

  if open_pay_id is not null then
    update public.payroll_employee_pay
    set
      basic = pay_basic,
      da = pay_da,
      hra = pay_hra,
      updated_at = timezone('utc', now()),
      updated_by = auth.uid()
    where id = open_pay_id;
  else
    insert into public.payroll_employee_pay (
      employee_id, effective_from, basic, da, hra, travel, food, created_by, updated_by
    )
    values (
      p_employee_id,
      (timezone('Asia/Kolkata', now()))::date,
      pay_basic,
      pay_da,
      pay_hra,
      0,
      0,
      auth.uid(),
      auth.uid()
    );
  end if;

  -- Never log PAN / bank values.
  perform app_private.write_employee_event(
    p_employee_id,
    'employee.statutory_upsert',
    jsonb_build_object(
      'pf_applicable', coalesce(p_pf_applicable, false),
      'esi_applicable', coalesce(p_esi_applicable, false),
      'pt_applicable', coalesce(p_pt_applicable, false),
      'has_fixed_pay', true
    )
  );
end;
$$;

revoke all on function public.upsert_employee_statutory(
  uuid, text, text, text, text, text, text, text, boolean, boolean, boolean, date, date, text,
  numeric, numeric, numeric, numeric, numeric, text, text
) from public, anon;
grant execute on function public.upsert_employee_statutory(
  uuid, text, text, text, text, text, text, text, boolean, boolean, boolean, date, date, text,
  numeric, numeric, numeric, numeric, numeric, text, text
) to authenticated;

-- When payroll package is saved, keep DA/HRA refs on statutory in sync with Basic.
create or replace function public.payroll_upsert_employee_pay(
  p_employee_id uuid,
  p_effective_from date,
  p_basic numeric,
  p_da numeric,
  p_hra numeric,
  p_travel numeric,
  p_food numeric,
  p_notes text default null
)
returns public.payroll_employee_pay
language plpgsql
security definer
set search_path = ''
as $$
declare
  created public.payroll_employee_pay;
begin
  perform app_private.payroll_require('payroll.employees.manage');

  if not exists (
    select 1 from public.employees e where e.id = p_employee_id and e.status = 'active'
  ) then
    raise exception 'employee not found or inactive' using errcode = 'P0001';
  end if;

  if p_basic is null or p_basic < 0 or p_da < 0 or p_hra < 0 or p_travel < 0 or p_food < 0 then
    raise exception 'pay amounts must be zero or positive' using errcode = '22023';
  end if;

  update public.payroll_employee_pay
  set
    effective_to = p_effective_from - 1,
    updated_at = timezone('utc', now()),
    updated_by = auth.uid()
  where employee_id = p_employee_id
    and effective_to is null
    and effective_from < p_effective_from;

  insert into public.payroll_employee_pay (
    employee_id, effective_from, basic, da, hra, travel, food, notes, created_by, updated_by
  )
  values (
    p_employee_id, p_effective_from,
    round(p_basic, 2), round(coalesce(p_da, 0), 2), round(coalesce(p_hra, 0), 2),
    round(coalesce(p_travel, 0), 2), round(coalesce(p_food, 0), 2),
    nullif(btrim(p_notes), ''), auth.uid(), auth.uid()
  )
  returning * into created;

  insert into public.employee_statutory (
    employee_id, basic_salary_ref, da_ref, hra_ref, updated_by
  )
  values (p_employee_id, created.basic, created.da, created.hra, auth.uid())
  on conflict (employee_id) do update
  set basic_salary_ref = excluded.basic_salary_ref,
      da_ref = excluded.da_ref,
      hra_ref = excluded.hra_ref,
      updated_at = timezone('utc', now()),
      updated_by = auth.uid();

  return created;
end;
$$;

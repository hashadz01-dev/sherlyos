-- Return fixed salary package columns from get_employee_statutory (jsonb shape).
create or replace function public.get_employee_statutory(p_employee_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_data public.employee_statutory%rowtype;
begin
  if auth.uid() is null or not app_private.has_permission('employees.statutory.read') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Table has FORCE RLS and no client policies; only this gated RPC may read secrets.
  perform set_config('row_security', 'off', true);

  select * into row_data
  from public.employee_statutory
  where employee_id = p_employee_id;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'employee_id', row_data.employee_id,
    'pan', row_data.pan,
    'uan', row_data.uan,
    'epf_member_id', row_data.epf_member_id,
    'esic_number', row_data.esic_number,
    'bank_account_number', row_data.bank_account_number,
    'bank_ifsc', row_data.bank_ifsc,
    'bank_name', row_data.bank_name,
    'pf_applicable', row_data.pf_applicable,
    'esi_applicable', row_data.esi_applicable,
    'pt_applicable', row_data.pt_applicable,
    'pf_enrolled_on', row_data.pf_enrolled_on,
    'esi_enrolled_on', row_data.esi_enrolled_on,
    'salary_structure_ref', row_data.salary_structure_ref,
    'basic_salary_ref', row_data.basic_salary_ref,
    'da_ref', row_data.da_ref,
    'hra_ref', row_data.hra_ref,
    'pf_contribution_ref', row_data.pf_contribution_ref,
    'esi_contribution_ref', row_data.esi_contribution_ref,
    'allowances_notes', row_data.allowances_notes,
    'deductions_notes', row_data.deductions_notes,
    'updated_at', row_data.updated_at
  );
end;
$$;

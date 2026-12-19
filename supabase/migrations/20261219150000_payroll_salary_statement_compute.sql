-- Align payroll compute with Salary statement 1.4.2026 onwards.xlsx:
-- PF CAL = Basic + DA − LOP (capped), ESI CAL excludes food and uses ROUNDUP,
-- temporary staff skip PF / ESI / P. Tax / welfare.

update public.payroll_statutory_policies
set
  pf_wage_ceiling = 25000,
  pt_amount = case when pt_amount = 0 then 125 else pt_amount end,
  source_note = 'Salary statement workbook: PF on Basic+DA, ESI ROUNDUP, temporary staff skip statutory deductions.'
where code = 'sherlys_draft_2026';

create or replace function public.payroll_compute_run(p_run_id uuid)
returns public.payroll_runs
language plpgsql
security definer
set search_path = ''
as $$
declare
  run public.payroll_runs;
  period public.payroll_periods;
  policy public.payroll_statutory_policies;
  line public.payroll_run_lines;
  emp_type text;
  temporary boolean;
  statutory_staff boolean;
  earnings numeric;
  gross numeric;
  pf_base numeric;
  esi_base numeric;
  pf_amt numeric;
  esi_amt numeric;
  esi_er numeric;
  pf_er numeric;
  pt_amt numeric;
  welfare_amt numeric;
  advance_amt numeric;
  outstanding numeric;
  deductions numeric;
  net numeric;
  flags jsonb;
  hash_src text := '';
  query_reason text;
begin
  perform app_private.payroll_require('payroll.compute');

  select * into run from public.payroll_runs where id = p_run_id for update;
  if run.id is null then
    raise exception 'run not found' using errcode = 'P0001';
  end if;
  if run.status not in ('locked', 'computed') then
    raise exception 'run must be locked (or recomputed from computed)' using errcode = 'P0001';
  end if;

  select * into period from public.payroll_periods where id = run.period_id;
  policy := app_private.payroll_active_policy(period.period_end);

  delete from public.payroll_run_line_items i
  using public.payroll_run_lines l
  where i.run_line_id = l.id and l.run_id = p_run_id;

  delete from public.payroll_queries where run_id = p_run_id and status = 'open';

  for line in
    select * from public.payroll_run_lines where run_id = p_run_id order by full_name
  loop
    select e.employment_type into emp_type
    from public.employees e
    where e.id = line.employee_id;

    temporary := lower(btrim(coalesce(emp_type, ''))) = 'temporary';
    statutory_staff := (not temporary) and (
      line.pf_applicable or line.esi_applicable or line.pt_applicable
    );

    earnings := line.basic + line.da + line.hra + line.travel + line.food
      + line.sales_commission + line.collection_commission + line.delivery_commission
      + line.cleaning + line.incentive + line.overtime
      + line.batta + line.milk_unloading;
    gross := greatest(earnings - line.lop, 0);

    if temporary or not line.pf_applicable then
      pf_base := 0;
      pf_amt := 0;
      pf_er := 0;
    else
      pf_base := least(greatest(line.basic + line.da - line.lop, 0), policy.pf_wage_ceiling);
      pf_amt := app_private.payroll_round_amount(pf_base * policy.pf_employee_rate, policy.rounding);
      pf_er := app_private.payroll_round_amount(pf_base * policy.pf_employer_rate, policy.rounding);
    end if;

    if temporary or not line.esi_applicable then
      esi_base := 0;
      esi_amt := 0;
      esi_er := 0;
    else
      esi_base := greatest(
        line.basic + line.da + line.hra + line.travel
          + line.sales_commission + line.collection_commission + line.delivery_commission
          - line.lop,
        0
      );
      esi_amt := ceil(esi_base * policy.esi_employee_rate);
      esi_er := ceil(esi_base * policy.esi_employer_rate);
    end if;

    pt_amt := case
      when temporary or not line.pt_applicable then 0
      else coalesce(nullif(policy.pt_amount, 0), 125)
    end;
    welfare_amt := case when statutory_staff then policy.welfare_amount else 0 end;

    select coalesce(sum(a.outstanding), 0) into outstanding
    from public.payroll_advances a
    where a.employee_id = line.employee_id and a.status = 'open';

    advance_amt := least(coalesce(line.advance_request, 0), outstanding);
    if line.advance_request > 0 and outstanding = 0 then
      advance_amt := 0;
    end if;

    deductions := pf_amt + esi_amt + pt_amt + welfare_amt + advance_amt + line.other_deduction;
    net := gross - deductions;

    flags := '[]'::jsonb;
    if line.bank_last4 is null then
      flags := flags || jsonb_build_array('missing_bank');
    end if;
    if line.lop > 0 and coalesce(line.notes, '') = '' then
      flags := flags || jsonb_build_array('lop_without_note');
    end if;
    if (not temporary) and line.pf_applicable and pf_amt = 0 and gross > 0 then
      flags := flags || jsonb_build_array('pf_zero_with_flag');
    end if;

    update public.payroll_run_lines
    set
      gross_amount = round(gross, 2),
      deduction_amount = round(deductions, 2),
      net_amount = round(net, 2),
      flags = flags
    where id = line.id;

    insert into public.payroll_run_line_items (run_line_id, component_code, amount, calc_note)
    values
      (line.id, 'basic', line.basic, 'package'),
      (line.id, 'da', line.da, 'package'),
      (line.id, 'hra', line.hra, 'package'),
      (line.id, 'travel', line.travel, 'package'),
      (line.id, 'food', line.food, 'package'),
      (line.id, 'sales_commission', line.sales_commission, 'commission batta'),
      (line.id, 'collection_commission', line.collection_commission, 'commission batta'),
      (line.id, 'delivery_commission', line.delivery_commission, 'commission batta'),
      (line.id, 'cleaning', line.cleaning, 'manual'),
      (line.id, 'incentive', line.incentive, 'manual'),
      (line.id, 'overtime', line.overtime, 'commission batta'),
      (line.id, 'batta', line.batta, 'commission batta'),
      (line.id, 'milk_unloading', line.milk_unloading, 'manual'),
      (line.id, 'lop', line.lop, 'manual'),
      (line.id, 'pf', pf_amt, format('base %s x %s', pf_base, policy.pf_employee_rate)),
      (line.id, 'esi', esi_amt, format('base %s x %s', esi_base, policy.esi_employee_rate)),
      (line.id, 'pt', pt_amt, 'policy'),
      (line.id, 'welfare', welfare_amt, 'policy'),
      (line.id, 'advance', advance_amt, format('outstanding %s', outstanding)),
      (line.id, 'pf_employer', pf_er, 'employer'),
      (line.id, 'esi_employer', esi_er, 'employer');

    hash_src := hash_src || line.employee_id::text || ':' || round(net, 2)::text || ';';

    for query_reason in
      select jsonb_array_elements_text(flags)
    loop
      insert into public.payroll_queries (run_id, run_line_id, reason_code, detail, created_by)
      values (
        p_run_id, line.id, query_reason,
        format('%s — %s', line.full_name, query_reason),
        auth.uid()
      );
    end loop;
  end loop;

  update public.payroll_runs
  set
    status = 'computed',
    run_hash = encode(sha256(convert_to(hash_src, 'UTF8')), 'hex'),
    employee_count = (select count(*)::integer from public.payroll_run_lines where run_id = p_run_id),
    gross_total = (select coalesce(sum(gross_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    deduction_total = (select coalesce(sum(deduction_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    net_total = (select coalesce(sum(net_amount), 0) from public.payroll_run_lines where run_id = p_run_id),
    updated_at = timezone('utc', now()),
    updated_by = auth.uid(),
    version = version + 1
  where id = p_run_id
  returning * into run;

  perform app_private.payroll_append_event(
    p_run_id,
    'compute_payroll_run',
    jsonb_build_object('run_hash', run.run_hash, 'net_total', run.net_total)
  );

  return run;
end;
$$;

comment on function public.payroll_compute_run(uuid) is
  'Compute a locked payroll run using salary-statement PF/ESI rules. Temporary staff skip statutory deductions.';

revoke all on function public.payroll_compute_run(uuid) from public, anon;
grant execute on function public.payroll_compute_run(uuid) to authenticated;

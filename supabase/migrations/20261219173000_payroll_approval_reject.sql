-- Admin can reject a payroll that was sent for approval. Reject returns the
-- month to calculated so the verifier can review and send it again.

drop function if exists public.payroll_transition_run(uuid, text, text);

create or replace function public.payroll_transition_run(
  p_run_id uuid,
  p_action text,
  p_disbursed_reference text default null,
  p_note text default null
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
    when 'reject' then
      required_perm := 'payroll.approve';
      from_status := 'reviewed';
      next_status := 'computed';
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
    if run.verifier_user_id <> auth.uid() then
      raise exception 'only the assigned Payroll verifier accountant can verify this payroll'
        using errcode = '42501';
    end if;
  end if;

  if p_action in ('approve', 'reject') then
    if not app_private.payroll_actor_is_admin() then
      raise exception 'only Admin can approve or reject payroll' using errcode = '42501';
    end if;
  end if;

  if p_action = 'approve' then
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

  if p_action = 'reject' and (p_note is null or btrim(p_note) = '') then
    raise exception 'remarks are required to reject payroll' using errcode = '22023';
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
      when 'reject' then 'reject_payroll_run'
      when 'disburse' then 'mark_disbursed_payroll_run'
    end,
    jsonb_build_object(
      'status', next_status,
      'disbursed_reference', run.disbursed_reference,
      'note', nullif(btrim(coalesce(p_note, '')), '')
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

revoke all on function public.payroll_transition_run(uuid, text, text, text) from public, anon;
grant execute on function public.payroll_transition_run(uuid, text, text, text) to authenticated;

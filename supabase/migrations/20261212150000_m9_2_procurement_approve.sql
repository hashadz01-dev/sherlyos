-- M9.2 Procurement decisions: Admin approve / reject / hold on submitted requests.
-- Accounts raises and submits; Admin decides; Accounts sees approved and can buy outside the system.

alter table public.pc_tickets
  add column if not exists approved_amount numeric(14, 2),
  add column if not exists decided_at timestamptz,
  add column if not exists decided_by uuid references public.profiles (id) on delete set null,
  add column if not exists decision_notes text;

alter table public.pc_tickets
  drop constraint if exists pc_tickets_approved_amount_check;

alter table public.pc_tickets
  add constraint pc_tickets_approved_amount_check check (
    approved_amount is null or (approved_amount >= 0 and approved_amount < 1000000000000)
  );

alter table public.pc_tickets
  drop constraint if exists pc_tickets_decision_notes_length;

alter table public.pc_tickets
  add constraint pc_tickets_decision_notes_length check (
    decision_notes is null or char_length(decision_notes) <= 2000
  );

create or replace function public.pc_decide_ticket(
  p_ticket_id uuid,
  p_expected_version integer,
  p_decision text,
  p_approved_amount text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.pc_tickets;
  next_version integer;
  decision text := lower(btrim(coalesce(p_decision, '')));
  next_status text;
  cleaned_reason text;
  approved numeric(14, 2);
begin
  perform app_private.pc_assert_access();
  perform app_private.assert_permission('purchasing.approve');
  selected := app_private.pc_lock_ticket(p_ticket_id, p_expected_version);

  -- Admin must never decide their own request.
  if selected.requester_id = auth.uid() then
    raise exception 'You cannot approve or reject your own procurement request.'
      using errcode = '42501';
  end if;

  if selected.status not in ('submitted', 'under_review', 'on_hold') then
    raise exception 'Only submitted procurement requests can be decided.'
      using errcode = '23514';
  end if;

  if decision = 'approve' then
    next_status := 'approved';
  elsif decision = 'reject' then
    next_status := 'rejected';
  elsif decision = 'hold' then
    next_status := 'on_hold';
  else
    raise exception 'Decision must be approve, reject, or hold.' using errcode = '22023';
  end if;

  cleaned_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if next_status = 'rejected' and (cleaned_reason is null or char_length(cleaned_reason) < 3) then
    raise exception 'Add a short reason when rejecting.' using errcode = '23514';
  end if;
  if cleaned_reason is not null and char_length(cleaned_reason) > 2000 then
    raise exception 'Decision notes are too long.' using errcode = '23514';
  end if;

  if next_status = 'approved' then
    if p_approved_amount is null or btrim(p_approved_amount) = '' then
      approved := selected.estimated_amount;
    else
      approved := app_private.pc_parse_decimal(p_approved_amount, 2, 'Approved amount');
    end if;
    if selected.is_financial and coalesce(approved, 0) <= 0 then
      raise exception 'Approved amount must be greater than zero.' using errcode = '23514';
    end if;
  else
    approved := null;
  end if;

  next_version := selected.version + 1;
  update public.pc_tickets
  set
    status = next_status,
    approved_amount = case when next_status = 'approved' then approved else approved_amount end,
    decided_at = case when next_status in ('approved', 'rejected') then timezone('utc', now()) else decided_at end,
    decided_by = case when next_status in ('approved', 'rejected') then auth.uid() else decided_by end,
    decision_notes = cleaned_reason,
    version = next_version,
    updated_by = auth.uid()
  where id = selected.id;

  perform app_private.pc_record_ticket_event(
    selected.id,
    'decision.' || decision,
    selected.status,
    next_status,
    cleaned_reason,
    next_version
  );
  perform app_private.write_audit(
    auth.uid(),
    'purchasing.ticket.' || decision,
    'pc_tickets',
    selected.id,
    jsonb_build_object(
      'ticket_no', selected.ticket_no,
      'decision', decision,
      'approved_amount', approved
    )
  );

  return jsonb_build_object(
    'id', selected.id,
    'ticket_no', selected.ticket_no,
    'status', next_status,
    'version', next_version,
    'approved_amount', approved
  );
end;
$$;

create or replace function public.pc_get_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t public.pc_tickets;
  is_owner boolean;
  can_decide boolean;
begin
  perform app_private.pc_assert_access();

  select * into t from public.pc_tickets where id = p_ticket_id;
  if not found
    or not app_private.pc_can_view_ticket(t.requester_id, t.scope_kind, t.branch_id, t.assignee_id)
  then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;
  is_owner := t.requester_id = auth.uid();
  can_decide :=
    app_private.has_permission('purchasing.approve')
    and not is_owner
    and t.status in ('submitted', 'under_review', 'on_hold');

  return jsonb_build_object(
    'ticket', (
      select jsonb_build_object(
        'id', t.id,
        'ticket_no', t.ticket_no,
        'title', t.title,
        'description', t.description,
        'status', t.status,
        'priority', t.priority,
        'kind', t.kind,
        'category_id', t.category_id,
        'category_name', c.name,
        'subcategory', t.subcategory,
        'scope_kind', t.scope_kind,
        'branch_id', t.branch_id,
        'branch_name', b.name,
        'branch_code', b.code,
        'requester_id', t.requester_id,
        'requester_name', rq.full_name,
        'requester_role_code', t.requester_role_code,
        'assignee_id', t.assignee_id,
        'assignee_name', asg.full_name,
        'is_financial', t.is_financial,
        'estimated_amount', t.estimated_amount::text,
        'approved_amount', t.approved_amount::text,
        'justification', t.justification,
        'required_by', t.required_by,
        'suggested_payee', t.suggested_payee,
        'decision_notes', t.decision_notes,
        'decided_at', t.decided_at,
        'submitted_at', t.submitted_at,
        'created_at', t.created_at,
        'updated_at', t.updated_at,
        'version', t.version
      )
      from public.pc_categories c
      join public.profiles rq on rq.id = t.requester_id
      left join public.branches b on b.id = t.branch_id
      left join public.profiles asg on asg.id = t.assignee_id
      where c.id = t.category_id
    ),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', i.id,
          'line_no', i.line_no,
          'description', i.description,
          'quantity', i.quantity::text,
          'unit', i.unit,
          'estimated_unit_cost', i.estimated_unit_cost::text,
          'estimated_total', i.estimated_total::text
        )
        order by i.line_no
      )
      from public.pc_ticket_items i
      where i.ticket_id = t.id
    ), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'body', m.body,
          'author_id', m.author_id,
          'author_name', p.full_name,
          'created_at', m.created_at
        )
        order by m.seq
      )
      from public.pc_ticket_comments m
      join public.profiles p on p.id = m.author_id
      where m.ticket_id = t.id
    ), '[]'::jsonb),
    'attachments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'file_name', a.file_name,
          'mime_type', a.mime_type,
          'size_bytes', a.size_bytes,
          'label', a.label,
          'storage_path', a.storage_path,
          'uploaded_by', a.uploaded_by,
          'uploader_name', p.full_name,
          'created_at', a.created_at
        )
        order by a.created_at, a.id
      )
      from public.pc_ticket_attachments a
      join public.profiles p on p.id = a.uploaded_by
      where a.ticket_id = t.id and a.finalized_at is not null
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'action', e.action,
          'previous_status', e.previous_status,
          'next_status', e.next_status,
          'reason', e.reason,
          'version', e.version,
          'actor_id', e.actor_id,
          'actor_name', p.full_name,
          'created_at', e.created_at
        )
        order by e.seq
      )
      from public.pc_ticket_events e
      left join public.profiles p on p.id = e.actor_id
      where e.ticket_id = t.id
    ), '[]'::jsonb),
    'capabilities', jsonb_build_object(
      'can_edit', is_owner and t.status = 'draft' and app_private.has_permission('purchasing.ticket.create'),
      'can_submit', is_owner and t.status = 'draft' and app_private.has_permission('purchasing.ticket.create'),
      'can_cancel', is_owner and t.status = 'draft' and app_private.has_permission('purchasing.ticket.create'),
      'can_comment', t.status <> 'cancelled',
      'can_attach', is_owner and t.status in ('draft', 'on_hold'),
      'can_approve', can_decide,
      'can_reject', can_decide,
      'can_hold', can_decide and t.status <> 'on_hold'
    )
  );
end;
$$;

revoke all on function public.pc_decide_ticket(uuid, integer, text, text, text) from public, anon;
grant execute on function public.pc_decide_ticket(uuid, integer, text, text, text) to authenticated;

-- Cloud applied: 20261125140000_shop_ledger_foundation
-- Source: supabase/migrations/20261125140000_shop_ledger_foundation.sql
-- Shop client ledger foundation (paper Sales Statement style).
-- Append-only financial events per shop for audit. Auto-posts when:
--   reviewed invoice notes, approved credit adjustments, issued debit notes.
-- Accounts may post cash/bank/UPI receipts. Does NOT issue GST tax invoices
-- or GST credit notes, flip operational cutover flags, or invent opening
-- balances from the handwritten paper register.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

insert into public.permissions (code, description)
values (
  'shops.payments.post',
  'Post a shop payment receipt onto the shop sales ledger. Does not issue tax documents.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'shops.payments.post'
where roles.code in ('admin', 'accounts')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.shop_ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  constraint shop_ledger_accounts_shop_key unique (shop_id)
);

comment on table public.shop_ledger_accounts is
  'One operational receivables account per shop. Opening balance is an event, never a mutable column.';

create table if not exists public.shop_payment_receipts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  receipt_number text not null,
  payment_method text not null,
  amount numeric(14, 2) not null,
  received_on date not null,
  reference_text text,
  notes text,
  posted_by uuid not null references public.profiles (id) on delete restrict,
  posted_at timestamptz not null default clock_timestamp(),
  idempotency_key text not null,
  constraint shop_payment_receipts_number_key unique (receipt_number),
  constraint shop_payment_receipts_idempotency_key unique (idempotency_key),
  constraint shop_payment_receipts_method_check check (
    payment_method in ('cash', 'bank', 'upi')
  ),
  constraint shop_payment_receipts_amount_check check (amount > 0),
  constraint shop_payment_receipts_reference_check check (
    reference_text is null
    or char_length(btrim(reference_text)) between 1 and 120
  ),
  constraint shop_payment_receipts_notes_check check (
    notes is null or char_length(btrim(notes)) between 1 and 500
  )
);

create index if not exists shop_payment_receipts_shop_received_idx
  on public.shop_payment_receipts (shop_id, received_on desc);

comment on table public.shop_payment_receipts is
  'Posted customer receipts. Amount cannot be updated after insert; reverse with a later event if needed.';

create sequence if not exists public.shop_payment_receipt_seq as bigint;
revoke all on sequence public.shop_payment_receipt_seq
  from public, anon, authenticated, service_role;

create table if not exists public.shop_financial_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  account_id uuid not null references public.shop_ledger_accounts (id) on delete restrict,
  event_type text not null,
  -- Positive increases what the shop owes; negative decreases (payment/credit).
  signed_amount numeric(14, 2) not null,
  transaction_date date not null,
  reference_number text not null,
  particulars text not null,
  remarks text,
  source_type text,
  source_id uuid,
  receipt_id uuid references public.shop_payment_receipts (id) on delete restrict,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  posted_at timestamptz not null default clock_timestamp(),
  idempotency_key text not null,
  constraint shop_financial_events_type_check check (
    event_type in (
      'opening_balance',
      'invoice_note_reviewed',
      'invoice_note_review_reversed',
      'debit_note_issued',
      'credit_adjustment_approved',
      'payment_receipt'
    )
  ),
  constraint shop_financial_events_idempotency_key unique (idempotency_key),
  constraint shop_financial_events_reference_check check (
    char_length(btrim(reference_number)) between 1 and 80
  ),
  constraint shop_financial_events_particulars_check check (
    char_length(btrim(particulars)) between 1 and 200
  ),
  constraint shop_financial_events_source_shape check (
    (
      event_type = 'opening_balance'
      and source_type is null
      and source_id is null
      and receipt_id is null
    )
    or (
      event_type = 'payment_receipt'
      and source_type = 'payment_receipt'
      and source_id is not null
      and receipt_id = source_id
    )
    or (
      event_type in (
        'invoice_note_reviewed',
        'invoice_note_review_reversed',
        'debit_note_issued',
        'credit_adjustment_approved'
      )
      and source_type is not null
      and source_id is not null
      and receipt_id is null
    )
  )
);

-- One forward event per source document (reversals use a distinct event_type).
create unique index if not exists shop_financial_events_source_forward_uidx
  on public.shop_financial_events (shop_id, event_type, source_id)
  where source_id is not null;

create index if not exists shop_financial_events_shop_date_idx
  on public.shop_financial_events (shop_id, transaction_date, posted_at, id);

comment on table public.shop_financial_events is
  'Append-only shop ledger. Running balance is always sum(signed_amount) ordered by date/posting.';

alter table public.shop_ledger_accounts enable row level security;
alter table public.shop_payment_receipts enable row level security;
alter table public.shop_financial_events enable row level security;

-- No direct client writes; RPCs are security definer.
revoke all on table public.shop_ledger_accounts from public, anon, authenticated;
revoke all on table public.shop_payment_receipts from public, anon, authenticated;
revoke all on table public.shop_financial_events from public, anon, authenticated;
grant select on table public.shop_ledger_accounts to authenticated;
grant select on table public.shop_payment_receipts to authenticated;
grant select on table public.shop_financial_events to authenticated;

drop policy if exists shop_ledger_accounts_select on public.shop_ledger_accounts;
create policy shop_ledger_accounts_select
  on public.shop_ledger_accounts
  for select
  to authenticated
  using (
    (select app_private.has_permission('shops.statement.read'))
    and (select app_private.can_view_shop(shop_id))
  );

drop policy if exists shop_payment_receipts_select on public.shop_payment_receipts;
create policy shop_payment_receipts_select
  on public.shop_payment_receipts
  for select
  to authenticated
  using (
    (select app_private.has_permission('shops.statement.read'))
    and (select app_private.can_view_shop(shop_id))
  );

drop policy if exists shop_financial_events_select on public.shop_financial_events;
create policy shop_financial_events_select
  on public.shop_financial_events
  for select
  to authenticated
  using (
    (select app_private.has_permission('shops.statement.read'))
    and (select app_private.can_view_shop(shop_id))
  );

-- ---------------------------------------------------------------------------
-- Writers
-- ---------------------------------------------------------------------------

create or replace function app_private.ensure_shop_ledger_account(p_shop_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid;
begin
  insert into public.shop_ledger_accounts (shop_id)
  values (p_shop_id)
  on conflict (shop_id) do nothing;

  select shop_ledger_accounts.id
  into account_id
  from public.shop_ledger_accounts
  where shop_ledger_accounts.shop_id = p_shop_id;

  return account_id;
end;
$$;

revoke all on function app_private.ensure_shop_ledger_account(uuid)
  from public, anon, authenticated, service_role;

create or replace function app_private.post_shop_financial_event(
  p_shop_id uuid,
  p_event_type text,
  p_signed_amount numeric,
  p_transaction_date date,
  p_reference_number text,
  p_particulars text,
  p_remarks text,
  p_source_type text,
  p_source_id uuid,
  p_receipt_id uuid,
  p_actor_id uuid,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid;
  event_id uuid;
begin
  if p_shop_id is null or p_actor_id is null then
    raise exception 'shop ledger event requires shop and actor' using errcode = '23514';
  end if;
  if p_signed_amount = 0 then
    raise exception 'shop ledger event amount cannot be zero' using errcode = '23514';
  end if;

  account_id := app_private.ensure_shop_ledger_account(p_shop_id);

  insert into public.shop_financial_events (
    shop_id,
    account_id,
    event_type,
    signed_amount,
    transaction_date,
    reference_number,
    particulars,
    remarks,
    source_type,
    source_id,
    receipt_id,
    actor_id,
    idempotency_key
  )
  values (
    p_shop_id,
    account_id,
    p_event_type,
    round(p_signed_amount, 2),
    p_transaction_date,
    btrim(p_reference_number),
    btrim(p_particulars),
    nullif(btrim(coalesce(p_remarks, '')), ''),
    p_source_type,
    p_source_id,
    p_receipt_id,
    p_actor_id,
    p_idempotency_key
  )
  on conflict (idempotency_key) do nothing
  returning id into event_id;

  if event_id is null then
    select shop_financial_events.id
    into event_id
    from public.shop_financial_events
    where shop_financial_events.idempotency_key = p_idempotency_key;
  end if;

  return event_id;
end;
$$;

revoke all on function app_private.post_shop_financial_event(
  uuid, text, numeric, date, text, text, text, text, uuid, uuid, uuid, text
) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Document ? ledger bridges (triggers keep RPCs thin)
-- ---------------------------------------------------------------------------

create or replace function app_private.shop_ledger_on_invoice_note_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid;
begin
  actor := coalesce(auth.uid(), NEW.reviewed_by, NEW.cancelled_by, NEW.created_by);

  if NEW.status = 'reviewed'
    and OLD.status is distinct from 'reviewed'
    and NEW.grand_total is not null
    and NEW.grand_total > 0
  then
    perform app_private.post_shop_financial_event(
      NEW.shop_id,
      'invoice_note_reviewed',
      NEW.grand_total,
      coalesce(NEW.as_of_date, NEW.reviewed_at::date, current_date),
      NEW.note_number,
      'Invoice note (not a tax invoice)',
      NEW.remarks,
      'invoice_note',
      NEW.id,
      null,
      coalesce(actor, NEW.reviewed_by),
      'invoice_note_reviewed:' || NEW.id::text
    );
  end if;

  -- Cancel after review posts a reversing audit row (never deletes the original).
  if NEW.status = 'cancelled'
    and OLD.status = 'reviewed'
    and NEW.grand_total is not null
    and NEW.grand_total > 0
  then
    perform app_private.post_shop_financial_event(
      NEW.shop_id,
      'invoice_note_review_reversed',
      -NEW.grand_total,
      coalesce(NEW.cancelled_at::date, current_date),
      NEW.note_number,
      'Invoice note review reversed',
      'Cancelled after review',
      'invoice_note',
      NEW.id,
      null,
      coalesce(actor, NEW.cancelled_by),
      'invoice_note_review_reversed:' || NEW.id::text
    );
  end if;

  return NEW;
end;
$$;

drop trigger if exists shop_ledger_invoice_note_aiud on public.invoice_notes;
create trigger shop_ledger_invoice_note_aiud
  after update of status on public.invoice_notes
  for each row
  execute function app_private.shop_ledger_on_invoice_note_change();

create or replace function app_private.shop_ledger_on_credit_adjustment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if NEW.status = 'approved'
    and OLD.status is distinct from 'approved'
    and NEW.adjustment_total is not null
    and NEW.adjustment_total > 0
  then
    perform app_private.post_shop_financial_event(
      NEW.shop_id,
      'credit_adjustment_approved',
      -NEW.adjustment_total,
      coalesce(NEW.approved_at::date, current_date),
      NEW.adjustment_number,
      'Credit adjustment preview (not a GST credit note)',
      NEW.review_reason,
      'credit_adjustment',
      NEW.id,
      null,
      coalesce(auth.uid(), NEW.approved_by, NEW.created_by),
      'credit_adjustment_approved:' || NEW.id::text
    );
  end if;
  return NEW;
end;
$$;

drop trigger if exists shop_ledger_credit_adjustment_aiud on public.invoice_credit_adjustments;
create trigger shop_ledger_credit_adjustment_aiud
  after update of status on public.invoice_credit_adjustments
  for each row
  execute function app_private.shop_ledger_on_credit_adjustment_change();

create or replace function app_private.shop_ledger_on_debit_note_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if NEW.status = 'issued'
    and OLD.status is distinct from 'issued'
    and NEW.grand_total is not null
    and NEW.grand_total > 0
  then
    perform app_private.post_shop_financial_event(
      NEW.shop_id,
      'debit_note_issued',
      NEW.grand_total,
      coalesce(NEW.issued_at::date, current_date),
      NEW.note_number,
      'Debit note (shop return)',
      NEW.notes,
      'debit_note',
      NEW.id,
      null,
      coalesce(auth.uid(), NEW.issued_by, NEW.created_by),
      'debit_note_issued:' || NEW.id::text
    );
  end if;
  return NEW;
end;
$$;

drop trigger if exists shop_ledger_debit_note_aiud on public.shop_return_debit_notes;
create trigger shop_ledger_debit_note_aiud
  after update of status on public.shop_return_debit_notes
  for each row
  execute function app_private.shop_ledger_on_debit_note_change();

-- ---------------------------------------------------------------------------
-- Backfill existing posted documents into the ledger
-- ---------------------------------------------------------------------------

do $$
declare
  note public.invoice_notes;
  adj public.invoice_credit_adjustments;
  debit public.shop_return_debit_notes;
begin
  for note in
    select *
    from public.invoice_notes
    where invoice_notes.status = 'reviewed'
      and invoice_notes.grand_total > 0
  loop
    perform app_private.post_shop_financial_event(
      note.shop_id,
      'invoice_note_reviewed',
      note.grand_total,
      coalesce(note.as_of_date, note.reviewed_at::date, note.created_at::date),
      note.note_number,
      'Invoice note (not a tax invoice)',
      note.remarks,
      'invoice_note',
      note.id,
      null,
      coalesce(note.reviewed_by, note.created_by),
      'invoice_note_reviewed:' || note.id::text
    );
  end loop;

  for adj in
    select *
    from public.invoice_credit_adjustments
    where invoice_credit_adjustments.status = 'approved'
      and invoice_credit_adjustments.adjustment_total > 0
  loop
    perform app_private.post_shop_financial_event(
      adj.shop_id,
      'credit_adjustment_approved',
      -adj.adjustment_total,
      coalesce(adj.approved_at::date, adj.created_at::date),
      adj.adjustment_number,
      'Credit adjustment preview (not a GST credit note)',
      adj.review_reason,
      'credit_adjustment',
      adj.id,
      null,
      coalesce(adj.approved_by, adj.created_by),
      'credit_adjustment_approved:' || adj.id::text
    );
  end loop;

  for debit in
    select *
    from public.shop_return_debit_notes
    where shop_return_debit_notes.status = 'issued'
      and shop_return_debit_notes.grand_total > 0
  loop
    perform app_private.post_shop_financial_event(
      debit.shop_id,
      'debit_note_issued',
      debit.grand_total,
      coalesce(debit.issued_at::date, debit.created_at::date),
      debit.note_number,
      'Debit note (shop return)',
      debit.notes,
      'debit_note',
      debit.id,
      null,
      coalesce(debit.issued_by, debit.created_by),
      'debit_note_issued:' || debit.id::text
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Post payment receipt (Accounts / Admin)
-- ---------------------------------------------------------------------------

create or replace function public.post_shop_payment_receipt(
  p_shop_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_received_on date,
  p_reference_text text default null,
  p_notes text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  cleaned_method text := lower(btrim(coalesce(p_payment_method, '')));
  cleaned_ref text := nullif(btrim(coalesce(p_reference_text, '')), '');
  cleaned_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  idem text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  receipt public.shop_payment_receipts;
  event_id uuid;
  receipt_no text;
begin
  if actor is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (select app_private.has_permission('shops.payments.post')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if not (select app_private.can_view_shop(p_shop_id)) then
    raise exception 'shop not found' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'payment amount must be greater than zero' using errcode = '23514';
  end if;
  if cleaned_method not in ('cash', 'bank', 'upi') then
    raise exception 'payment method must be cash, bank, or upi' using errcode = '23514';
  end if;
  if p_received_on is null then
    raise exception 'received on date is required' using errcode = '23514';
  end if;

  if idem is null then
    idem := 'pay:' || p_shop_id::text || ':' || gen_random_uuid()::text;
  end if;

  select shop_payment_receipts.*
  into receipt
  from public.shop_payment_receipts
  where shop_payment_receipts.idempotency_key = idem;

  if receipt.id is not null then
    return jsonb_build_object(
      'id', receipt.id,
      'shop_id', receipt.shop_id,
      'receipt_number', receipt.receipt_number,
      'payment_method', receipt.payment_method,
      'amount', receipt.amount,
      'received_on', receipt.received_on,
      'reference_text', receipt.reference_text,
      'notes', receipt.notes,
      'posted_at', receipt.posted_at,
      'replayed', true
    );
  end if;

  receipt_no := 'RCPT-' || lpad(nextval('public.shop_payment_receipt_seq')::text, 6, '0');

  insert into public.shop_payment_receipts (
    shop_id,
    receipt_number,
    payment_method,
    amount,
    received_on,
    reference_text,
    notes,
    posted_by,
    idempotency_key
  )
  values (
    p_shop_id,
    receipt_no,
    cleaned_method,
    round(p_amount, 2),
    p_received_on,
    cleaned_ref,
    cleaned_notes,
    actor,
    idem
  )
  returning * into receipt;

  event_id := app_private.post_shop_financial_event(
    p_shop_id,
    'payment_receipt',
    -receipt.amount,
    receipt.received_on,
    receipt.receipt_number,
    'Cash received (' || receipt.payment_method || ')',
    receipt.notes,
    'payment_receipt',
    receipt.id,
    receipt.id,
    actor,
    'payment_receipt:' || receipt.id::text
  );

  perform app_private.write_audit(
    actor,
    'post_shop_payment_receipt',
    'shop_payment_receipts',
    receipt.id,
    jsonb_build_object(
      'shop_id', receipt.shop_id,
      'amount', receipt.amount,
      'method', receipt.payment_method,
      'event_id', event_id
    )
  );

  return jsonb_build_object(
    'id', receipt.id,
    'shop_id', receipt.shop_id,
    'receipt_number', receipt.receipt_number,
    'payment_method', receipt.payment_method,
    'amount', receipt.amount,
    'received_on', receipt.received_on,
    'reference_text', receipt.reference_text,
    'notes', receipt.notes,
    'posted_at', receipt.posted_at,
    'replayed', false
  );
end;
$$;

revoke all on function public.post_shop_payment_receipt(
  uuid, numeric, text, date, text, text, text
) from public, anon;
grant execute on function public.post_shop_payment_receipt(
  uuid, numeric, text, date, text, text, text
) to authenticated;

comment on function public.post_shop_payment_receipt(uuid, numeric, text, date, text, text, text) is
  'Accounts/Admin post a shop receipt onto the append-only sales ledger. Not a tax document.';

-- ---------------------------------------------------------------------------
-- Sales statement reads the auditable ledger (+ pending operational drafts)
-- ---------------------------------------------------------------------------

create or replace function public.get_shop_sales_statement(
  p_shop_id uuid,
  p_from date default null,
  p_to date default null,
  p_search text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  needle text := nullif(pg_catalog.btrim(coalesce(p_search, '')), '');
  shop_row public.shops;
  payload jsonb;
  cash_total numeric;
  outstanding_total numeric;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if not (select app_private.has_permission('shops.statement.read')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  if not (select app_private.can_view_shop(p_shop_id)) then
    raise exception 'shop not found' using errcode = '42501';
  end if;

  select shops.* into shop_row from public.shops where shops.id = p_shop_id;

  payload := (
    with ledger_base as (
      select
        shop_financial_events.id as event_id,
        shop_financial_events.source_id,
        coalesce(shop_financial_events.source_type, shop_financial_events.event_type) as source_type,
        shop_financial_events.transaction_date,
        shop_financial_events.particulars,
        shop_financial_events.reference_number,
        case
          when shop_financial_events.event_type in (
            'invoice_note_reviewed',
            'debit_note_issued',
            'opening_balance'
          ) and shop_financial_events.signed_amount > 0
            then shop_financial_events.signed_amount
          when shop_financial_events.event_type in (
            'credit_adjustment_approved',
            'invoice_note_review_reversed'
          )
            then shop_financial_events.signed_amount
          else null
        end as bill_amount,
        case
          when shop_financial_events.event_type in (
            'invoice_note_reviewed',
            'debit_note_issued',
            'opening_balance',
            'credit_adjustment_approved',
            'invoice_note_review_reversed'
          ) then true
          else false
        end as bill_amount_available,
        case
          when shop_financial_events.event_type = 'payment_receipt'
            then abs(shop_financial_events.signed_amount)
          else null
        end as amount_received,
        (shop_financial_events.event_type = 'payment_receipt') as amount_received_available,
        shop_financial_events.signed_amount,
        shop_financial_events.remarks,
        shop_financial_events.event_type as status,
        case shop_financial_events.event_type
          when 'invoice_note_reviewed' then 'Posted to shop ledger'
          when 'invoice_note_review_reversed' then 'Reversal — cancelled after review'
          when 'debit_note_issued' then 'Posted debit note'
          when 'credit_adjustment_approved' then 'Posted credit adjustment (not GST CN)'
          when 'payment_receipt' then 'Cash received'
          when 'opening_balance' then 'Opening balance'
          else shop_financial_events.event_type
        end as status_label,
        case coalesce(shop_financial_events.source_type, '')
          when 'invoice_note' then '/invoices/' || shop_financial_events.source_id::text
          when 'credit_adjustment' then '/credit-adjustments/' || shop_financial_events.source_id::text
          when 'debit_note' then '/debit-notes/' || shop_financial_events.source_id::text
          else null
        end as href,
        shop_financial_events.posted_at,
        true as on_ledger
      from public.shop_financial_events
      where shop_financial_events.shop_id = p_shop_id
        and (p_from is null or shop_financial_events.transaction_date >= p_from)
        and (p_to is null or shop_financial_events.transaction_date <= p_to)
        and (
          needle is null
          or shop_financial_events.reference_number ilike '%' || needle || '%'
          or shop_financial_events.particulars ilike '%' || needle || '%'
          or coalesce(shop_financial_events.remarks, '') ilike '%' || needle || '%'
        )
    ),
    ledger_ordered as (
      select
        ledger_base.*,
        sum(ledger_base.signed_amount) over (
          order by ledger_base.transaction_date, ledger_base.posted_at, ledger_base.event_id
          rows between unbounded preceding and current row
        ) as running_balance
      from ledger_base
    ),
    -- Pending/operational rows share the same projected columns as ledger rows.
    pending_invoice as (
      select
        invoice_notes.id as source_id,
        'invoice_note'::text as source_type,
        invoice_notes.as_of_date as transaction_date,
        'Invoice note (not a tax invoice)'::text as particulars,
        invoice_notes.note_number as reference_number,
        invoice_notes.grand_total as bill_amount,
        true as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        invoice_notes.remarks,
        invoice_notes.status,
        case invoice_notes.status
          when 'draft' then 'Draft — not yet on ledger'
          when 'submitted' then 'Submitted — not yet on ledger'
          else invoice_notes.status
        end as status_label,
        '/invoices/' || invoice_notes.id::text as href,
        invoice_notes.created_at as posted_at,
        false as on_ledger
      from public.invoice_notes
      where invoice_notes.shop_id = p_shop_id
        and invoice_notes.status in ('draft', 'submitted')
        and (p_from is null or invoice_notes.as_of_date >= p_from)
        and (p_to is null or invoice_notes.as_of_date <= p_to)
        and (
          needle is null
          or invoice_notes.note_number ilike '%' || needle || '%'
          or coalesce(invoice_notes.remarks, '') ilike '%' || needle || '%'
        )
    ),
    pending_debit as (
      select
        shop_return_debit_notes.id as source_id,
        'debit_note'::text as source_type,
        (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
          as transaction_date,
        'Debit note (shop return)'::text as particulars,
        shop_return_debit_notes.note_number as reference_number,
        shop_return_debit_notes.grand_total as bill_amount,
        true as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        shop_return_debit_notes.notes as remarks,
        shop_return_debit_notes.status,
        'Draft debit note — not yet on ledger'::text as status_label,
        '/debit-notes/' || shop_return_debit_notes.id::text as href,
        shop_return_debit_notes.created_at as posted_at,
        false as on_ledger
      from public.shop_return_debit_notes
      where shop_return_debit_notes.shop_id = p_shop_id
        and shop_return_debit_notes.status = 'draft'
        and (select app_private.can_manage_shop_return_debit_notes())
        and (select app_private.can_work_at_branch(shop_return_debit_notes.godown_id))
        and (
          p_from is null
          or (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
            >= p_from
        )
        and (
          p_to is null
          or (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
            <= p_to
        )
        and (
          needle is null
          or shop_return_debit_notes.note_number ilike '%' || needle || '%'
          or coalesce(shop_return_debit_notes.notes, '') ilike '%' || needle || '%'
        )
    ),
    pending_credit as (
      select
        invoice_credit_adjustments.id as source_id,
        'credit_adjustment'::text as source_type,
        invoice_credit_adjustments.created_at::date as transaction_date,
        'Credit adjustment preview (not a GST credit note)'::text as particulars,
        invoice_credit_adjustments.adjustment_number as reference_number,
        invoice_credit_adjustments.adjustment_total as bill_amount,
        true as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        invoice_credit_adjustments.review_reason as remarks,
        invoice_credit_adjustments.status,
        case invoice_credit_adjustments.status
          when 'preview' then 'Prepared — not yet on ledger'
          when 'blocked' then 'Blocked — not yet on ledger'
          else invoice_credit_adjustments.status
        end as status_label,
        '/credit-adjustments/' || invoice_credit_adjustments.id::text as href,
        invoice_credit_adjustments.created_at as posted_at,
        false as on_ledger
      from public.invoice_credit_adjustments
      where invoice_credit_adjustments.shop_id = p_shop_id
        and invoice_credit_adjustments.status in ('preview', 'blocked')
        and (select app_private.can_manage_credit_adjustment())
        and (select app_private.can_work_at_branch(invoice_credit_adjustments.branch_id))
        and (p_from is null or invoice_credit_adjustments.created_at::date >= p_from)
        and (p_to is null or invoice_credit_adjustments.created_at::date <= p_to)
        and (
          needle is null
          or invoice_credit_adjustments.adjustment_number ilike '%' || needle || '%'
          or coalesce(invoice_credit_adjustments.review_reason, '') ilike '%' || needle || '%'
        )
    ),
    delivery_rows as (
      select
        delivery_notes.id as source_id,
        'delivery_note'::text as source_type,
        delivery_notes.created_at::date as transaction_date,
        'Delivery note'::text as particulars,
        delivery_notes.delivery_note_number as reference_number,
        null::numeric as bill_amount,
        false as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        null::text as remarks,
        delivery_notes.status,
        delivery_notes.status as status_label,
        '/deliveries/' || delivery_notes.id::text as href,
        delivery_notes.created_at as posted_at,
        false as on_ledger
      from public.delivery_notes
      where delivery_notes.shop_id = p_shop_id
        and (select app_private.can_view_delivery_note(delivery_notes.id))
        and (p_from is null or delivery_notes.created_at::date >= p_from)
        and (p_to is null or delivery_notes.created_at::date <= p_to)
        and (
          needle is null
          or delivery_notes.delivery_note_number ilike '%' || needle || '%'
        )
    ),
    combined as (
      select
        source_id,
        source_type,
        transaction_date,
        particulars,
        reference_number,
        bill_amount,
        bill_amount_available,
        amount_received,
        amount_received_available,
        running_balance,
        remarks,
        status,
        status_label,
        href,
        posted_at,
        on_ledger
      from ledger_ordered
      union all
      select * from pending_invoice
      union all
      select * from pending_debit
      union all
      select * from pending_credit
      union all
      select * from delivery_rows
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'source_type', combined.source_type,
          'source_id', combined.source_id,
          'transaction_date', combined.transaction_date,
          'particulars', combined.particulars,
          'reference_number', combined.reference_number,
          'bill_amount', combined.bill_amount,
          'bill_amount_available', combined.bill_amount_available,
          'amount_received', combined.amount_received,
          'amount_received_available', combined.amount_received_available,
          'running_balance', combined.running_balance,
          'running_balance_available', combined.on_ledger,
          'acknowledgement', null,
          'remarks', combined.remarks,
          'status', combined.status,
          'status_label', combined.status_label,
          'href', combined.href,
          'on_ledger', combined.on_ledger
        )
        order by combined.transaction_date, combined.on_ledger desc, combined.posted_at, combined.source_id
      ),
      '[]'::jsonb
    )
    from combined
  );

  select coalesce(sum(abs(shop_financial_events.signed_amount)), 0)
  into cash_total
  from public.shop_financial_events
  where shop_financial_events.shop_id = p_shop_id
    and shop_financial_events.event_type = 'payment_receipt'
    and (p_from is null or shop_financial_events.transaction_date >= p_from)
    and (p_to is null or shop_financial_events.transaction_date <= p_to);

  select coalesce(sum(shop_financial_events.signed_amount), 0)
  into outstanding_total
  from public.shop_financial_events
  where shop_financial_events.shop_id = p_shop_id
    and (p_to is null or shop_financial_events.transaction_date <= p_to);

  return jsonb_build_object(
    'shop', jsonb_build_object(
      'id', shop_row.id,
      'name', shop_row.name,
      'phone', shop_row.phone,
      'address', shop_row.address,
      'is_active', shop_row.is_active
    ),
    'watermark', 'SHOP SALES LEDGER — AUDIT COPY — NOT A TAX LEDGER',
    'payment_accounting', jsonb_build_object(
      'available', true,
      'received_available', true,
      'outstanding_available', true,
      'reason', 'Operational shop ledger with posted bills, credits, debit notes, and receipts. Not a statutory GST tax ledger.'
    ),
    'entries', payload,
    'summary', jsonb_build_object(
      'invoice_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
      ),
      'delivery_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'delivery_note'
      ),
      'credit_adjustment_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'credit_adjustment'
      ),
      'debit_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'debit_note'
      ),
      'payment_receipt_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'payment_receipt'
      ),
      'reviewed_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
          and (item ->> 'on_ledger')::boolean
      ),
      'submitted_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
          and item ->> 'status' = 'submitted'
      ),
      'draft_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
          and item ->> 'status' = 'draft'
      ),
      'credit_adjustment_preview_total', (
        select case when count(*) = 0 then null else sum(abs((item ->> 'bill_amount')::numeric)) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'credit_adjustment'
      ),
      'debit_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'debit_note'
      ),
      'amount_received_total', cash_total,
      'outstanding_total', outstanding_total
    )
  );
end;
$$;

comment on function public.get_shop_sales_statement(uuid, date, date, text) is
  'Requires shops.statement.read. Returns the auditable shop sales ledger (bills, credits, debit notes, receipts) with running balance, plus pending operational drafts.';

notify pgrst, 'reload schema';

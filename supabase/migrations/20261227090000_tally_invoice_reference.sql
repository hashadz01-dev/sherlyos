-- Official sales-invoice reference from TallyPrime.
-- TallyPrime issues and numbers the invoice. SherlysOS records that number against
-- the reviewed note and freezes what the bill prints. It never allocates a number.

-- Accounts prepares GST records; an Admin approves them. The statutory_verifier
-- role cannot be assigned from the app, so approval was unreachable.
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'statutory.config.verify'
where roles.code = 'admin'
on conflict do nothing;

create table if not exists public.tally_invoice_references (
  id uuid primary key default gen_random_uuid(),
  invoice_note_id uuid not null references public.invoice_notes (id) on delete restrict,
  invoice_number text not null,
  invoice_date date not null,
  invoice_total numeric(14, 2) not null,
  is_e_invoice boolean not null default false,
  tax_snapshot jsonb not null,
  seller_snapshot jsonb not null,
  shop_tax_snapshot jsonb not null,
  recorded_at timestamptz not null default pg_catalog.clock_timestamp(),
  recorded_by uuid not null references public.profiles (id) on delete restrict,
  removed_at timestamptz,
  removed_by uuid references public.profiles (id) on delete restrict,
  removal_reason text,
  -- CGST Rule 46(b): at most 16 letters, digits, hyphens, or slashes.
  constraint tally_invoice_number_shape check (invoice_number ~ '^[A-Z0-9/-]{1,16}$'),
  constraint tally_invoice_total_positive check (invoice_total > 0),
  constraint tally_invoice_removal_complete check (
    (removed_at is null) = (removed_by is null)
    and (removed_at is null) = (removal_reason is null)
  )
);

create unique index if not exists tally_invoice_references_note_uidx
  on public.tally_invoice_references (invoice_note_id) where removed_at is null;
create unique index if not exists tally_invoice_references_number_uidx
  on public.tally_invoice_references (invoice_number) where removed_at is null;

alter table public.tally_invoice_references enable row level security;
alter table public.tally_invoice_references force row level security;
revoke all on table public.tally_invoice_references
  from public, anon, authenticated, service_role;

-- A numbered bill cannot be cancelled underneath its Tally invoice.
create or replace function app_private.guard_tally_numbered_note()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and exists (
    select 1 from public.tally_invoice_references
    where tally_invoice_references.invoice_note_id = old.id
      and tally_invoice_references.removed_at is null
  ) then
    raise exception 'this bill has a Tally invoice number; cancel it in Tally and remove the number first'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function app_private.guard_tally_numbered_note()
  from public, anon, authenticated, service_role;

drop trigger if exists invoice_notes_tally_guard on public.invoice_notes;
create trigger invoice_notes_tally_guard
  before update on public.invoice_notes
  for each row execute function app_private.guard_tally_numbered_note();

create or replace function app_private.company_bill_details()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'bank_branch', max(app_configuration.value #>> '{}')
      filter (where app_configuration.key = 'company.bank_branch'),
    'payment_qr', max(app_configuration.value #>> '{}')
      filter (where app_configuration.key = 'company.payment_qr')
  )
  from public.app_configuration
  where app_configuration.key in ('company.bank_branch', 'company.payment_qr');
$$;

revoke all on function app_private.company_bill_details()
  from public, anon, authenticated, service_role;

create or replace function public.get_company_bill_details()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (app_private.can_view_invoice_note() or app_private.can_read_statutory_config()) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return app_private.company_bill_details();
end;
$$;

create or replace function public.set_company_bill_details(
  p_bank_branch text,
  p_payment_qr text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  branch_name text := btrim(coalesce(p_bank_branch, ''));
  qr text := btrim(coalesce(p_payment_qr, ''));
begin
  if not app_private.can_verify_statutory_config() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if char_length(branch_name) > 80 then
    raise exception 'bank branch is too long' using errcode = '23514';
  end if;
  if qr <> '' and (
    char_length(qr) > 600
    or (qr !~ '^000201.*6304[0-9A-F]{4}$' and qr !~ '^upi://pay\?')
  ) then
    raise exception 'payment QR must be the text of a bank or UPI payment QR'
      using errcode = '23514';
  end if;

  insert into public.app_configuration (key, value, description)
  values
    ('company.bank_branch', to_jsonb(branch_name), 'Bank branch printed on the sales bill.'),
    ('company.payment_qr', to_jsonb(qr), 'Text of the payment QR printed on the sales bill.')
  on conflict (key) do update set value = excluded.value;

  perform app_private.write_audit(
    auth.uid(), 'set_company_bill_details', 'app_configuration', null,
    jsonb_build_object('bank_branch', branch_name, 'payment_qr', qr)
  );
  return app_private.company_bill_details();
end;
$$;

create or replace function public.get_tally_invoice_reference(p_invoice_note_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  note public.invoice_notes;
begin
  if not (
    app_private.has_permission('invoice_notes.prepare')
    or app_private.has_permission('invoices.review')
  ) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into note from public.invoice_notes where invoice_notes.id = p_invoice_note_id;
  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;
  if not app_private.can_work_at_branch(note.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return (
    select to_jsonb(reference)
    from public.tally_invoice_references reference
    where reference.invoice_note_id = note.id
      and reference.removed_at is null
  );
end;
$$;

create or replace function public.record_tally_invoice_reference(
  p_invoice_note_id uuid,
  p_expected_version integer,
  p_invoice_number text,
  p_invoice_date date,
  p_invoice_total numeric,
  p_is_e_invoice boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  note public.invoice_notes;
  tax jsonb;
  cleaned text := upper(btrim(coalesce(p_invoice_number, '')));
  reference_id uuid;
begin
  if not app_private.has_permission('invoices.review') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into note
  from public.invoice_notes
  where invoice_notes.id = p_invoice_note_id
  for update;
  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;
  if not app_private.can_work_at_branch(note.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if note.version is distinct from p_expected_version then
    raise exception 'invoice note was changed by someone else' using errcode = 'PT409';
  end if;
  if note.status is distinct from 'reviewed' then
    raise exception 'review the bill before adding its Tally invoice number'
      using errcode = '23514';
  end if;
  if exists (
    select 1 from public.tally_invoice_references
    where tally_invoice_references.invoice_note_id = note.id
      and tally_invoice_references.removed_at is null
  ) then
    raise exception 'this bill already has a Tally invoice number' using errcode = '23505';
  end if;
  if cleaned !~ '^[A-Z0-9/-]{1,16}$' then
    raise exception 'invoice number must be 1 to 16 letters, digits, hyphens, or slashes'
      using errcode = '23514';
  end if;
  if exists (
    select 1 from public.tally_invoice_references
    where tally_invoice_references.invoice_number = cleaned
      and tally_invoice_references.removed_at is null
  ) then
    raise exception 'Tally invoice number % is already on another bill', cleaned
      using errcode = '23505';
  end if;
  if p_invoice_date is null
    or p_invoice_date > (clock_timestamp() at time zone 'Asia/Kolkata')::date
  then
    raise exception 'enter the invoice date shown in Tally' using errcode = '23514';
  end if;

  tax := public.get_invoice_tax_preview(note.id);
  if coalesce((tax ->> 'calculated')::boolean, false) is not true
    or coalesce((tax ->> 'stale')::boolean, true)
  then
    raise exception 'refresh the GST on this bill before adding its Tally invoice number'
      using errcode = '23514';
  end if;
  -- Tally may round to the rupee. Anything larger means the two bills differ.
  if p_invoice_total is null
    or abs(p_invoice_total - (tax ->> 'invoice_total')::numeric) >= 1
  then
    raise exception 'Tally total % does not match this bill (%)',
      coalesce(p_invoice_total::text, 'is missing'), tax ->> 'invoice_total'
      using errcode = '23514';
  end if;

  insert into public.tally_invoice_references (
    invoice_note_id, invoice_number, invoice_date, invoice_total, is_e_invoice,
    tax_snapshot, seller_snapshot, shop_tax_snapshot, recorded_by
  )
  select
    note.id, cleaned, p_invoice_date, p_invoice_total, coalesce(p_is_e_invoice, false),
    tax, to_jsonb(seller), to_jsonb(shop_tax), auth.uid()
  from public.invoice_tax_previews preview
  join public.statutory_seller_identities seller on seller.id = preview.seller_identity_id
  join public.shop_tax_identities shop_tax on shop_tax.id = preview.shop_tax_id
  where preview.id = (tax ->> 'id')::uuid
  returning id into reference_id;
  if reference_id is null then
    raise exception 'seller or shop GST details are missing' using errcode = '23514';
  end if;

  perform app_private.write_audit(
    auth.uid(), 'record_tally_invoice_reference', 'tally_invoice_references', reference_id,
    jsonb_build_object(
      'note_number', note.note_number,
      'invoice_number', cleaned,
      'invoice_total', p_invoice_total
    )
  );
  return public.get_tally_invoice_reference(note.id);
end;
$$;

create or replace function public.remove_tally_invoice_reference(
  p_invoice_note_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  note public.invoice_notes;
  removed public.tally_invoice_references;
  cleaned_reason text;
begin
  if not app_private.has_permission('invoices.review') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  cleaned_reason := app_private.clean_required_order_text(p_reason, 500);
  select * into note
  from public.invoice_notes
  where invoice_notes.id = p_invoice_note_id
  for update;
  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;
  if not app_private.can_work_at_branch(note.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  update public.tally_invoice_references
  set
    removed_at = clock_timestamp(),
    removed_by = auth.uid(),
    removal_reason = cleaned_reason
  where tally_invoice_references.invoice_note_id = note.id
    and tally_invoice_references.removed_at is null
  returning * into removed;
  if removed.id is null then
    raise exception 'this bill has no Tally invoice number' using errcode = 'P0002';
  end if;
  perform app_private.write_audit(
    auth.uid(), 'remove_tally_invoice_reference', 'tally_invoice_references', removed.id,
    jsonb_build_object('invoice_number', removed.invoice_number, 'reason', cleaned_reason)
  );
end;
$$;

revoke all on function public.get_company_bill_details() from public, anon;
revoke all on function public.set_company_bill_details(text, text) from public, anon;
revoke all on function public.get_tally_invoice_reference(uuid) from public, anon;
revoke all on function public.record_tally_invoice_reference(uuid, integer, text, date, numeric, boolean)
  from public, anon;
revoke all on function public.remove_tally_invoice_reference(uuid, text) from public, anon;
grant execute on function public.get_company_bill_details() to authenticated;
grant execute on function public.set_company_bill_details(text, text) to authenticated;
grant execute on function public.get_tally_invoice_reference(uuid) to authenticated;
grant execute on function public.record_tally_invoice_reference(uuid, integer, text, date, numeric, boolean)
  to authenticated;
grant execute on function public.remove_tally_invoice_reference(uuid, text) to authenticated;

comment on table public.tally_invoice_references is
  'Official TallyPrime sales-invoice numbers per reviewed note, with the printed GST, seller, and customer details frozen.';

notify pgrst, 'reload schema';

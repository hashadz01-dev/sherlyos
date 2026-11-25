-- Archived copy of an already-applied development-cloud migration statement.
-- Do not move this file into supabase/migrations and do not apply it again.
-- Cloud version: 20261125120000 (local source: 20261125130000_shop_document_send.sql)
-- Shop communication + manual "Send to shop" for ledger documents (email via Resend).
-- WhatsApp / GoSales stays for a later phase. Auto-send is not enabled.

-- ---------------------------------------------------------------------------
-- Shop contact / preferred channel
-- ---------------------------------------------------------------------------

alter table public.shops
  add column if not exists email text,
  add column if not exists preferred_channel text not null default 'email',
  add column if not exists whatsapp_phone text;

alter table public.shops
  drop constraint if exists shops_email_shape;

alter table public.shops
  add constraint shops_email_shape check (
    email is null
    or (
      char_length(email) between 3 and 320
      and email = lower(btrim(email))
      and strpos(email, '@') >= 2
    )
  );

alter table public.shops
  drop constraint if exists shops_preferred_channel_check;

alter table public.shops
  add constraint shops_preferred_channel_check check (
    preferred_channel in ('email', 'whatsapp', 'both')
  );

alter table public.shops
  drop constraint if exists shops_whatsapp_phone_shape;

alter table public.shops
  add constraint shops_whatsapp_phone_shape check (
    whatsapp_phone is null
    or (
      char_length(whatsapp_phone) between 7 and 24
      and whatsapp_phone = btrim(whatsapp_phone)
    )
  );

comment on column public.shops.email is
  'Shopkeeper email for document delivery. Optional until onboarding fills it.';
comment on column public.shops.preferred_channel is
  'How to reach the shopkeeper: email, whatsapp, or both. WhatsApp send is not wired yet.';
comment on column public.shops.whatsapp_phone is
  'WhatsApp destination for later GoSales integration. Unused while channel is email-only.';

-- ---------------------------------------------------------------------------
-- Permission: Accounts + Admin may queue/send and see failures
-- ---------------------------------------------------------------------------

insert into public.permissions (code, description)
values (
  'shops.document_send',
  'Queue and send shop ledger documents (invoice notes, debit notes) to the shopkeeper. View send failures.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'shops.document_send'
where roles.code in ('admin', 'accounts')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Dispatch log
-- ---------------------------------------------------------------------------

create table if not exists public.shop_document_dispatches (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete restrict,
  source_type text not null,
  source_id uuid not null,
  channel text not null default 'email',
  status text not null default 'queued',
  recipient text,
  subject text,
  reference_number text,
  provider text,
  provider_message_id text,
  error_message text,
  requested_by uuid references public.profiles (id) on delete set null,
  sent_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint shop_document_dispatches_source_type_check check (
    source_type in ('invoice_note', 'debit_note')
  ),
  constraint shop_document_dispatches_channel_check check (
    channel in ('email', 'whatsapp')
  ),
  constraint shop_document_dispatches_status_check check (
    status in ('queued', 'sending', 'sent', 'failed')
  )
);

create index if not exists shop_document_dispatches_shop_created_idx
  on public.shop_document_dispatches (shop_id, created_at desc);

create index if not exists shop_document_dispatches_source_idx
  on public.shop_document_dispatches (source_type, source_id, created_at desc);

create trigger shop_document_dispatches_set_updated_at
  before update on public.shop_document_dispatches
  for each row execute function app_private.set_updated_at();

comment on table public.shop_document_dispatches is
  'Manual (and later automatic) sends of shop ledger documents. Accounts/Admin only.';

alter table public.shop_document_dispatches enable row level security;

drop policy if exists shop_document_dispatches_select_senders on public.shop_document_dispatches;
create policy shop_document_dispatches_select_senders
  on public.shop_document_dispatches
  for select
  to authenticated
  using ((select app_private.has_permission('shops.document_send')));

revoke all on table public.shop_document_dispatches from public, anon, authenticated;
grant select on table public.shop_document_dispatches to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.can_send_shop_documents()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('shops.document_send');
$$;

revoke all on function app_private.can_send_shop_documents()
  from public, anon, authenticated, service_role;

create or replace function app_private.assert_shop_document_sendable(
  p_source_type text,
  p_source_id uuid,
  p_shop_id uuid
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  note_shop uuid;
  note_status text;
  note_number text;
begin
  if p_source_type = 'invoice_note' then
    select invoice_notes.shop_id, invoice_notes.status, invoice_notes.note_number
      into note_shop, note_status, note_number
    from public.invoice_notes
    where invoice_notes.id = p_source_id;

    if note_shop is null then
      raise exception 'invoice note not found' using errcode = 'P0001';
    end if;
    if note_shop is distinct from p_shop_id then
      raise exception 'document does not belong to this shop' using errcode = 'P0001';
    end if;
    if note_status is distinct from 'reviewed' then
      raise exception 'only reviewed invoice notes can be sent to the shop' using errcode = 'P0001';
    end if;
    return;
  end if;

  if p_source_type = 'debit_note' then
    select shop_return_debit_notes.shop_id, shop_return_debit_notes.status, shop_return_debit_notes.note_number
      into note_shop, note_status, note_number
    from public.shop_return_debit_notes
    where shop_return_debit_notes.id = p_source_id;

    if note_shop is null then
      raise exception 'debit note not found' using errcode = 'P0001';
    end if;
    if note_shop is distinct from p_shop_id then
      raise exception 'document does not belong to this shop' using errcode = 'P0001';
    end if;
    if note_status is distinct from 'issued' then
      raise exception 'only issued debit notes can be sent to the shop' using errcode = 'P0001';
    end if;
    return;
  end if;

  raise exception 'unsupported document type for send' using errcode = 'P0001';
end;
$$;

revoke all on function app_private.assert_shop_document_sendable(text, uuid, uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Recreate create_shop / update_shop with email + channel (3-arg calls still work)
-- ---------------------------------------------------------------------------

drop function if exists public.create_shop(text, text, text);

create or replace function public.create_shop(
  shop_name text,
  shop_phone text,
  shop_address text,
  shop_email text default null,
  shop_preferred_channel text default 'email',
  shop_whatsapp_phone text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
  channel text := coalesce(nullif(btrim(shop_preferred_channel), ''), 'email');
begin
  perform app_private.assert_permission('shops.assign');

  if channel not in ('email', 'whatsapp', 'both') then
    raise exception 'preferred channel is invalid' using errcode = '23514';
  end if;

  insert into public.shops (name, phone, address, email, preferred_channel, whatsapp_phone)
  values (
    app_private.clean_required_name(shop_name),
    app_private.clean_optional_phone(shop_phone),
    app_private.clean_optional_text(shop_address, 400),
    app_private.clean_optional_email(shop_email),
    channel,
    app_private.clean_optional_phone(shop_whatsapp_phone)
  )
  returning id into created_id;

  perform app_private.write_audit(
    auth.uid(),
    'create_shop',
    'shops',
    created_id,
    pg_catalog.jsonb_build_object(
      'name', app_private.clean_required_name(shop_name),
      'preferred_channel', channel
    )
  );

  return created_id;
end;
$$;

drop function if exists public.update_shop(uuid, text, text, text);

create or replace function public.update_shop(
  target_shop uuid,
  shop_name text,
  shop_phone text,
  shop_address text,
  shop_email text default null,
  shop_preferred_channel text default 'email',
  shop_whatsapp_phone text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  channel text := coalesce(nullif(btrim(shop_preferred_channel), ''), 'email');
begin
  perform app_private.assert_permission('shops.manage');

  if not app_private.has_permission('shops.assign')
    and not app_private.shop_assignment_is_active(target_shop, auth.uid())
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if channel not in ('email', 'whatsapp', 'both') then
    raise exception 'preferred channel is invalid' using errcode = '23514';
  end if;

  update public.shops
  set
    name = app_private.clean_required_name(shop_name),
    phone = app_private.clean_optional_phone(shop_phone),
    address = app_private.clean_optional_text(shop_address, 400),
    email = app_private.clean_optional_email(shop_email),
    preferred_channel = channel,
    whatsapp_phone = app_private.clean_optional_phone(shop_whatsapp_phone)
  where shops.id = target_shop;

  if not found then
    raise exception 'shop not found' using errcode = '42501';
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'update_shop',
    'shops',
    target_shop,
    pg_catalog.jsonb_build_object(
      'name', app_private.clean_required_name(shop_name),
      'preferred_channel', channel
    )
  );
end;
$$;

revoke all on function public.create_shop(text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_shop(text, text, text, text, text, text)
  to authenticated;

revoke all on function public.update_shop(uuid, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.update_shop(uuid, text, text, text, text, text, text)
  to authenticated;

comment on function public.create_shop(text, text, text, text, text, text) is
  'Requires shops.assign. Stores optional shopkeeper email and preferred channel for document delivery.';

comment on function public.update_shop(uuid, text, text, text, text, text, text) is
  'Requires shops.manage (+ assign or active assignment). Updates contact and preferred channel.';

-- ---------------------------------------------------------------------------
-- Queue a manual send
-- ---------------------------------------------------------------------------

create or replace function public.request_shop_document_send(
  p_shop_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_channel text default 'email'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  shop_row public.shops%rowtype;
  channel text := coalesce(nullif(btrim(p_channel), ''), 'email');
  ref_number text;
  recipient text;
  subject_text text;
  dispatch_id uuid;
begin
  if not (select app_private.can_send_shop_documents()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if channel is distinct from 'email' then
    raise exception 'only email send is available for now' using errcode = 'P0001';
  end if;

  select * into shop_row from public.shops where shops.id = p_shop_id;
  if shop_row.id is null then
    raise exception 'shop not found' using errcode = 'P0001';
  end if;

  perform app_private.assert_shop_document_sendable(p_source_type, p_source_id, p_shop_id);

  if shop_row.preferred_channel = 'whatsapp' then
    raise exception 'this shop is set to WhatsApp only; email send is blocked until GoSales is wired'
      using errcode = 'P0001';
  end if;

  recipient := shop_row.email;
  if recipient is null or recipient = '' then
    raise exception 'add a shop email before sending documents' using errcode = 'P0001';
  end if;

  if p_source_type = 'invoice_note' then
    select invoice_notes.note_number into ref_number
    from public.invoice_notes
    where invoice_notes.id = p_source_id;
    subject_text := 'Invoice note ' || coalesce(ref_number, '') || ' — ' || shop_row.name;
  else
    select shop_return_debit_notes.note_number into ref_number
    from public.shop_return_debit_notes
    where shop_return_debit_notes.id = p_source_id;
    subject_text := 'Debit note ' || coalesce(ref_number, '') || ' — ' || shop_row.name;
  end if;

  insert into public.shop_document_dispatches (
    shop_id,
    source_type,
    source_id,
    channel,
    status,
    recipient,
    subject,
    reference_number,
    requested_by
  )
  values (
    p_shop_id,
    p_source_type,
    p_source_id,
    channel,
    'queued',
    recipient,
    subject_text,
    ref_number,
    auth.uid()
  )
  returning id into dispatch_id;

  perform app_private.write_audit(
    auth.uid(),
    'request_shop_document_send',
    'shop_document_dispatches',
    dispatch_id,
    pg_catalog.jsonb_build_object(
      'shop_id', p_shop_id,
      'source_type', p_source_type,
      'source_id', p_source_id,
      'channel', channel,
      'recipient', recipient
    )
  );

  return pg_catalog.jsonb_build_object(
    'id', dispatch_id,
    'shop_id', p_shop_id,
    'source_type', p_source_type,
    'source_id', p_source_id,
    'channel', channel,
    'status', 'queued',
    'recipient', recipient,
    'subject', subject_text,
    'reference_number', ref_number,
    'shop_name', shop_row.name
  );
end;
$$;

revoke all on function public.request_shop_document_send(uuid, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.request_shop_document_send(uuid, text, uuid, text)
  to authenticated;

comment on function public.request_shop_document_send(uuid, text, uuid, text) is
  'Accounts/Admin queue a manual email send for a reviewed invoice note or issued debit note.';

-- ---------------------------------------------------------------------------
-- Complete / fail a dispatch (caller must hold shops.document_send)
-- ---------------------------------------------------------------------------

create or replace function public.complete_shop_document_dispatch(
  p_dispatch_id uuid,
  p_status text,
  p_provider text default null,
  p_provider_message_id text default null,
  p_error_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.shop_document_dispatches%rowtype;
  next_status text := btrim(p_status);
begin
  if not (select app_private.can_send_shop_documents()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if next_status not in ('sending', 'sent', 'failed') then
    raise exception 'invalid dispatch status' using errcode = 'P0001';
  end if;

  select * into row
  from public.shop_document_dispatches
  where shop_document_dispatches.id = p_dispatch_id
  for update;

  if row.id is null then
    raise exception 'dispatch not found' using errcode = 'P0001';
  end if;

  update public.shop_document_dispatches
  set
    status = next_status,
    provider = coalesce(nullif(btrim(p_provider), ''), provider),
    provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
    error_message = case
      when next_status = 'failed' then nullif(btrim(coalesce(p_error_message, '')), '')
      when next_status = 'sent' then null
      else error_message
    end,
    sent_at = case when next_status = 'sent' then pg_catalog.now() else sent_at end
  where shop_document_dispatches.id = p_dispatch_id
  returning * into row;

  return pg_catalog.jsonb_build_object(
    'id', row.id,
    'status', row.status,
    'recipient', row.recipient,
    'provider_message_id', row.provider_message_id,
    'error_message', row.error_message,
    'sent_at', row.sent_at
  );
end;
$$;

revoke all on function public.complete_shop_document_dispatch(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_shop_document_dispatch(uuid, text, text, text, text)
  to authenticated;

comment on function public.complete_shop_document_dispatch(uuid, text, text, text, text) is
  'Marks a queued shop document dispatch as sending, sent, or failed. Accounts/Admin only.';

-- ---------------------------------------------------------------------------
-- List recent dispatches for a shop (ledger UI)
-- ---------------------------------------------------------------------------

create or replace function public.list_shop_document_dispatches(
  p_shop_id uuid,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  lim integer := greatest(1, least(coalesce(p_limit, 100), 500));
begin
  if not (select app_private.can_send_shop_documents()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if not exists (select 1 from public.shops where shops.id = p_shop_id) then
    raise exception 'shop not found' using errcode = 'P0001';
  end if;

  return coalesce(
    (
      select pg_catalog.jsonb_agg(row_json order by sort_at desc)
      from (
        select
          pg_catalog.jsonb_build_object(
            'id', d.id,
            'shop_id', d.shop_id,
            'source_type', d.source_type,
            'source_id', d.source_id,
            'channel', d.channel,
            'status', d.status,
            'recipient', d.recipient,
            'subject', d.subject,
            'reference_number', d.reference_number,
            'error_message', d.error_message,
            'provider_message_id', d.provider_message_id,
            'sent_at', d.sent_at,
            'created_at', d.created_at
          ) as row_json,
          d.created_at as sort_at
        from public.shop_document_dispatches d
        where d.shop_id = p_shop_id
        order by d.created_at desc
        limit lim
      ) ranked
    ),
    '[]'::jsonb
  );
end;
$$;

revoke all on function public.list_shop_document_dispatches(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.list_shop_document_dispatches(uuid, integer)
  to authenticated;

comment on function public.list_shop_document_dispatches(uuid, integer) is
  'Accounts/Admin list of document send attempts for one shop ledger.';

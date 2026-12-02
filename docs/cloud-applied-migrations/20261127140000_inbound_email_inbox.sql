-- Ops email inbox: store Resend inbound messages (Jeffin forward → inbound subdomain).
-- Sending stays on verified hashadz.com; receiving uses inbound.hashadz.com MX only.

-- ---------------------------------------------------------------------------
-- Permission: Accounts / Admin / Office Manager may read and scrutinize mail
-- ---------------------------------------------------------------------------

insert into public.permissions (code, description)
values (
  'emails.inbox.read',
  'View inbound company email (order enquiries) and mark messages reviewed.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'emails.inbox.read'
where roles.code in ('admin', 'accounts', 'office_manager')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------------

create table if not exists public.inbound_emails (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'resend',
  provider_email_id text not null,
  message_id text,
  direction text not null default 'inbound',
  from_address text not null,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  subject text,
  text_body text,
  html_body text,
  received_at timestamptz not null default pg_catalog.now(),
  attachment_count integer not null default 0,
  attachments jsonb not null default '[]'::jsonb,
  headers jsonb not null default '{}'::jsonb,
  raw_webhook jsonb,
  -- Lightweight scrutiny fields for order-enquiry triage
  extracted jsonb not null default '{}'::jsonb,
  review_status text not null default 'new',
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint inbound_emails_provider_email_id_unique unique (provider, provider_email_id),
  constraint inbound_emails_direction_check check (
    direction in ('inbound', 'outbound')
  ),
  constraint inbound_emails_review_status_check check (
    review_status in ('new', 'reviewed', 'ignored')
  ),
  constraint inbound_emails_attachment_count_nonneg check (attachment_count >= 0)
);

create index if not exists inbound_emails_received_at_idx
  on public.inbound_emails (received_at desc);

create index if not exists inbound_emails_review_status_idx
  on public.inbound_emails (review_status, received_at desc);

create index if not exists inbound_emails_from_address_idx
  on public.inbound_emails (lower(from_address));

create trigger inbound_emails_set_updated_at
  before update on public.inbound_emails
  for each row execute function app_private.set_updated_at();

comment on table public.inbound_emails is
  'Company inbound mail captured from Resend webhooks (Jeffin forward / inbound subdomain).';

alter table public.inbound_emails enable row level security;

drop policy if exists inbound_emails_select_ops on public.inbound_emails;
create policy inbound_emails_select_ops
  on public.inbound_emails
  for select
  to authenticated
  using ((select app_private.has_permission('emails.inbox.read')));

revoke all on table public.inbound_emails from public, anon, authenticated;
grant select on table public.inbound_emails to authenticated;

-- ---------------------------------------------------------------------------
-- Upsert from Edge Function (service role only)
-- ---------------------------------------------------------------------------

create or replace function public.upsert_inbound_email(
  p_provider text,
  p_provider_email_id text,
  p_message_id text,
  p_from_address text,
  p_to_addresses text[],
  p_cc_addresses text[],
  p_subject text,
  p_text_body text,
  p_html_body text,
  p_received_at timestamptz,
  p_attachment_count integer,
  p_attachments jsonb,
  p_headers jsonb,
  p_raw_webhook jsonb,
  p_extracted jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(nullif(btrim(p_provider), ''), '') is null
     or coalesce(nullif(btrim(p_provider_email_id), ''), '') is null then
    raise exception 'provider and provider_email_id are required' using errcode = '22023';
  end if;

  insert into public.inbound_emails (
    provider,
    provider_email_id,
    message_id,
    from_address,
    to_addresses,
    cc_addresses,
    subject,
    text_body,
    html_body,
    received_at,
    attachment_count,
    attachments,
    headers,
    raw_webhook,
    extracted
  )
  values (
    lower(btrim(p_provider)),
    btrim(p_provider_email_id),
    nullif(btrim(coalesce(p_message_id, '')), ''),
    lower(btrim(p_from_address)),
    coalesce(p_to_addresses, '{}'),
    coalesce(p_cc_addresses, '{}'),
    nullif(btrim(coalesce(p_subject, '')), ''),
    p_text_body,
    p_html_body,
    coalesce(p_received_at, pg_catalog.now()),
    greatest(coalesce(p_attachment_count, 0), 0),
    coalesce(p_attachments, '[]'::jsonb),
    coalesce(p_headers, '{}'::jsonb),
    p_raw_webhook,
    coalesce(p_extracted, '{}'::jsonb)
  )
  on conflict (provider, provider_email_id) do update set
    message_id = excluded.message_id,
    from_address = excluded.from_address,
    to_addresses = excluded.to_addresses,
    cc_addresses = excluded.cc_addresses,
    subject = excluded.subject,
    text_body = excluded.text_body,
    html_body = excluded.html_body,
    received_at = excluded.received_at,
    attachment_count = excluded.attachment_count,
    attachments = excluded.attachments,
    headers = excluded.headers,
    raw_webhook = excluded.raw_webhook,
    extracted = excluded.extracted,
    updated_at = pg_catalog.now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.upsert_inbound_email(
  text, text, text, text, text[], text[], text, text, text, timestamptz,
  integer, jsonb, jsonb, jsonb, jsonb
) from public, anon, authenticated;
-- Invoked only by the Edge Function with the service role key.

grant execute on function public.upsert_inbound_email(
  text, text, text, text, text[], text[], text, text, text, timestamptz,
  integer, jsonb, jsonb, jsonb, jsonb
) to service_role;

-- ---------------------------------------------------------------------------
-- Ops review
-- ---------------------------------------------------------------------------

create or replace function public.review_inbound_email(
  p_email_id uuid,
  p_review_status text,
  p_review_notes text default null
)
returns public.inbound_emails
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.inbound_emails;
begin
  if not app_private.has_permission('emails.inbox.read') then
    raise exception 'Not allowed to review inbound email' using errcode = '42501';
  end if;

  if p_review_status not in ('new', 'reviewed', 'ignored') then
    raise exception 'Invalid review status' using errcode = '22023';
  end if;

  update public.inbound_emails
  set
    review_status = p_review_status,
    review_notes = nullif(btrim(coalesce(p_review_notes, '')), ''),
    reviewed_by = case
      when p_review_status = 'new' then null
      else auth.uid()
    end,
    reviewed_at = case
      when p_review_status = 'new' then null
      else pg_catalog.now()
    end,
    updated_at = pg_catalog.now()
  where id = p_email_id
  returning * into v_row;

  if v_row.id is null then
    raise exception 'Inbound email not found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

revoke all on function public.review_inbound_email(uuid, text, text)
  from public, anon, service_role;
grant execute on function public.review_inbound_email(uuid, text, text)
  to authenticated;

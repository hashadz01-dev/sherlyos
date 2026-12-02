-- Compose from the Operations inbox: permission check, store the sent copy,
-- and include those copies in the Sent list beside shop-document emails.

create or replace function public.assert_email_compose()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.has_permission('emails.inbox.read') then
    raise exception 'Not allowed to send company email' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.assert_email_compose()
  from public, anon, service_role;
grant execute on function public.assert_email_compose()
  to authenticated;

comment on function public.assert_email_compose() is
  'Accounts/Admin gate before the compose Edge Function calls Resend.';

create or replace function public.record_composed_email(
  p_provider_email_id text,
  p_from_address text,
  p_to_addresses text[],
  p_subject text,
  p_text_body text,
  p_html_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(nullif(btrim(p_provider_email_id), ''), '') is null then
    raise exception 'provider message id is required' using errcode = '22023';
  end if;

  insert into public.inbound_emails (
    provider,
    provider_email_id,
    direction,
    from_address,
    to_addresses,
    subject,
    text_body,
    html_body,
    received_at,
    review_status
  )
  values (
    'resend',
    btrim(p_provider_email_id),
    'outbound',
    lower(btrim(p_from_address)),
    coalesce(p_to_addresses, '{}'),
    nullif(btrim(coalesce(p_subject, '')), ''),
    p_text_body,
    p_html_body,
    pg_catalog.now(),
    'reviewed'
  )
  on conflict (provider, provider_email_id) do update set
    direction = 'outbound',
    from_address = excluded.from_address,
    to_addresses = excluded.to_addresses,
    subject = excluded.subject,
    text_body = excluded.text_body,
    html_body = excluded.html_body,
    updated_at = pg_catalog.now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.record_composed_email(text, text, text[], text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_composed_email(text, text, text[], text, text, text)
  to service_role;

comment on function public.record_composed_email(text, text, text[], text, text, text) is
  'Stores a compose send after Resend accepts it. Service role only.';

create or replace function public.list_sent_company_emails(
  p_limit integer default 200
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  lim integer := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not app_private.has_permission('emails.inbox.read') then
    raise exception 'Not allowed to read company email' using errcode = '42501';
  end if;

  return coalesce(
    (
      select pg_catalog.jsonb_agg(row_json order by sort_at desc)
      from (
        select row_json, sort_at
        from (
          select
            pg_catalog.jsonb_build_object(
              'id', d.id,
              'shop_id', d.shop_id,
              'shop_name', s.name,
              'source_type', d.source_type,
              'source_id', d.source_id,
              'status', d.status,
              'recipient', d.recipient,
              'subject', d.subject,
              'reference_number', d.reference_number,
              'error_message', d.error_message,
              'provider_message_id', d.provider_message_id,
              'sent_at', d.sent_at,
              'created_at', d.created_at,
              'text_body', null
            ) as row_json,
            coalesce(d.sent_at, d.created_at) as sort_at
          from public.shop_document_dispatches d
          join public.shops s on s.id = d.shop_id
          where d.channel = 'email'
          union all
          select
            pg_catalog.jsonb_build_object(
              'id', e.id,
              'shop_id', null,
              'shop_name', null,
              'source_type', 'composed',
              'source_id', e.id,
              'status', 'sent',
              'recipient', array_to_string(e.to_addresses, ', '),
              'subject', e.subject,
              'reference_number', null,
              'error_message', null,
              'provider_message_id', e.provider_email_id,
              'sent_at', e.received_at,
              'created_at', e.created_at,
              'text_body', e.text_body
            ),
            e.received_at
          from public.inbound_emails e
          where e.direction = 'outbound'
        ) combined
        order by sort_at desc
        limit lim
      ) ranked
    ),
    '[]'::jsonb
  );
end;
$$;

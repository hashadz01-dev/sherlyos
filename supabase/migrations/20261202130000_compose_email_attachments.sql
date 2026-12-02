-- Store Cc and attachment names for messages composed from the inbox.

drop function if exists public.record_composed_email(text, text, text[], text, text, text);

create or replace function public.record_composed_email(
  p_provider_email_id text,
  p_from_address text,
  p_to_addresses text[],
  p_subject text,
  p_text_body text,
  p_html_body text,
  p_cc_addresses text[] default '{}',
  p_attachments jsonb default '[]'::jsonb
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
    cc_addresses,
    subject,
    text_body,
    html_body,
    attachments,
    attachment_count,
    received_at,
    review_status
  )
  values (
    'resend',
    btrim(p_provider_email_id),
    'outbound',
    lower(btrim(p_from_address)),
    coalesce(p_to_addresses, '{}'),
    coalesce(p_cc_addresses, '{}'),
    nullif(btrim(coalesce(p_subject, '')), ''),
    p_text_body,
    p_html_body,
    coalesce(p_attachments, '[]'::jsonb),
    coalesce(pg_catalog.jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)), 0),
    pg_catalog.now(),
    'reviewed'
  )
  on conflict (provider, provider_email_id) do update set
    direction = 'outbound',
    from_address = excluded.from_address,
    to_addresses = excluded.to_addresses,
    cc_addresses = excluded.cc_addresses,
    subject = excluded.subject,
    text_body = excluded.text_body,
    html_body = excluded.html_body,
    attachments = excluded.attachments,
    attachment_count = excluded.attachment_count,
    updated_at = pg_catalog.now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.record_composed_email(text, text, text[], text, text, text, text[], jsonb)
  from public, anon, authenticated;
grant execute on function public.record_composed_email(text, text, text[], text, text, text, text[], jsonb)
  to service_role;

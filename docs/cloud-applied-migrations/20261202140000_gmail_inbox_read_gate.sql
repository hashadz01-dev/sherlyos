-- Gmail inbox: the Operations email screen now reads jeffin@hashadz.com straight
-- from Gmail. Add the read gate for that Edge Function and drop the compose/send
-- functions that no longer have a caller. The inbound_emails table is left alone.

create or replace function public.assert_email_inbox_read()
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
    raise exception 'Not allowed to read company email' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.assert_email_inbox_read()
  from public, anon, service_role;
grant execute on function public.assert_email_inbox_read()
  to authenticated;

comment on function public.assert_email_inbox_read() is
  'Accounts/Admin/Office Manager gate before the gmail-inbox Edge Function reads the mailbox.';

-- Compose and Sent list were removed from the app.
drop function if exists public.assert_email_compose();
drop function if exists public.record_composed_email(text, text, text[], text, text, text, text[], jsonb);
drop function if exists public.record_composed_email(text, text, text[], text, text, text);
drop function if exists public.list_sent_company_emails(integer);

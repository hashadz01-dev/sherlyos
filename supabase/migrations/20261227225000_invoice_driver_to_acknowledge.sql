-- Invoice timestamps name the driver who must acknowledge the invoice copy.
-- After that driver acknowledges, the page can show the acknowledgement under the name.

create or replace function public.get_invoice_note(p_invoice_note_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.invoice_notes;
  dispatch public.stock_dispatch_requests;
  driver_name text;
  acknowledged_name text;
begin
  if not app_private.can_view_invoice_note() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select * into header from public.invoice_notes where invoice_notes.id = p_invoice_note_id;
  if not found then
    raise exception 'invoice note not found' using errcode = 'P0002';
  end if;
  if not app_private.can_work_at_branch(header.branch_id) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select * into dispatch
  from public.stock_dispatch_requests
  where stock_dispatch_requests.id = header.dispatch_id;

  -- Primary assignee is the driver. Crew names can include helpers, who do not acknowledge the copy.
  select profiles.full_name into driver_name
  from public.profiles
  where profiles.id = dispatch.assigned_to;

  select profiles.full_name into acknowledged_name
  from public.profiles
  where profiles.id = dispatch.driver_copy_acknowledged_by;

  return app_private.invoice_note_payload(header.id)
    || pg_catalog.jsonb_build_object(
      'dispatch_status', dispatch.status,
      'dispatch_version', dispatch.version,
      'driver_copy_sent_at', dispatch.driver_copy_sent_at,
      'driver_copy_acknowledged_at', dispatch.driver_copy_acknowledged_at,
      'stock_onboarded_at', dispatch.stock_onboarded_at,
      'driver_to_acknowledge_name', driver_name,
      'driver_copy_acknowledged_by_name', acknowledged_name
    );
end;
$$;

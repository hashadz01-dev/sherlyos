-- One round-trip replacements for per-row RPCs used by delivery planning, order
-- capture, and PO inbox sync. Each wrapper reuses the existing single-id function
-- so authorization stays identical.

create or replace function public.check_plan_orders_availability(target_orders uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  payload jsonb := '[]'::jsonb;
  order_id uuid;
begin
  if target_orders is null or coalesce(array_length(target_orders, 1), 0) = 0 then
    return payload;
  end if;
  foreach order_id in array target_orders loop
    payload := payload || jsonb_build_array(public.check_plan_order_availability(order_id));
  end loop;
  return payload;
end;
$$;

revoke all on function public.check_plan_orders_availability(uuid[]) from public, anon;
grant execute on function public.check_plan_orders_availability(uuid[]) to authenticated;

comment on function public.check_plan_orders_availability(uuid[]) is
  'Batch packing check for verified orders waiting on a delivery note.';

create or replace function public.get_orders_load_weight(p_order_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  payload jsonb := '[]'::jsonb;
  order_id uuid;
begin
  if p_order_ids is null or coalesce(array_length(p_order_ids, 1), 0) = 0 then
    return payload;
  end if;
  foreach order_id in array p_order_ids loop
    payload := payload || jsonb_build_array(public.get_order_load_weight(order_id));
  end loop;
  return payload;
end;
$$;

revoke all on function public.get_orders_load_weight(uuid[]) from public, anon;
grant execute on function public.get_orders_load_weight(uuid[]) to authenticated;

comment on function public.get_orders_load_weight(uuid[]) is
  'Batch containment weights for a set of orders.';

create or replace function public.get_delivery_notes_load_weight(p_note_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  payload jsonb := '[]'::jsonb;
  note_id uuid;
begin
  if p_note_ids is null or coalesce(array_length(p_note_ids, 1), 0) = 0 then
    return payload;
  end if;
  foreach note_id in array p_note_ids loop
    payload := payload || jsonb_build_array(
      public.get_delivery_note_load_weight(note_id) || jsonb_build_object('delivery_note_id', note_id)
    );
  end loop;
  return payload;
end;
$$;

revoke all on function public.get_delivery_notes_load_weight(uuid[]) from public, anon;
grant execute on function public.get_delivery_notes_load_weight(uuid[]) to authenticated;

comment on function public.get_delivery_notes_load_weight(uuid[]) is
  'Batch containment weights for delivery notes on one route day.';

create or replace function public.get_delivery_notes(target_notes uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  payload jsonb := '[]'::jsonb;
  note_id uuid;
begin
  if target_notes is null or coalesce(array_length(target_notes, 1), 0) = 0 then
    return payload;
  end if;
  foreach note_id in array target_notes loop
    payload := payload || jsonb_build_array(public.get_delivery_note(note_id));
  end loop;
  return payload;
end;
$$;

revoke all on function public.get_delivery_notes(uuid[]) from public, anon;
grant execute on function public.get_delivery_notes(uuid[]) to authenticated;

comment on function public.get_delivery_notes(uuid[]) is
  'Batch delivery-note detail for route-day review.';

create or replace function public.list_po_documents_for_messages(p_message_ids text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  payload jsonb := '{}'::jsonb;
  message_id text;
begin
  perform public.assert_email_inbox_read();
  if p_message_ids is null then
    return payload;
  end if;
  foreach message_id in array p_message_ids loop
    payload := payload || jsonb_build_object(
      message_id,
      public.list_po_documents_for_message(message_id)
    );
  end loop;
  return payload;
end;
$$;

revoke all on function public.list_po_documents_for_messages(text[]) from public, anon, service_role;
grant execute on function public.list_po_documents_for_messages(text[]) to authenticated;

comment on function public.list_po_documents_for_messages(text[]) is
  'Stored purchase-order links for many Gmail messages in one call.';

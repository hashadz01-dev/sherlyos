-- Delivery-note list includes shop_name so Godown Managers (no shops.read)
-- can still label rows without selecting from public.shops.

create or replace function public.list_delivery_notes(
  status_filter text default null,
  shop_filter uuid default null,
  branch_filter uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.btrim(coalesce(status_filter, '')), '');
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('operations.monitor'))
      or (select app_private.has_permission('delivery_notes.issue'))
      or (select app_private.has_permission('delivery_notes.acknowledge'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if cleaned is not null
    and cleaned not in ('draft', 'generated', 'sent', 'acknowledged', 'voided')
  then
    raise exception 'delivery note status is invalid' using errcode = '23514';
  end if;

  if branch_filter is not null
    and not (
      (select app_private.has_permission('operations.monitor'))
      or (select app_private.can_work_at_branch(branch_filter))
    )
  then
    raise exception 'godown is not authorized' using errcode = '42501';
  end if;

  return coalesce(
    (
      select pg_catalog.jsonb_agg(row_payload order by row_payload ->> 'created_at' desc)
      from (
        select
          to_jsonb(delivery_notes)
          || pg_catalog.jsonb_build_object(
            'order_number', orders.order_number,
            'shop_name', shops.name,
            'total_cases', coalesce((
              select sum(delivery_note_lines.requested_cases)
              from public.delivery_note_lines
              where delivery_note_lines.delivery_note_id = delivery_notes.id
            ), 0)
          ) as row_payload
        from public.delivery_notes
        join public.orders on orders.id = delivery_notes.order_id
        join public.shops on shops.id = delivery_notes.shop_id
        where (select app_private.can_view_delivery_note(delivery_notes.id))
          and (cleaned is null or delivery_notes.status = cleaned)
          and (shop_filter is null or delivery_notes.shop_id = shop_filter)
          and (branch_filter is null or delivery_notes.branch_id = branch_filter)
      ) as listed
    ),
    '[]'::jsonb
  );
end;
$$;

comment on function public.list_delivery_notes(text, uuid, uuid) is
  'Authorized delivery notes with order_number, shop_name, and total_cases.';

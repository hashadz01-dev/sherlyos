-- Shop ledger rows need the scheduled delivery day beside the day the shop
-- actually received the order. Collection order payloads now carry that date.

create or replace function app_private.shop_delivered_collection_orders(p_shop_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'dispatch_id', stock_dispatch_requests.id,
        'order_id', orders.id,
        'order_number', orders.order_number,
        'delivered_at', stock_dispatch_requests.delivered_at,
        'delivery_date', note.delivery_date,
        'invoice_note_id', invoice_notes.id,
        'invoice_note_number', invoice_notes.note_number,
        'invoice_status', invoice_notes.status,
        'amount', app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id),
        'amount_available', app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is not null,
        'on_ledger', app_private.delivered_dispatch_on_ledger(stock_dispatch_requests.id)
      )
      order by stock_dispatch_requests.delivered_at desc nulls last, orders.order_number
    ),
    '[]'::jsonb
  )
  from public.stock_dispatch_requests
  join public.orders on orders.id = stock_dispatch_requests.order_id
  left join public.invoice_notes
    on invoice_notes.dispatch_id = stock_dispatch_requests.id
   and invoice_notes.status in ('draft', 'submitted', 'reviewed')
  left join lateral (
    select delivery_notes.delivery_date
    from public.delivery_notes
    where delivery_notes.order_id = orders.id
      and delivery_notes.status <> 'voided'
    order by delivery_notes.created_at desc
    limit 1
  ) note on true
  where orders.shop_id = p_shop_id
    and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id);
$$;

revoke all on function app_private.shop_delivered_collection_orders(uuid)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- Show the analyzed purchase lines on the purchase-order queue.
-- Extraction already stores po_lines; the queue only returned counts, so the list looked empty of purchase info.

create or replace function public.get_po_queue(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  return coalesce((
    select jsonb_agg(row_data order by created_at desc)
    from (
      select
        d.created_at,
        jsonb_build_object(
          'id', d.id,
          'filename', d.filename,
          'status', d.status,
          'buyer_name', d.buyer_name,
          'buyer_gstin', d.buyer_gstin,
          'shop_id', d.shop_id,
          'shop_name', s.name,
          'po_number', d.po_number,
          'po_date', d.po_date,
          'delivery_date', d.delivery_date,
          'grand_total', d.grand_total,
          'line_count', (select count(*) from public.po_lines l where l.document_id = d.id),
          'matched_count', (
            select count(*) from public.po_lines l
            where l.document_id = d.id and l.product_id is not null and l.skip_reason is null
          ),
          'flag_count', (select count(*) from public.po_flags f where f.document_id = d.id),
          'order_id', d.order_id,
          'gmail_message_id', d.gmail_message_id,
          'created_at', d.created_at,
          -- Analyzed lines, so Purchase orders can show what was ordered without opening every file.
          'lines', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'line_no', l.line_no,
                'description', l.description,
                'quantity', l.quantity,
                'uom_raw', l.uom_raw,
                'rate', l.rate,
                'amount', l.amount,
                'product_name', l.product_name
              )
              order by l.line_no
            )
            from public.po_lines l
            where l.document_id = d.id
          ), '[]'::jsonb)
        ) as row_data
      from public.po_documents d
      left join public.shops s on s.id = d.shop_id
      where
        case
          when coalesce(p_status, 'open') = 'all' then true
          when p_status = 'converted' then d.status = 'converted'
          when p_status = 'rejected' then d.status in ('rejected', 'not_po', 'unreadable', 'failed')
          else d.status in ('extracting', 'extracted')
        end
    ) q
  ), '[]'::jsonb);
end;
$$;

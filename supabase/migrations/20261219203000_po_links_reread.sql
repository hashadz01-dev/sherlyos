-- The inbox needs the buyer name to know a photo read stored nothing useful.
-- A sideways OCR pass can finish as extracted with both buyer and PO number empty.

create or replace function public.list_po_documents_for_message(p_message_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'status', d.status,
        'filename', d.filename,
        'gmail_attachment_id', l.gmail_attachment_id,
        'po_number', d.po_number,
        'buyer_name', d.buyer_name,
        'order_id', d.order_id
      )
      order by d.created_at
    )
    from public.po_email_links l
    join public.po_documents d on d.id = l.document_id
    where l.gmail_message_id = p_message_id
  ), '[]'::jsonb);
end;
$$;

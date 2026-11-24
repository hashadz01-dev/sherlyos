-- Archived copy of an already-applied development-cloud migration statement.
-- Do not move this file into supabase/migrations and do not apply it again.
-- Cloud version: 20261124192000 (local source: 20261125020000_shop_statement_debit_notes.sql)
-- Include shop-return debit notes on the shop sales-statement ledger
-- alongside invoice notes and credit adjustments.

create or replace function public.get_shop_sales_statement(
  p_shop_id uuid,
  p_from date default null,
  p_to date default null,
  p_search text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  needle text := nullif(pg_catalog.btrim(coalesce(p_search, '')), '');
  shop_row public.shops;
  payload jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if not (select app_private.has_permission('shops.statement.read')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  if not (select app_private.can_view_shop(p_shop_id)) then
    raise exception 'shop not found' using errcode = '42501';
  end if;

  select shops.* into shop_row from public.shops where shops.id = p_shop_id;

  payload := (
    with invoice_rows as (
      select
        invoice_notes.id as source_id,
        'invoice_note'::text as source_type,
        invoice_notes.as_of_date as transaction_date,
        'Invoice note (not a tax invoice)'::text as particulars,
        invoice_notes.note_number as reference_number,
        invoice_notes.grand_total as bill_amount,
        true as bill_amount_available,
        invoice_notes.remarks,
        invoice_notes.status,
        case invoice_notes.status
          when 'draft' then 'Draft — not a tax invoice'
          when 'submitted' then 'Submitted — not a tax invoice'
          when 'reviewed' then 'Reviewed — still not a tax invoice'
          when 'cancelled' then 'Cancelled'
          else invoice_notes.status
        end as status_label,
        '/invoices/' || invoice_notes.id::text as href
      from public.invoice_notes
      where invoice_notes.shop_id = p_shop_id
        and (select app_private.can_view_invoice_note())
        and (select app_private.can_work_at_branch(invoice_notes.branch_id))
        and (p_from is null or invoice_notes.as_of_date >= p_from)
        and (p_to is null or invoice_notes.as_of_date <= p_to)
        and (
          needle is null
          or invoice_notes.note_number ilike '%' || needle || '%'
          or coalesce(invoice_notes.remarks, '') ilike '%' || needle || '%'
        )
    ),
    delivery_rows as (
      select
        delivery_notes.id as source_id,
        'delivery_note'::text as source_type,
        (coalesce(delivery_notes.generated_at, delivery_notes.created_at))::date as transaction_date,
        'Delivery note'::text as particulars,
        delivery_notes.delivery_note_number as reference_number,
        null::numeric as bill_amount,
        false as bill_amount_available,
        delivery_notes.void_reason as remarks,
        delivery_notes.status,
        delivery_notes.status as status_label,
        '/deliveries/' || delivery_notes.id::text as href
      from public.delivery_notes
      where delivery_notes.shop_id = p_shop_id
        and (select app_private.can_view_delivery_note(delivery_notes.id))
        and (p_from is null or (coalesce(delivery_notes.generated_at, delivery_notes.created_at))::date >= p_from)
        and (p_to is null or (coalesce(delivery_notes.generated_at, delivery_notes.created_at))::date <= p_to)
        and (
          needle is null
          or delivery_notes.delivery_note_number ilike '%' || needle || '%'
        )
    ),
    credit_rows as (
      select
        invoice_credit_adjustments.id as source_id,
        'credit_adjustment'::text as source_type,
        invoice_credit_adjustments.created_at::date as transaction_date,
        'Credit adjustment preview (not a GST credit note)'::text as particulars,
        invoice_credit_adjustments.adjustment_number as reference_number,
        invoice_credit_adjustments.adjustment_total as bill_amount,
        true as bill_amount_available,
        invoice_credit_adjustments.review_reason as remarks,
        invoice_credit_adjustments.status,
        case invoice_credit_adjustments.status
          when 'preview' then 'Prepared — not a GST credit note'
          when 'blocked' then 'Blocked — not a GST credit note'
          when 'approved' then 'Approved (internal) — not a GST credit note'
          when 'rejected' then 'Rejected'
          else invoice_credit_adjustments.status
        end as status_label,
        '/credit-adjustments/' || invoice_credit_adjustments.id::text as href
      from public.invoice_credit_adjustments
      where invoice_credit_adjustments.shop_id = p_shop_id
        and (select app_private.can_manage_credit_adjustment())
        and (select app_private.can_work_at_branch(invoice_credit_adjustments.branch_id))
        and (p_from is null or invoice_credit_adjustments.created_at::date >= p_from)
        and (p_to is null or invoice_credit_adjustments.created_at::date <= p_to)
        and (
          needle is null
          or invoice_credit_adjustments.adjustment_number ilike '%' || needle || '%'
        )
    ),
    debit_rows as (
      select
        shop_return_debit_notes.id as source_id,
        'debit_note'::text as source_type,
        (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
          as transaction_date,
        'Debit note (shop return)'::text as particulars,
        shop_return_debit_notes.note_number as reference_number,
        shop_return_debit_notes.grand_total as bill_amount,
        true as bill_amount_available,
        shop_return_debit_notes.notes as remarks,
        shop_return_debit_notes.status,
        case shop_return_debit_notes.status
          when 'draft' then 'Draft debit note'
          when 'issued' then 'Issued — for shopkeeper'
          when 'cancelled' then 'Cancelled'
          else shop_return_debit_notes.status
        end as status_label,
        '/debit-notes/' || shop_return_debit_notes.id::text as href
      from public.shop_return_debit_notes
      where shop_return_debit_notes.shop_id = p_shop_id
        and (select app_private.can_manage_shop_return_debit_notes())
        and (select app_private.can_work_at_branch(shop_return_debit_notes.godown_id))
        and shop_return_debit_notes.status is distinct from 'cancelled'
        and (
          p_from is null
          or (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
            >= p_from
        )
        and (
          p_to is null
          or (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
            <= p_to
        )
        and (
          needle is null
          or shop_return_debit_notes.note_number ilike '%' || needle || '%'
          or coalesce(shop_return_debit_notes.notes, '') ilike '%' || needle || '%'
        )
    ),
    combined as (
      select * from invoice_rows
      union all
      select * from delivery_rows
      union all
      select * from credit_rows
      union all
      select * from debit_rows
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'source_type', combined.source_type,
          'source_id', combined.source_id,
          'transaction_date', combined.transaction_date,
          'particulars', combined.particulars,
          'reference_number', combined.reference_number,
          'bill_amount', combined.bill_amount,
          'bill_amount_available', combined.bill_amount_available,
          'amount_received', null,
          'amount_received_available', false,
          'running_balance', null,
          'running_balance_available', false,
          'acknowledgement', null,
          'remarks', combined.remarks,
          'status', combined.status,
          'status_label', combined.status_label,
          'href', combined.href
        )
        order by combined.transaction_date, combined.source_type, combined.source_id
      ),
      '[]'::jsonb
    )
    from combined
  );

  return jsonb_build_object(
    'shop', jsonb_build_object(
      'id', shop_row.id,
      'name', shop_row.name,
      'phone', shop_row.phone,
      'address', shop_row.address,
      'is_active', shop_row.is_active
    ),
    'watermark', 'SALES STATEMENT PREVIEW — NOT A TAX LEDGER — PAYMENTS NOT POSTED',
    'payment_accounting', jsonb_build_object(
      'available', false,
      'received_available', false,
      'outstanding_available', false,
      'reason', 'Customer receipts and receivables are not implemented. Cash received and outstanding balance are not shown as zero.'
    ),
    'entries', payload,
    'summary', jsonb_build_object(
      'invoice_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
      ),
      'delivery_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'delivery_note'
      ),
      'credit_adjustment_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'credit_adjustment'
      ),
      'debit_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'debit_note'
      ),
      'reviewed_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
          and item ->> 'status' = 'reviewed'
      ),
      'submitted_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
          and item ->> 'status' = 'submitted'
      ),
      'draft_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'invoice_note'
          and item ->> 'status' = 'draft'
      ),
      'credit_adjustment_preview_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'credit_adjustment'
      ),
      'debit_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'debit_note'
      )
    )
  );
end;
$$;

comment on function public.get_shop_sales_statement(uuid, date, date, text) is
  'Requires shops.statement.read. Shop ledger includes invoice notes, delivery notes, credit adjustments, and shop-return debit notes. Payments stay unavailable.';

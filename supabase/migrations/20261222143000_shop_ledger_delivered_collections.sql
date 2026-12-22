-- Salespeople can read the shop sales statement for assigned shops.
-- Fully delivered orders that are not yet posted still appear on that ledger
-- with the bill amount, so cash received and the running balance can be audited.

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'salesperson'
  and permissions.code = 'shops.statement.read'
on conflict do nothing;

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
  cash_total numeric;
  outstanding_total numeric;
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
    with delivered_open as (
      select
        stock_dispatch_requests.id as source_id,
        case
          when invoice_notes.id is null then 'delivered_order'::text
          else 'invoice_note'::text
        end as source_type,
        (stock_dispatch_requests.delivered_at at time zone 'Asia/Kolkata')::date as transaction_date,
        case
          when invoice_notes.id is null then 'Delivered order'::text
          else 'Invoice note (not a tax invoice)'::text
        end as particulars,
        coalesce(invoice_notes.note_number, orders.order_number) as reference_number,
        app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) as bill_amount,
        app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id) is not null as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        invoice_notes.remarks,
        coalesce(invoice_notes.status, 'delivered') as status,
        'Delivered — awaiting bill post'::text as status_label,
        case
          when invoice_notes.id is null then '/orders/' || orders.id::text
          else '/invoices/' || invoice_notes.id::text
        end as href,
        stock_dispatch_requests.delivered_at as posted_at,
        coalesce(
          app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id),
          0
        ) as signed_amount
      from public.stock_dispatch_requests
      join public.orders on orders.id = stock_dispatch_requests.order_id
      left join public.invoice_notes
        on invoice_notes.dispatch_id = stock_dispatch_requests.id
       and invoice_notes.status in ('draft', 'submitted', 'reviewed')
      where orders.shop_id = p_shop_id
        and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
        and not app_private.delivered_dispatch_on_ledger(stock_dispatch_requests.id)
        and (
          p_from is null
          or (stock_dispatch_requests.delivered_at at time zone 'Asia/Kolkata')::date >= p_from
        )
        and (
          p_to is null
          or (stock_dispatch_requests.delivered_at at time zone 'Asia/Kolkata')::date <= p_to
        )
        and (
          needle is null
          or orders.order_number ilike '%' || needle || '%'
          or coalesce(invoice_notes.note_number, '') ilike '%' || needle || '%'
        )
    ),
    ledger_base as (
      select
        shop_financial_events.id as event_id,
        shop_financial_events.source_id,
        coalesce(shop_financial_events.source_type, shop_financial_events.event_type) as source_type,
        shop_financial_events.transaction_date,
        shop_financial_events.particulars,
        shop_financial_events.reference_number,
        case
          when shop_financial_events.event_type in (
            'invoice_note_reviewed',
            'debit_note_issued',
            'opening_balance'
          ) and shop_financial_events.signed_amount > 0
            then shop_financial_events.signed_amount
          when shop_financial_events.event_type in (
            'credit_adjustment_approved',
            'invoice_note_review_reversed'
          )
            then shop_financial_events.signed_amount
          else null
        end as bill_amount,
        case
          when shop_financial_events.event_type in (
            'invoice_note_reviewed',
            'debit_note_issued',
            'opening_balance',
            'credit_adjustment_approved',
            'invoice_note_review_reversed'
          ) then true
          else false
        end as bill_amount_available,
        case
          when shop_financial_events.event_type = 'payment_receipt'
            then abs(shop_financial_events.signed_amount)
          else null
        end as amount_received,
        (shop_financial_events.event_type = 'payment_receipt') as amount_received_available,
        shop_financial_events.signed_amount,
        shop_financial_events.remarks,
        shop_financial_events.event_type as status,
        case shop_financial_events.event_type
          when 'invoice_note_reviewed' then 'Posted to shop ledger'
          when 'invoice_note_review_reversed' then 'Reversal — cancelled after review'
          when 'debit_note_issued' then 'Posted debit note'
          when 'credit_adjustment_approved' then 'Posted credit adjustment (not GST CN)'
          when 'payment_receipt' then 'Cash received'
          when 'opening_balance' then 'Opening balance'
          else shop_financial_events.event_type
        end as status_label,
        case coalesce(shop_financial_events.source_type, '')
          when 'invoice_note' then '/invoices/' || shop_financial_events.source_id::text
          when 'credit_adjustment' then '/credit-adjustments/' || shop_financial_events.source_id::text
          when 'debit_note' then '/debit-notes/' || shop_financial_events.source_id::text
          else null
        end as href,
        shop_financial_events.posted_at,
        true as on_ledger
      from public.shop_financial_events
      where shop_financial_events.shop_id = p_shop_id
        and (p_from is null or shop_financial_events.transaction_date >= p_from)
        and (p_to is null or shop_financial_events.transaction_date <= p_to)
        and (
          needle is null
          or shop_financial_events.reference_number ilike '%' || needle || '%'
          or shop_financial_events.particulars ilike '%' || needle || '%'
          or coalesce(shop_financial_events.remarks, '') ilike '%' || needle || '%'
        )
    ),
    balance_base as (
      select
        ledger_base.source_id,
        ledger_base.source_type,
        ledger_base.transaction_date,
        ledger_base.posted_at,
        ledger_base.signed_amount
      from ledger_base
      union all
      select
        delivered_open.source_id,
        delivered_open.source_type,
        delivered_open.transaction_date,
        delivered_open.posted_at,
        delivered_open.signed_amount
      from delivered_open
    ),
    balance_ordered as (
      select
        balance_base.*,
        sum(balance_base.signed_amount) over (
          order by balance_base.transaction_date, balance_base.posted_at, balance_base.source_id
          rows between unbounded preceding and current row
        ) as running_balance
      from balance_base
    ),
    ledger_ordered as (
      select
        ledger_base.source_id,
        ledger_base.source_type,
        ledger_base.transaction_date,
        ledger_base.particulars,
        ledger_base.reference_number,
        ledger_base.bill_amount,
        ledger_base.bill_amount_available,
        ledger_base.amount_received,
        ledger_base.amount_received_available,
        balance_ordered.running_balance,
        ledger_base.remarks,
        ledger_base.status,
        ledger_base.status_label,
        ledger_base.href,
        ledger_base.posted_at,
        ledger_base.on_ledger
      from ledger_base
      join balance_ordered
        on balance_ordered.source_id = ledger_base.source_id
       and balance_ordered.source_type = ledger_base.source_type
       and balance_ordered.posted_at = ledger_base.posted_at
    ),
    delivered_ordered as (
      select
        delivered_open.source_id,
        delivered_open.source_type,
        delivered_open.transaction_date,
        delivered_open.particulars,
        delivered_open.reference_number,
        delivered_open.bill_amount,
        delivered_open.bill_amount_available,
        delivered_open.amount_received,
        delivered_open.amount_received_available,
        balance_ordered.running_balance,
        delivered_open.remarks,
        delivered_open.status,
        delivered_open.status_label,
        delivered_open.href,
        delivered_open.posted_at,
        true as on_ledger
      from delivered_open
      join balance_ordered
        on balance_ordered.source_id = delivered_open.source_id
       and balance_ordered.source_type = delivered_open.source_type
       and balance_ordered.posted_at = delivered_open.posted_at
    ),
    pending_invoice as (
      select
        invoice_notes.id as source_id,
        'invoice_note'::text as source_type,
        invoice_notes.as_of_date as transaction_date,
        'Invoice note (not a tax invoice)'::text as particulars,
        invoice_notes.note_number as reference_number,
        invoice_notes.grand_total as bill_amount,
        true as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        invoice_notes.remarks,
        invoice_notes.status,
        case invoice_notes.status
          when 'draft' then 'Draft — not yet on ledger'
          when 'submitted' then 'Submitted — not yet on ledger'
          else invoice_notes.status
        end as status_label,
        '/invoices/' || invoice_notes.id::text as href,
        invoice_notes.created_at as posted_at,
        false as on_ledger
      from public.invoice_notes
      where invoice_notes.shop_id = p_shop_id
        and invoice_notes.status in ('draft', 'submitted')
        -- Fully delivered bills are already on the audit ledger above.
        and not exists (
          select 1
          from delivered_open
          where delivered_open.reference_number = invoice_notes.note_number
        )
        and (p_from is null or invoice_notes.as_of_date >= p_from)
        and (p_to is null or invoice_notes.as_of_date <= p_to)
        and (
          needle is null
          or invoice_notes.note_number ilike '%' || needle || '%'
          or coalesce(invoice_notes.remarks, '') ilike '%' || needle || '%'
        )
    ),
    pending_debit as (
      select
        shop_return_debit_notes.id as source_id,
        'debit_note'::text as source_type,
        (coalesce(shop_return_debit_notes.issued_at, shop_return_debit_notes.created_at))::date
          as transaction_date,
        'Debit note (shop return)'::text as particulars,
        shop_return_debit_notes.note_number as reference_number,
        shop_return_debit_notes.grand_total as bill_amount,
        true as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        shop_return_debit_notes.notes as remarks,
        shop_return_debit_notes.status,
        'Draft debit note — not yet on ledger'::text as status_label,
        '/debit-notes/' || shop_return_debit_notes.id::text as href,
        shop_return_debit_notes.created_at as posted_at,
        false as on_ledger
      from public.shop_return_debit_notes
      where shop_return_debit_notes.shop_id = p_shop_id
        and shop_return_debit_notes.status = 'draft'
        and (select app_private.can_manage_shop_return_debit_notes())
        and (select app_private.can_work_at_branch(shop_return_debit_notes.godown_id))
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
    pending_credit as (
      select
        invoice_credit_adjustments.id as source_id,
        'credit_adjustment'::text as source_type,
        invoice_credit_adjustments.created_at::date as transaction_date,
        'Credit adjustment preview (not a GST credit note)'::text as particulars,
        invoice_credit_adjustments.adjustment_number as reference_number,
        invoice_credit_adjustments.adjustment_total as bill_amount,
        true as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        invoice_credit_adjustments.review_reason as remarks,
        invoice_credit_adjustments.status,
        case invoice_credit_adjustments.status
          when 'preview' then 'Prepared — not yet on ledger'
          when 'blocked' then 'Blocked — not yet on ledger'
          else invoice_credit_adjustments.status
        end as status_label,
        '/credit-adjustments/' || invoice_credit_adjustments.id::text as href,
        invoice_credit_adjustments.created_at as posted_at,
        false as on_ledger
      from public.invoice_credit_adjustments
      where invoice_credit_adjustments.shop_id = p_shop_id
        and invoice_credit_adjustments.status in ('preview', 'blocked')
        and (select app_private.can_manage_credit_adjustment())
        and (select app_private.can_work_at_branch(invoice_credit_adjustments.branch_id))
        and (p_from is null or invoice_credit_adjustments.created_at::date >= p_from)
        and (p_to is null or invoice_credit_adjustments.created_at::date <= p_to)
        and (
          needle is null
          or invoice_credit_adjustments.adjustment_number ilike '%' || needle || '%'
          or coalesce(invoice_credit_adjustments.review_reason, '') ilike '%' || needle || '%'
        )
    ),
    delivery_rows as (
      select
        delivery_notes.id as source_id,
        'delivery_note'::text as source_type,
        delivery_notes.created_at::date as transaction_date,
        'Delivery note'::text as particulars,
        delivery_notes.delivery_note_number as reference_number,
        null::numeric as bill_amount,
        false as bill_amount_available,
        null::numeric as amount_received,
        false as amount_received_available,
        null::numeric as running_balance,
        null::text as remarks,
        delivery_notes.status,
        delivery_notes.status as status_label,
        '/deliveries/' || delivery_notes.id::text as href,
        delivery_notes.created_at as posted_at,
        false as on_ledger
      from public.delivery_notes
      where delivery_notes.shop_id = p_shop_id
        and (select app_private.can_view_delivery_note(delivery_notes.id))
        and (p_from is null or delivery_notes.created_at::date >= p_from)
        and (p_to is null or delivery_notes.created_at::date <= p_to)
        and (
          needle is null
          or delivery_notes.delivery_note_number ilike '%' || needle || '%'
        )
    ),
    combined as (
      select * from ledger_ordered
      union all
      select * from delivered_ordered
      union all
      select * from pending_invoice
      union all
      select * from pending_debit
      union all
      select * from pending_credit
      union all
      select * from delivery_rows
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
          'amount_received', combined.amount_received,
          'amount_received_available', combined.amount_received_available,
          'running_balance', combined.running_balance,
          'running_balance_available', combined.on_ledger,
          'acknowledgement', null,
          'remarks', combined.remarks,
          'status', combined.status,
          'status_label', combined.status_label,
          'href', combined.href,
          'on_ledger', combined.on_ledger
        )
        order by combined.transaction_date, combined.on_ledger desc, combined.posted_at, combined.source_id
      ),
      '[]'::jsonb
    )
    from combined
  );

  select coalesce(sum(abs(shop_financial_events.signed_amount)), 0)
  into cash_total
  from public.shop_financial_events
  where shop_financial_events.shop_id = p_shop_id
    and shop_financial_events.event_type = 'payment_receipt'
    and (p_from is null or shop_financial_events.transaction_date >= p_from)
    and (p_to is null or shop_financial_events.transaction_date <= p_to);

  select coalesce(sum(shop_financial_events.signed_amount), 0)
    + coalesce((
      select sum(app_private.delivered_dispatch_collection_amount(stock_dispatch_requests.id))
      from public.stock_dispatch_requests
      join public.orders on orders.id = stock_dispatch_requests.order_id
      where orders.shop_id = p_shop_id
        and app_private.dispatch_is_fully_delivered(stock_dispatch_requests.id)
        and not app_private.delivered_dispatch_on_ledger(stock_dispatch_requests.id)
        and (p_to is null or (stock_dispatch_requests.delivered_at at time zone 'Asia/Kolkata')::date <= p_to)
    ), 0)
  into outstanding_total
  from public.shop_financial_events
  where shop_financial_events.shop_id = p_shop_id
    and (p_to is null or shop_financial_events.transaction_date <= p_to);

  return jsonb_build_object(
    'shop', jsonb_build_object(
      'id', shop_row.id,
      'name', shop_row.name,
      'phone', shop_row.phone,
      'address', shop_row.address,
      'is_active', shop_row.is_active
    ),
    'watermark', 'SHOP SALES LEDGER — AUDIT COPY — NOT A TAX LEDGER',
    'payment_accounting', jsonb_build_object(
      'available', true,
      'received_available', true,
      'outstanding_available', true,
      'reason', 'Operational shop ledger with posted bills, credits, debit notes, delivered orders, and receipts. Not a statutory GST tax ledger.'
    ),
    'entries', payload,
    'summary', jsonb_build_object(
      'invoice_note_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' in ('invoice_note', 'delivered_order')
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
      'payment_receipt_count', (
        select count(*)
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'payment_receipt'
      ),
      'reviewed_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' in ('invoice_note', 'delivered_order')
          and (item ->> 'on_ledger')::boolean
          and (item ->> 'bill_amount') is not null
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
        select case when count(*) = 0 then null else sum(abs((item ->> 'bill_amount')::numeric)) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'credit_adjustment'
      ),
      'debit_note_total', (
        select case when count(*) = 0 then null else sum((item ->> 'bill_amount')::numeric) end
        from jsonb_array_elements(payload) item
        where item ->> 'source_type' = 'debit_note'
      ),
      'amount_received_total', cash_total,
      'outstanding_total', outstanding_total
    )
  );
end;
$$;

comment on function public.get_shop_sales_statement(uuid, date, date, text) is
  'Shop sales ledger for statement readers. Assigned salespeople can read shops in their scope. Fully delivered orders appear with bill amount, cash received, and running balance.';

notify pgrst, 'reload schema';

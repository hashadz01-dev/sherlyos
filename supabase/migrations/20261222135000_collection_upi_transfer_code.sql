-- UPI collections store the transfer code. Cash and bank collections keep
-- reference_text empty even if a client still sends one.

create or replace function public.record_shop_collection(
  p_shop_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_received_on date,
  p_reference_text text default null,
  p_notes text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  cleaned_method text := lower(btrim(coalesce(p_payment_method, '')));
  cleaned_ref text := nullif(btrim(coalesce(p_reference_text, '')), '');
  cleaned_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  idem text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  receipt public.shop_payment_receipts;
  event_id uuid;
  receipt_no text;
  snapshot jsonb;
begin
  if actor is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (select app_private.has_permission('collections.record')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if not (select app_private.can_access_collection_shop(p_shop_id)) then
    raise exception 'shop not found' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'collection amount must be greater than zero' using errcode = '23514';
  end if;
  if cleaned_method not in ('cash', 'bank', 'upi') then
    raise exception 'payment method must be cash, bank, or upi' using errcode = '23514';
  end if;
  if p_received_on is null then
    raise exception 'received on date is required' using errcode = '23514';
  end if;
  if cleaned_method = 'upi' and cleaned_ref is null then
    raise exception 'UPI transfer code is required' using errcode = '23514';
  end if;
  -- Cash and bank collections do not keep a transfer/reference code.
  if cleaned_method <> 'upi' then
    cleaned_ref := null;
  end if;

  if idem is null then
    idem := 'collect:' || p_shop_id::text || ':' || gen_random_uuid()::text;
  end if;

  select shop_payment_receipts.*
  into receipt
  from public.shop_payment_receipts
  where shop_payment_receipts.idempotency_key = idem;

  if receipt.id is not null then
    snapshot := app_private.shop_collection_snapshot(p_shop_id);
    return jsonb_build_object(
      'id', receipt.id,
      'shop_id', receipt.shop_id,
      'receipt_number', receipt.receipt_number,
      'payment_method', receipt.payment_method,
      'amount', receipt.amount,
      'received_on', receipt.received_on,
      'reference_text', receipt.reference_text,
      'notes', receipt.notes,
      'posted_at', receipt.posted_at,
      'replayed', true,
      'summary', snapshot
    );
  end if;

  receipt_no := 'RCPT-' || lpad(nextval('public.shop_payment_receipt_seq')::text, 6, '0');

  insert into public.shop_payment_receipts (
    shop_id,
    receipt_number,
    payment_method,
    amount,
    received_on,
    reference_text,
    notes,
    posted_by,
    idempotency_key
  )
  values (
    p_shop_id,
    receipt_no,
    cleaned_method,
    round(p_amount, 2),
    p_received_on,
    cleaned_ref,
    cleaned_notes,
    actor,
    idem
  )
  returning * into receipt;

  event_id := app_private.post_shop_financial_event(
    p_shop_id,
    'payment_receipt',
    -receipt.amount,
    receipt.received_on,
    receipt.receipt_number,
    'Cash collected (' || receipt.payment_method || ')',
    receipt.notes,
    'payment_receipt',
    receipt.id,
    receipt.id,
    actor,
    'payment_receipt:' || receipt.id::text
  );

  perform app_private.write_audit(
    actor,
    'record_shop_collection',
    'shop_payment_receipts',
    receipt.id,
    jsonb_build_object(
      'shop_id', receipt.shop_id,
      'amount', receipt.amount,
      'method', receipt.payment_method,
      'event_id', event_id
    )
  );

  snapshot := app_private.shop_collection_snapshot(p_shop_id);

  return jsonb_build_object(
    'id', receipt.id,
    'shop_id', receipt.shop_id,
    'receipt_number', receipt.receipt_number,
    'payment_method', receipt.payment_method,
    'amount', receipt.amount,
    'received_on', receipt.received_on,
    'reference_text', receipt.reference_text,
    'notes', receipt.notes,
    'posted_at', receipt.posted_at,
    'replayed', false,
    'summary', snapshot
  );
end;
$$;

revoke all on function public.record_shop_collection(
  uuid, numeric, text, date, text, text, text
) from public, anon;
grant execute on function public.record_shop_collection(
  uuid, numeric, text, date, text, text, text
) to authenticated;

comment on function public.record_shop_collection(uuid, numeric, text, date, text, text, text) is
  'Salesperson/Accounts record cash collected from a shop. UPI requires a transfer code; cash and bank store no reference.';

notify pgrst, 'reload schema';

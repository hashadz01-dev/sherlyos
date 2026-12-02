-- Allow the creator of an open receipt to remove its receiving proof.
-- The UI already grants proof editing to the receipt creator while the receipt is
-- draft, submitted, or held. Keep verifier access and the open-receipt guard.

create or replace function public.discard_receipt_receiving_proof(target_proof uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
  proof public.stock_receipt_receiving_proofs;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform set_config('app.receipt_receiving_proof_write', 'on', true);
  perform set_config('app.receipt_receiving_proof_discard', 'on', true);
  -- Supabase Storage protects storage.objects from direct SQL deletes unless
  -- the trusted SECURITY DEFINER path explicitly enables this transaction flag.
  perform set_config('storage.allow_delete_query', 'true', true);

  select *
  into proof
  from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.id = target_proof
  for update;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  selected := app_private.lock_stock_receipt(proof.receipt_id);

  if not app_private.can_edit_receipt_receiving_proof(selected) then
    raise exception 'receiving proof cannot be changed' using errcode = '42501';
  end if;

  -- Match the UI's open-receipt rule: the receipt creator may manage proofs
  -- on their own receipt, and receiving verifiers may manage proofs for review.
  if not app_private.has_permission('receiving.verify')
    and selected.created_by is distinct from auth.uid()
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  delete from storage.objects
  where storage.objects.bucket_id in (
    'stock-receipt-receiving-proofs',
    'stock-receipt-payment-proofs'
  )
    and storage.objects.name = proof.storage_path;

  delete from public.stock_receipt_receiving_proofs
  where stock_receipt_receiving_proofs.id = proof.id;

  perform app_private.write_audit(
    auth.uid(),
    'discard_receipt_receiving_proof',
    'stock_receipts',
    selected.id,
    pg_catalog.jsonb_build_object('proof_id', proof.id)
  );

  return public.get_stock_receipt(selected.id);
end;
$$;

revoke all on function public.discard_receipt_receiving_proof(uuid)
  from public, anon, service_role;
grant execute on function public.discard_receipt_receiving_proof(uuid)
  to authenticated;

notify pgrst, 'reload schema';

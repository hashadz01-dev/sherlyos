-- Receiving proof is mandatory before submit (draft → submitted) and before
-- verify (submitted → posted). Fail closed so UI gating cannot be bypassed.

create or replace function app_private.assert_receipt_has_receiving_proof(
  target_receipt uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.stock_receipt_receiving_proofs
    where stock_receipt_receiving_proofs.receipt_id = target_receipt
      and stock_receipt_receiving_proofs.verified_at is not null
  ) then
    raise exception 'receiving proof is required'
      using errcode = '23514';
  end if;
end;
$$;

revoke all on function app_private.assert_receipt_has_receiving_proof(uuid)
  from public, anon, authenticated, service_role;

create or replace function app_private.guard_receipt_requires_receiving_proof()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
    and new.status in ('submitted', 'posted')
    and old.status is distinct from new.status
  then
    perform app_private.assert_receipt_has_receiving_proof(new.id);
  end if;
  return new;
end;
$$;

revoke all on function app_private.guard_receipt_requires_receiving_proof()
  from public, anon, authenticated, service_role;

drop trigger if exists stock_receipts_requires_receiving_proof
  on public.stock_receipts;

create trigger stock_receipts_requires_receiving_proof
  before update of status on public.stock_receipts
  for each row
  execute function app_private.guard_receipt_requires_receiving_proof();

comment on function app_private.assert_receipt_has_receiving_proof(uuid) is
  'Fail closed: at least one finalized receiving proof must exist.';

comment on function app_private.guard_receipt_requires_receiving_proof() is
  'Blocks draft→submitted and submitted→posted without a finalized receiving proof.';

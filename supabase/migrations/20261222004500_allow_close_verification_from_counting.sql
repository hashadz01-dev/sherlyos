-- Store Keepers close a daily count while it is still counting.
-- close_stock_verification already accepts that status, but the header guard
-- only allowed counting -> submitted. The rejected update raised 42501, and
-- the app showed that as a permission error.
-- Resubmit after a return also moves recount -> submitted, which the guard
-- previously rejected the same way.

create or replace function app_private.guard_stock_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'verification records cannot be deleted' using errcode = '42501';
  end if;

  if old.status = 'closed' then
    raise exception 'closed verification cannot be changed' using errcode = '42501';
  end if;

  if new.id is distinct from old.id
    or new.verification_number is distinct from old.verification_number
    or new.godown_id is distinct from old.godown_id
    or new.business_date is distinct from old.business_date
    or new.snapshot_at is distinct from old.snapshot_at
    or new.started_by is distinct from old.started_by
    or new.started_at is distinct from old.started_at
    or new.created_at is distinct from old.created_at
  then
    raise exception 'verification identity cannot be changed' using errcode = '42501';
  end if;

  if old.status = new.status then
    null;
  elsif old.status = 'counting' and new.status in ('submitted', 'closed') then
    -- submitted: older submit path. closed: Store Keeper finishes the count.
    null;
  elsif old.status = 'submitted' and new.status in ('recount', 'review', 'closed') then
    null;
  elsif old.status = 'recount' and new.status in ('submitted', 'review', 'closed') then
    -- submitted: Store Keeper resubmits after a return for recount.
    null;
  elsif old.status = 'review' and new.status in ('recount', 'closed') then
    null;
  else
    raise exception 'verification cannot change status' using errcode = '42501';
  end if;

  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

-- Trigger functions stay private. CREATE OR REPLACE keeps the existing owner.
revoke all on function app_private.guard_stock_verification() from public, anon, authenticated, service_role;

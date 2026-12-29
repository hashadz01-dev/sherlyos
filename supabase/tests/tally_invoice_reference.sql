-- Tally invoice reference proofs. Rolls back.
-- Walks the real path: Accounts prepares GST records, Admin approves, GST is
-- calculated, then Accounts records the invoice TallyPrime issued.

begin;

create temp table fixture (name text primary key, id uuid not null default gen_random_uuid());
insert into fixture (name)
values ('admin'), ('accounts'), ('driver'), ('shop'), ('product'), ('branch'), ('note'), ('note_two');
grant select on fixture to authenticated;

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated',
  name || '.tallyref@example.com', now(), now()
from fixture where name in ('admin', 'accounts', 'driver');
insert into public.profiles (id, full_name, is_active)
select id, 'tallyref ' || name, true from fixture where name in ('admin', 'accounts', 'driver')
on conflict (id) do update set is_active = true;
insert into public.user_roles (user_id, role_id, assigned_by)
select fixture.id, roles.id, (select id from fixture where name = 'admin')
from fixture
join public.roles on roles.code = case fixture.name
  when 'admin' then 'admin' when 'accounts' then 'accounts' when 'driver' then 'delivery_person' end
on conflict do nothing;

create function pg_temp.act_as(who text) returns void language plpgsql as $$
declare actor uuid := (select id from fixture where name = who);
begin
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', actor, 'role', 'authenticated')::text, true);
end $$;

create function pg_temp.must_fail(statement text, expected text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlerrm not ilike '%' || expected || '%' then
      raise exception 'wrong failure for [%]: %', statement, sqlerrm;
    end if;
    return;
  end;
  raise exception 'should have failed: %', statement;
end $$;

-- Two reviewed bills. Dispatch, lots, and prices are outside this proof.
set local session_replication_role = replica;
insert into public.shops (id, name) select id, 'Tally ref shop' from fixture where name = 'shop';
insert into public.branches (id, code, name)
select id, 'tref', 'Tally ref godown' from fixture where name = 'branch';
insert into public.products (id, sku, name)
select id, 'TALLY-REF', 'Rice 50kg' from fixture where name = 'product';
insert into public.invoice_notes (
  id, note_number, status, version, idempotency_key, dispatch_id, order_id, shop_id, branch_id,
  as_of_date, dispatch_confirmed_at, currency_code, billed_cases, billed_quantity,
  subtotal_amount, tax_amount, grand_total, quantity_fingerprint, price_fingerprint, created_by
)
select id, 'IN-TREF-' || name, 'reviewed', 3, 'tref-' || name, gen_random_uuid(), gen_random_uuid(),
  (select id from fixture where name = 'shop'), (select id from fixture where name = 'branch'),
  current_date, now(), 'INR', 5, 5, 14250, 0, 14250, 'q', 'p',
  (select id from fixture where name = 'accounts')
from fixture where name in ('note', 'note_two');
insert into public.invoice_note_lines (
  invoice_note_id, line_no, order_line_id, product_id, lot_id, crate_id, product_sku, product_name,
  shipped_cases, billing_unit, billed_units_per_case, billed_quantity, unit_amount, line_amount,
  price_id, price_scope, price_effective_from
)
select id, 1, gen_random_uuid(), (select id from fixture where name = 'product'), gen_random_uuid(),
  gen_random_uuid(), 'TALLY-REF', 'Rice 50kg', 5, 'nos', 1, 5, 2850, 14250, gen_random_uuid(),
  'default', current_date
from fixture where name in ('note', 'note_two');
set local session_replication_role = origin;

create function pg_temp.record_call(note text, number text, total numeric) returns text
language sql as $$
  select format(
    'select public.record_tally_invoice_reference(%L, 3, %L, current_date - 1, %s, false)',
    (select id from fixture where name = note), number, total)
$$;

set local role authenticated;

-- Accounts prepares every record and cannot approve them.
select pg_temp.act_as('accounts');
create temp table prepared (kind text, id uuid, version integer) on commit drop;
insert into prepared
select 'operating_ownership', (row ->> 'id')::uuid, 2
from public.upsert_statutory_operating_ownership('TALLYREF', date '2020-01-01', 1) row
where public.submit_statutory_operating_ownership((row ->> 'id')::uuid, 1) is not null;
insert into prepared
select 'seller_identity', (row ->> 'id')::uuid, 2
from public.upsert_statutory_seller_identity(
  p_ownership_code => 'TALLYREF', p_legal_name => 'Seller', p_registered_address => 'Kochi',
  p_effective_from => date '2020-01-01', p_expected_version => 1, p_state_name => 'Kerala',
  p_state_code => '32', p_gstin => '32ADUPT5554F1Z4', p_bank_name => 'Axis Bank') row
where public.submit_statutory_seller_identity((row ->> 'id')::uuid, 1) is not null;
insert into prepared
select 'shop_tax', (row ->> 'id')::uuid, 2
from public.upsert_shop_tax_identity(
  p_shop_id => (select id from fixture where name = 'shop'), p_billing_name => 'Shop',
  p_billing_address => 'Kochi', p_registration_status => 'unregistered',
  p_effective_from => date '2020-01-01', p_expected_version => 1, p_state_code => '32') row
where public.submit_shop_tax_identity((row ->> 'id')::uuid, 1) is not null;
insert into prepared
select 'hsn', (row ->> 'id')::uuid, 2
from public.upsert_product_hsn_classification(
  p_product_id => (select id from fixture where name = 'product'), p_classification_kind => 'hsn',
  p_hsn_sac_code => '10063010', p_effective_from => date '2020-01-01', p_expected_version => 1) row
where public.submit_product_hsn_classification((row ->> 'id')::uuid, 1) is not null;
insert into prepared
select 'rate', (row ->> 'id')::uuid, 2
from public.upsert_tax_rate_schedule(
  p_schedule_code => 'RICE-0', p_treatment => 'intra_state', p_effective_from => date '2020-01-01',
  p_expected_version => 1, p_hsn_sac_code => '10063010', p_cgst_rate => 0, p_sgst_rate => 0) row
where public.submit_tax_rate_schedule((row ->> 'id')::uuid, 1) is not null;
insert into prepared
select 'policy', (row ->> 'id')::uuid, 2
from (values
  ('tax_inclusive_exclusive', '{"pricing":"exclusive"}'::jsonb),
  ('place_of_supply', '{"basis":"billing_state"}'),
  ('gst_component', '{"intra_state":"cgst_sgst","inter_state":"igst"}'),
  ('rounding', '{"mode":"nearest_half_up","increment":0.01}')
) policy (kind, payload)
cross join lateral public.upsert_statutory_policy(
  p_policy_kind => policy.kind, p_payload => policy.payload,
  p_effective_from => date '2020-01-01', p_expected_version => 1) row
where public.submit_statutory_policy((row ->> 'id')::uuid, 1) is not null;

select pg_temp.must_fail(
  format('select public.verify_statutory_seller_identity(%L, 2)', id), 'not authorized')
from prepared where kind = 'seller_identity';
select pg_temp.must_fail(
  $$select public.set_company_bill_details('X', '')$$, 'permission denied');
select pg_temp.must_fail(pg_temp.record_call('note', 'SDI/26-27/1', 14250), 'refresh the GST');

-- Admin approves.
select pg_temp.act_as('admin');
select case kind
  when 'operating_ownership' then public.verify_statutory_operating_ownership(id, version)
  when 'seller_identity' then public.verify_statutory_seller_identity(id, version)
  when 'shop_tax' then public.verify_shop_tax_identity(id, version)
  when 'hsn' then public.verify_product_hsn_classification(id, version)
  when 'rate' then public.verify_tax_rate_schedule(id, version)
  else public.verify_statutory_policy(id, version)
end is not null as verified from prepared;
select pg_temp.must_fail(
  $$select public.set_company_bill_details('X', 'hello')$$, 'payment QR must be');
do $$ begin
  if public.set_company_bill_details('THOPPUMPADY', 'upi://pay?pa=a@b') ->> 'bank_branch'
    is distinct from 'THOPPUMPADY' then raise exception 'bill details not saved'; end if;
end $$;

select pg_temp.act_as('accounts');
do $$
declare
  note uuid := (select id from fixture where name = 'note');
  result jsonb;
begin
  result := public.preview_invoice_tax(note, 3);
  if (result ->> 'calculated')::boolean is not true or (result ->> 'invoice_total')::numeric <> 14250 then
    raise exception 'GST did not calculate: %', result;
  end if;
  perform public.preview_invoice_tax((select id from fixture where name = 'note_two'), 3);
end $$;

select pg_temp.must_fail(pg_temp.record_call('note', 'SDI/26-27/1', 14251), 'does not match');
select pg_temp.must_fail(pg_temp.record_call('note', 'IN-20261221-000015', 14250), '1 to 16');
do $$
declare result jsonb;
begin
  execute pg_temp.record_call('note', ' sdi/26-27/19656 ', 14250) into result;
  if result ->> 'invoice_number' <> 'SDI/26-27/19656'
    or result #>> '{tax_snapshot,lines,0,hsn_sac_code}' <> '10063010'
    or result #>> '{seller_snapshot,bank_name}' <> 'Axis Bank'
  then raise exception 'reference is wrong: %', result; end if;
end $$;
select pg_temp.must_fail(pg_temp.record_call('note', 'SDI/26-27/2', 14250), 'already has');
select pg_temp.must_fail(pg_temp.record_call('note_two', 'SDI/26-27/19656', 14250), 'another bill');
select pg_temp.must_fail(
  format('select public.cancel_invoice_note(%L, 3, %L)', id, 'wrong'), 'cancel it in Tally')
from fixture where name = 'note';
select pg_temp.must_fail('select * from public.tally_invoice_references', 'permission denied');

select pg_temp.act_as('driver');
select pg_temp.must_fail(
  format('select public.get_tally_invoice_reference(%L)', id), 'permission denied')
from fixture where name = 'note';

-- Removing frees the number and keeps the history.
select pg_temp.act_as('accounts');
select public.remove_tally_invoice_reference(id, 'typed on the wrong bill')
from fixture where name = 'note';
do $$ declare result jsonb; begin
  execute pg_temp.record_call('note_two', 'SDI/26-27/19656', 14250.40) into result;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.tally_invoice_references
      where invoice_number = 'SDI/26-27/19656') <> 2 then
    raise exception 'removed reference must be kept';
  end if;
end $$;

select 'PASS tally_invoice_reference' as result;
rollback;

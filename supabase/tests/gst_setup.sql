-- GST setup proofs. Rolls back.
-- Accounts fills in HSN, rates, and states in one save, Admin approves them in one
-- step, and the invoice note then calculates CGST and SGST.

begin;

create temp table fixture (name text primary key, id uuid not null default gen_random_uuid());
insert into fixture (name)
values ('admin'), ('accounts'), ('driver'), ('office'), ('shop'), ('product'), ('other'), ('branch'), ('note'), ('note_two');
grant select on fixture to authenticated;

-- The live project has this role; a database built only from migrations may not.
insert into public.roles (code, name, description)
values ('office_manager', 'Office Manager', 'Plans deliveries.')
on conflict (code) do nothing;
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id from public.roles
join public.permissions on permissions.code in ('operations.monitor', 'office_manager.godowns.all')
where roles.code = 'office_manager'
on conflict do nothing;

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated',
  name || '.gstsetup@example.com', now(), now()
from fixture where name in ('admin', 'accounts', 'driver', 'office');
insert into public.profiles (id, full_name, is_active)
select id, 'gstsetup ' || name, true from fixture where name in ('admin', 'accounts', 'driver', 'office')
on conflict (id) do update set is_active = true;
insert into public.user_roles (user_id, role_id, assigned_by)
select fixture.id, roles.id, (select id from fixture where name = 'admin')
from fixture
join public.roles on roles.code = case fixture.name
  when 'admin' then 'admin' when 'accounts' then 'accounts' when 'driver' then 'driver'
  when 'office' then 'office_manager' end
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
insert into public.shops (id, name) select id, 'GST setup shop' from fixture where name = 'shop';
insert into public.branches (id, code, name)
select id, 'gst', 'GST setup godown' from fixture where name = 'branch';
insert into public.products (id, sku, name)
select id, 'GST-SETUP', 'Rice 50kg' from fixture where name = 'product';
insert into public.products (id, sku, name)
select id, 'GST-OTHER', 'Rice 5kg' from fixture where name = 'other';
insert into public.invoice_notes (
  id, note_number, status, version, idempotency_key, dispatch_id, order_id, shop_id, branch_id,
  as_of_date, dispatch_confirmed_at, currency_code, billed_cases, billed_quantity,
  subtotal_amount, tax_amount, grand_total, quantity_fingerprint, price_fingerprint, created_by
)
select id, 'IN-GST-' || name, 'reviewed', 3, 'gst-' || name, gen_random_uuid(), gen_random_uuid(),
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
  gen_random_uuid(), 'GST-SETUP', 'Rice 50kg', 5, 'nos', 1, 5, 2850, 14250, gen_random_uuid(),
  'default', current_date
from fixture where name in ('note', 'note_two');
set local session_replication_role = origin;


create function pg_temp.save(who text, rate numeric, starts date, inclusive boolean default null)
returns jsonb language plpgsql as $$
begin
  perform pg_temp.act_as(who);
  return public.save_gst_setup(starts, inclusive,
    jsonb_build_array(jsonb_build_object(
      'product_id', (select id from fixture where name = 'product'),
      'hsn', '10063010', 'gst_rate', rate)),
    jsonb_build_array(jsonb_build_object(
      'shop_id', (select id from fixture where name = 'shop'),
      'address', 'Thevara, Kochi', 'state_code', '32')));
end $$;
create function pg_temp.status(setup jsonb, part text, who text) returns text language sql as $$
  select item ->> 'status' from jsonb_array_elements(setup -> part) item
  where item ->> 'id' = (select id::text from fixture where name = who)
$$;
create function pg_temp.expect(actual text, wanted text, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from wanted then
    raise exception '%: got %, wanted %', label, actual, wanted;
  end if;
end $$;

set local role authenticated;

select pg_temp.must_fail(
  $$select pg_temp.save('accounts', 5, date '2020-01-01', false)$$, 'business code');

select pg_temp.act_as('admin');
do $$
declare saved jsonb;
begin
  perform public.upsert_statutory_operating_ownership('GSTSETUP', date '2020-01-01', 1);
  saved := public.upsert_statutory_seller_identity(
    p_ownership_code => 'GSTSETUP', p_legal_name => 'Seller', p_registered_address => 'Kochi',
    p_effective_from => date '2020-01-01', p_expected_version => 1, p_state_name => 'Kerala',
    p_state_code => '32', p_gstin => '32ADUPT5554F1Z4');
  perform public.submit_statutory_seller_identity((saved ->> 'id')::uuid, 1);
  perform public.verify_statutory_seller_identity((saved ->> 'id')::uuid, 2);
end $$;

-- Accounts saves; nothing counts until Admin approves.
do $$
declare
  setup jsonb := pg_temp.save('accounts', 5, date '2020-01-01', false);
  note uuid := (select id from fixture where name = 'note');
begin
  perform pg_temp.expect(pg_temp.status(setup, 'products', 'product'), 'waiting', 'product');
  perform pg_temp.expect(pg_temp.status(setup, 'products', 'other'), 'missing', 'other product');
  perform pg_temp.expect(pg_temp.status(setup, 'shops', 'shop'), 'waiting', 'shop');
  perform pg_temp.expect(setup ->> 'waiting', '8', 'records waiting');
  perform pg_temp.expect(
    public.preview_invoice_tax(note, 3) ->> 'calculated', 'false', 'before approval');
end $$;
select pg_temp.must_fail('select public.approve_gst_setup()', 'not authorized');

select pg_temp.act_as('admin');
select pg_temp.expect(public.approve_gst_setup() ->> 'waiting', '0', 'after approval');

-- The Office Manager can read and calculate GST on a note they can already open.
select pg_temp.act_as('office');
do $$
declare
  result jsonb := public.preview_invoice_tax((select id from fixture where name = 'note'), 3);
begin
  perform pg_temp.expect(result ->> 'cgst_amount', '356.25', 'CGST');
  perform pg_temp.expect(result ->> 'sgst_amount', '356.25', 'SGST');
  perform pg_temp.expect(result ->> 'invoice_total', '14962.50', 'total');
  perform pg_temp.expect(result #>> '{lines,0,hsn_sac_code}', '10063010', 'HSN');
end $$;
select pg_temp.must_fail('select public.get_gst_setup()', 'not authorized');
select pg_temp.act_as('driver');
select pg_temp.must_fail(format('select public.preview_invoice_tax(%L, 3)', id), 'not authorized')
from fixture where name = 'note';

-- Saving the same values again changes nothing.
do $$
begin
  perform pg_temp.save('admin', 5, date '2020-01-01', false);
  perform pg_temp.expect(
    public.get_invoice_tax_preview((select id from fixture where name = 'note')) ->> 'calculated',
    'true', 'preview kept');
end $$;

-- A new rate from tomorrow keeps the old one for today's invoices.
do $$
declare setup jsonb := pg_temp.save('admin', 18, current_date + 1); result jsonb;
begin
  perform pg_temp.expect(pg_temp.status(setup, 'products', 'product'), 'approved', 'new rate');
  result := public.preview_invoice_tax((select id from fixture where name = 'note_two'), 3);
  perform pg_temp.expect(result ->> 'invoice_total', '14962.50', 'old period');
end $$;
-- A correction from the first day replaces everything after it.
do $$
declare setup jsonb := pg_temp.save('admin', 12, date '2020-01-01', true); result jsonb;
begin
  result := public.preview_invoice_tax((select id from fixture where name = 'note_two'), 3);
  perform pg_temp.expect(result ->> 'invoice_total', '14250.00', 'price includes GST');
  perform pg_temp.expect(result ->> 'taxable_value', '12723.21', 'taxable value');
end $$;

-- One HSN code cannot carry two rates.
select pg_temp.must_fail(format(
  'select public.save_gst_setup(current_date, null, %L)', jsonb_build_array(jsonb_build_object(
    'product_id', id, 'hsn', '10063010', 'gst_rate', 0))), 'already used at another GST rate')
from fixture where name = 'other';
select pg_temp.must_fail(format(
  'select public.save_gst_setup(current_date, null, %L)', jsonb_agg(jsonb_build_object(
    'product_id', id, 'hsn', '10063010', 'gst_rate', case name when 'other' then 0 else 5 end))),
  'two different GST rates')
from fixture where name in ('product', 'other');
select pg_temp.must_fail(format(
  'select public.save_gst_setup(current_date, null, %L)', jsonb_build_array(jsonb_build_object(
    'product_id', id, 'hsn', '12', 'gst_rate', 5))), 'check the HSN code')
from fixture where name = 'other';
select pg_temp.must_fail(format(
  'select public.save_gst_setup(current_date, null, ''[]'', %L)', jsonb_build_array(
    jsonb_build_object('shop_id', id, 'state_code', '33', 'gstin', '32ADUPT5554F1Z4',
      'address', 'x'))), 'another state')
from fixture where name = 'shop';

select 'PASS gst_setup' as result;
rollback;

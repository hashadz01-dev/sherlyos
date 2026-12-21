-- Store Keeper records and submits a receipt. Accounts verifies and posts it.
-- The creator cannot verify the same receipt, even if a login later holds both roles.

update public.permissions
set description = 'Verify a submitted receipt and post accepted cases. Accounts reviews Store Keeper receiving.'
where code = 'receiving.verify';

delete from public.role_permissions
where role_id = (select id from public.roles where code = 'store_keeper')
  and permission_id = (select id from public.permissions where code = 'receiving.verify');

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'receiving.verify'
where roles.code = 'accounts'
on conflict do nothing;

create or replace function public.verify_stock_receipt_before_selling_price(target_receipt uuid, idempotency_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
  cleaned_key text;
  fingerprint text;
  selected_branch uuid;
  crate_ids uuid[];
  line_record record;
  attribution_row record;
  created_id uuid;
  reference_number text;
  dual_write boolean := app_private.stock_lots_dual_write_enabled();
  product_policy text;
  cleaned_code text;
  new_lot uuid;
  attr_total integer;
  lot_deltas jsonb;
begin
  perform app_private.assert_permission('receiving.verify');
  cleaned_key := app_private.clean_idempotency_key(idempotency_key);
  selected := app_private.lock_stock_receipt(target_receipt);

  if not app_private.can_work_at_branch(selected.godown_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  fingerprint := app_private.receipt_posting_fingerprint(selected.id);

  if selected.status = 'posted' then
    if selected.posting_idempotency_key = cleaned_key
      and selected.posting_fingerprint = fingerprint then
      return app_private.stock_receipt_payload(selected.id);
    end if;
    raise exception 'idempotency key was already used for a different request'
      using errcode = '23505';
  end if;

  if selected.status is distinct from 'submitted' then
    raise exception 'receipt cannot be verified' using errcode = '42501';
  end if;

  -- Segregation of duties: the Store Keeper who entered the receipt cannot post it.
  if selected.created_by = auth.uid() then
    raise exception 'receipt creator cannot verify this receipt' using errcode = '42501';
  end if;

  perform suppliers.id from public.suppliers
  where suppliers.id = selected.supplier_id for update;

  if not exists (
    select 1 from public.suppliers
    where suppliers.id = selected.supplier_id and suppliers.is_active
  ) then
    raise exception 'supplier is inactive or missing' using errcode = '23514';
  end if;

  perform products.id
  from public.products
  where products.id in (
    select stock_receipt_lines.product_id from public.stock_receipt_lines
    where stock_receipt_lines.receipt_id = selected.id
  )
  order by products.id
  for update;

  if exists (
    select 1 from public.stock_receipt_lines
    left join public.products on products.id = stock_receipt_lines.product_id
    where stock_receipt_lines.receipt_id = selected.id
      and (products.id is null or not products.is_active)
  ) then
    raise exception 'product is inactive or missing' using errcode = '23514';
  end if;

  select coalesce(array_agg(distinct stock_receipt_lines.destination_crate_id), '{}')
  into crate_ids
  from public.stock_receipt_lines
  where stock_receipt_lines.receipt_id = selected.id;

  selected_branch := app_private.prepare_stock_locations(crate_ids);
  if selected_branch is distinct from selected.godown_id then
    raise exception 'destination crate is outside this godown' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.stock_receipt_lines
    join public.crates on crates.id = stock_receipt_lines.destination_crate_id
    join public.zones on zones.id = crates.zone_id
    join public.branches on branches.id = zones.branch_id
    where stock_receipt_lines.receipt_id = selected.id
      and (
        not crates.is_active or not zones.is_active or not branches.is_active
        or zones.branch_id is distinct from selected.godown_id
      )
  ) then
    raise exception 'location is inactive' using errcode = '23514';
  end if;

  for line_record in
    select
      stock_receipt_lines.id,
      stock_receipt_lines.product_id,
      stock_receipt_lines.destination_crate_id,
      stock_receipt_lines.accepted_cases
    from public.stock_receipt_lines
    where stock_receipt_lines.receipt_id = selected.id
      and stock_receipt_lines.accepted_cases > 0
    order by
      stock_receipt_lines.destination_crate_id,
      stock_receipt_lines.product_id,
      stock_receipt_lines.id
  loop
    reference_number := 'RR-'
      || pg_catalog.to_char(pg_catalog.clock_timestamp(), 'YYYYMMDD')
      || '-'
      || pg_catalog.lpad(pg_catalog.nextval('public.stock_reference_seq')::text, 6, '0');

    insert into public.stock_transactions (
      transaction_type, reference_number, actor_id, idempotency_key, request_fingerprint,
      notes, product_id, destination_crate_id, quantity, receipt_id, receipt_line_id
    ) values (
      'RECEIPT', reference_number, auth.uid(),
      selected.id::text || '-' || line_record.id::text,
      fingerprint || '|' || line_record.id::text,
      selected.receipt_number, line_record.product_id,
      line_record.destination_crate_id, line_record.accepted_cases,
      selected.id, line_record.id
    )
    returning id into created_id;

    if dual_write then
      product_policy := app_private.require_product_expiry_policy(line_record.product_id);

      select coalesce(sum(attributions.carton_quantity), 0) into attr_total
      from public.stock_receipt_line_lot_attributions attributions
      where attributions.receipt_line_id = line_record.id;

      if attr_total is distinct from line_record.accepted_cases then
        raise exception
          'receipt line % requires lot attributions totaling accepted_cases (%)',
          line_record.id, line_record.accepted_cases
          using errcode = '23514';
      end if;

      lot_deltas := '[]'::jsonb;

      for attribution_row in
        select *
        from public.stock_receipt_line_lot_attributions
        where stock_receipt_line_lot_attributions.receipt_line_id = line_record.id
        order by sort_order, id
      loop
        cleaned_code := app_private.assert_lot_metadata_for_policy(
          product_policy,
          attribution_row.manufacturer_lot_code,
          attribution_row.manufactured_on,
          attribution_row.expiry_date
        );

        insert into public.stock_lots (
          product_id, branch_id, supplier_id, manufacturer_lot_code, manufactured_on,
          expiry_date, received_on, status, origin, source_receipt_line_id,
          source_transaction_id, created_by
        ) values (
          line_record.product_id, selected.godown_id, selected.supplier_id,
          cleaned_code, attribution_row.manufactured_on, attribution_row.expiry_date,
          pg_catalog.clock_timestamp(), 'available', 'receipt',
          line_record.id, created_id, auth.uid()
        )
        returning id into new_lot;

        insert into public.stock_ledger (
          transaction_id, product_id, crate_id, quantity, actor_id, posted_at, lot_id
        )
        select created_id, line_record.product_id, line_record.destination_crate_id,
          attribution_row.carton_quantity, stock_transactions.actor_id, stock_transactions.posted_at, new_lot
        from public.stock_transactions
        where stock_transactions.id = created_id;

        lot_deltas := lot_deltas || jsonb_build_array(jsonb_build_object(
          'product_id', line_record.product_id,
          'lot_id', new_lot,
          'crate_id', line_record.destination_crate_id,
          'quantity', attribution_row.carton_quantity
        ));
      end loop;

      perform app_private.apply_lot_aware_stock_deltas(created_id, lot_deltas);
    else
      insert into public.stock_ledger (
        transaction_id, product_id, crate_id, quantity, actor_id, posted_at
      )
      select created_id, line_record.product_id, line_record.destination_crate_id,
        line_record.accepted_cases, stock_transactions.actor_id, stock_transactions.posted_at
      from public.stock_transactions
      where stock_transactions.id = created_id;

      perform app_private.apply_stock_delta(
        line_record.destination_crate_id,
        line_record.product_id,
        line_record.accepted_cases
      );
    end if;
  end loop;

  update public.stock_receipts
  set
    status = 'posted',
    verified_by = auth.uid(),
    verified_at = pg_catalog.clock_timestamp(),
    posted_at = pg_catalog.clock_timestamp(),
    posting_idempotency_key = cleaned_key,
    posting_fingerprint = fingerprint
  where stock_receipts.id = selected.id;

  perform app_private.write_audit(
    auth.uid(), 'verify_stock_receipt', 'stock_receipts', selected.id,
    pg_catalog.jsonb_build_object(
      'receipt_number', selected.receipt_number,
      'idempotency_key', cleaned_key,
      'dual_write', dual_write
    )
  );

  return app_private.stock_receipt_payload(selected.id);
exception
  when unique_violation then
    raise exception 'idempotency key was already used for a different request'
      using errcode = '23505';
end;
$$;

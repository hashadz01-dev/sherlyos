-- Store Keeper saves lot cases on a draft receipt. Submit fails closed without
-- those lots. Accounts reviews the submitted receipt and verifies or rejects it.

create or replace function app_private.assert_receipt_lot_attributions_ready(
  target_receipt uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  line_record record;
  attr_total integer;
begin
  if not app_private.stock_lots_dual_write_enabled() then
    return;
  end if;

  for line_record in
    select
      stock_receipt_lines.id,
      stock_receipt_lines.accepted_cases,
      products.expiry_policy
    from public.stock_receipt_lines
    join public.products on products.id = stock_receipt_lines.product_id
    where stock_receipt_lines.receipt_id = target_receipt
  loop
    if line_record.expiry_policy is null and line_record.accepted_cases > 0 then
      raise exception 'product expiry policy is unclassified' using errcode = '23514';
    end if;

    select coalesce(sum(attributions.carton_quantity), 0)
    into attr_total
    from public.stock_receipt_line_lot_attributions attributions
    where attributions.receipt_line_id = line_record.id;

    if line_record.accepted_cases = 0 then
      if attr_total <> 0 then
        raise exception 'zero-accepted lines cannot have lot attributions'
          using errcode = '23514';
      end if;
    elsif attr_total is distinct from line_record.accepted_cases then
      raise exception
        'receipt line % requires lot attributions totaling accepted_cases (%)',
        line_record.id,
        line_record.accepted_cases
        using errcode = '23514';
    end if;

    if line_record.expiry_policy = 'expiry_controlled'
      and exists (
        select 1
        from public.stock_receipt_line_lot_attributions attributions
        where attributions.receipt_line_id = line_record.id
          and attributions.expiry_date is null
      ) then
      raise exception 'expiry_date is required for expiry_controlled products'
        using errcode = '23514';
    end if;
  end loop;
end;
$$;

revoke all on function app_private.assert_receipt_lot_attributions_ready(uuid)
  from public, anon, authenticated, service_role;

create or replace function app_private.guard_receipt_requires_lot_attributions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
    and new.status = 'submitted'
    and old.status is distinct from new.status
  then
    perform app_private.assert_receipt_lot_attributions_ready(new.id);
  end if;
  return new;
end;
$$;

revoke all on function app_private.guard_receipt_requires_lot_attributions()
  from public, anon, authenticated, service_role;

drop trigger if exists stock_receipts_requires_lot_attributions
  on public.stock_receipts;

create trigger stock_receipts_requires_lot_attributions
  before update of status on public.stock_receipts
  for each row
  execute function app_private.guard_receipt_requires_lot_attributions();

create or replace function public.submit_stock_receipt(target_receipt uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.stock_receipts;
begin
  perform app_private.assert_permission('receiving.execute');
  selected := app_private.lock_stock_receipt(target_receipt);

  if selected.created_by is distinct from auth.uid()
    or selected.status is distinct from 'draft'
    or not app_private.can_work_at_branch(selected.godown_id) then
    raise exception 'receipt cannot be submitted' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.stock_receipt_lines
    where stock_receipt_lines.receipt_id = selected.id
  ) then
    raise exception 'a receipt needs at least one line' using errcode = '23514';
  end if;

  perform app_private.assert_refill_receipt_quantities(selected.id);
  -- Store Keeper must record lot cases before Accounts can review the receipt.
  perform app_private.assert_receipt_lot_attributions_ready(selected.id);

  update public.stock_receipts
  set status = 'submitted'
  where stock_receipts.id = selected.id;

  perform app_private.write_audit(
    auth.uid(),
    'submit_stock_receipt',
    'stock_receipts',
    selected.id,
    '{}'::jsonb
  );

  return app_private.stock_receipt_payload(selected.id);
end;
$$;

revoke all on function public.submit_stock_receipt(uuid) from public, anon, service_role;
grant execute on function public.submit_stock_receipt(uuid) to authenticated;

create or replace function public.set_stock_receipt_line_lot_attributions(
  target_receipt_line uuid,
  attributions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_line public.stock_receipt_lines%rowtype;
  selected_receipt public.stock_receipts%rowtype;
  product_policy text;
  item jsonb;
  idx integer := 0;
  total_qty integer := 0;
  cleaned_code text;
  mfg date;
  exp date;
  qty integer;
begin
  -- Only the Store Keeper who created the draft records lot cases.
  perform app_private.assert_permission('receiving.execute');

  if attributions is null or jsonb_typeof(attributions) is distinct from 'array' then
    raise exception 'attributions must be a json array' using errcode = '23514';
  end if;

  select *
  into selected_line
  from public.stock_receipt_lines
  where stock_receipt_lines.id = target_receipt_line
  for update;

  if not found then
    raise exception 'receipt line not found' using errcode = '42501';
  end if;

  select *
  into selected_receipt
  from public.stock_receipts
  where stock_receipts.id = selected_line.receipt_id
  for update;

  if selected_receipt.created_by is distinct from auth.uid()
    or not app_private.can_work_at_branch(selected_receipt.godown_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if selected_receipt.status is distinct from 'draft' then
    raise exception 'receipt lot attributions cannot change in status %', selected_receipt.status
      using errcode = '42501';
  end if;

  select products.expiry_policy
  into product_policy
  from public.products
  where products.id = selected_line.product_id
  for update;

  if not found then
    raise exception 'product not found' using errcode = '23514';
  end if;

  if product_policy is null then
    raise exception 'product expiry policy is unclassified' using errcode = '23514';
  end if;

  delete from public.stock_receipt_line_lot_attributions
  where stock_receipt_line_lot_attributions.receipt_line_id = target_receipt_line;

  for item in select value from jsonb_array_elements(attributions)
  loop
    begin
      qty := (item ->> 'carton_quantity')::integer;
    exception
      when invalid_text_representation or datatype_mismatch then
        raise exception 'attribution carton_quantity must be a positive integer'
          using errcode = '23514';
    end;

    if qty is null or qty < 1 then
      raise exception 'attribution carton_quantity must be a positive integer'
        using errcode = '23514';
    end if;

    begin
      cleaned_code := nullif(pg_catalog.btrim(coalesce(item ->> 'manufacturer_lot_code', '')), '');
      mfg := nullif(item ->> 'manufactured_on', '')::date;
      exp := nullif(item ->> 'expiry_date', '')::date;
    exception
      when invalid_text_representation or datatype_mismatch then
        raise exception 'attribution date fields must be valid dates'
          using errcode = '23514';
    end;

    if product_policy = 'expiry_controlled' and exp is null then
      raise exception 'expiry_date is required for expiry_controlled products'
        using errcode = '23514';
    end if;

    if product_policy = 'non_expiring' and exp is not null then
      raise exception 'expiry_date must be null for non_expiring products'
        using errcode = '23514';
    end if;

    if mfg is not null and exp is not null and mfg > exp then
      raise exception 'manufactured_on cannot be after expiry_date' using errcode = '23514';
    end if;

    insert into public.stock_receipt_line_lot_attributions (
      receipt_line_id, carton_quantity, manufacturer_lot_code,
      manufactured_on, expiry_date, sort_order, created_by
    )
    values (
      target_receipt_line, qty, cleaned_code, mfg, exp, idx, auth.uid()
    );

    total_qty := total_qty + qty;
    idx := idx + 1;
  end loop;

  if selected_line.accepted_cases = 0 then
    if idx <> 0 then
      raise exception 'zero-accepted lines cannot have lot attributions'
        using errcode = '23514';
    end if;
  elsif total_qty is distinct from selected_line.accepted_cases then
    raise exception 'attribution quantities (%) must equal accepted_cases (%)',
      total_qty, selected_line.accepted_cases
      using errcode = '23514';
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'set_stock_receipt_line_lot_attributions',
    'stock_receipt_lines',
    target_receipt_line,
    pg_catalog.jsonb_build_object(
      'attribution_count', idx,
      'total_quantity', total_qty
    )
  );

  return (
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', attr.id,
        'carton_quantity', attr.carton_quantity,
        'manufacturer_lot_code', attr.manufacturer_lot_code,
        'manufactured_on', attr.manufactured_on,
        'expiry_date', attr.expiry_date,
        'sort_order', attr.sort_order
      )
      order by attr.sort_order, attr.id
    ), '[]'::jsonb)
    from public.stock_receipt_line_lot_attributions attr
    where attr.receipt_line_id = target_receipt_line
  );
end;
$$;

create or replace function public.classify_unclassified_product_for_receiving(
  target_product uuid,
  new_policy text
)
returns public.products
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.products%rowtype;
  cleaned text;
  lot_count integer;
begin
  -- Store Keeper classifies while capturing a draft. Accounts does not add this data.
  if not (
    (select app_private.has_permission('receiving.execute'))
    or (select app_private.has_permission('products.expiry_policy.manage'))
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  cleaned := nullif(pg_catalog.btrim(coalesce(new_policy, '')), '');
  if cleaned is null or cleaned not in ('expiry_controlled', 'non_expiring') then
    raise exception 'expiry policy is invalid' using errcode = '23514';
  end if;

  select *
  into selected
  from public.products
  where products.id = target_product
  for update;

  if not found then
    raise exception 'product not found' using errcode = '42501';
  end if;

  if selected.expiry_policy is not distinct from cleaned then
    return selected;
  end if;

  if selected.expiry_policy is not null then
    raise exception 'expiry policy is already classified' using errcode = '23514';
  end if;

  select count(*)::integer
  into lot_count
  from public.stock_lots
  where stock_lots.product_id = target_product;

  if lot_count > 0 then
    raise exception 'expiry policy cannot change while stock lots exist for this product'
      using errcode = '23514';
  end if;

  update public.products
  set expiry_policy = cleaned
  where products.id = target_product
  returning * into selected;

  perform app_private.write_audit(
    (select auth.uid()),
    'classify_unclassified_product_for_receiving',
    'products',
    target_product,
    pg_catalog.jsonb_build_object('expiry_policy', cleaned)
  );

  return selected;
end;
$$;

create or replace function app_private.can_edit_receipt_receiving_proof(
  candidate public.stock_receipts
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return false;
  end if;

  -- Proof is captured by the Store Keeper before submit. Accounts only reviews it.
  if candidate.status not in ('draft', 'held') then
    return false;
  end if;

  if not app_private.can_work_at_branch(candidate.godown_id) then
    return false;
  end if;

  return app_private.has_permission('receiving.execute')
    and candidate.created_by = auth.uid();
end;
$$;

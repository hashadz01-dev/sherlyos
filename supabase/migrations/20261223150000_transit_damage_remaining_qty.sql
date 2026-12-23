-- Transit damage is one dispatch, many products. The old unique index allowed
-- only one open transit report per dispatch, so a second damaged product could
-- not be saved. Remaining reserved cases now cap every open transit report.

drop index if exists public.damage_reports_open_transit_dispatch_idx;

create index if not exists damage_reports_transit_dispatch_idx
  on public.damage_reports (dispatch_id)
  where scenario = 'transit'
    and dispatch_id is not null;

-- Cases already claimed by other open transit reports on this dispatch.
create or replace function app_private.damage_open_transit_qty(
  target_dispatch uuid,
  target_product uuid,
  target_crate uuid,
  target_lot uuid,
  exclude_report uuid
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(damage_report_lines.quantity_cases), 0)::integer
  from public.damage_reports
  join public.damage_report_lines
    on damage_report_lines.damage_report_id = damage_reports.id
  where damage_reports.dispatch_id = target_dispatch
    and damage_reports.scenario = 'transit'
    and damage_reports.status not in ('cancelled', 'rejected')
    and (exclude_report is null or damage_reports.id <> exclude_report)
    and damage_report_lines.product_id = target_product
    and (
      target_crate is null
      or damage_report_lines.crate_id is null
      or damage_report_lines.crate_id = target_crate
    )
    and (
      target_lot is null
      or damage_report_lines.lot_id is null
      or damage_report_lines.lot_id = target_lot
    );
$$;

revoke all on function app_private.damage_open_transit_qty(uuid, uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function app_private.replace_damage_lines(
  target_report uuid,
  scenario text,
  target_godown uuid,
  source_receipt uuid,
  source_picking uuid,
  source_dispatch uuid,
  report_lines jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  line_product uuid;
  line_crate uuid;
  line_lot uuid;
  line_receipt uuid;
  line_qty integer;
  line_reason text;
  line_notes text;
  sort_no integer := 0;
  picking uuid;
  reserved_qty integer;
  reported_qty integer;
  damaged_qty integer;
  already_qty integer;
  dual_write boolean := app_private.stock_lots_dual_write_enabled();
begin
  if report_lines is null or pg_catalog.jsonb_typeof(report_lines) is distinct from 'array'
    or pg_catalog.jsonb_array_length(report_lines) < 1
  then
    raise exception 'a damage report needs at least one line' using errcode = '23514';
  end if;

  delete from public.damage_report_lines
  where damage_report_lines.damage_report_id = target_report;

  if scenario = 'loading' then
    select coalesce(source_picking, stock_dispatch_requests.picking_request_id)
    into picking
    from public.stock_dispatch_requests
    where stock_dispatch_requests.id = source_dispatch;

    picking := coalesce(source_picking, picking);
  elsif scenario = 'transit' then
    -- Serialize remaining-quantity checks for this consumed dispatch.
    perform 1
    from public.stock_dispatch_requests
    where stock_dispatch_requests.id = source_dispatch
    for update;

    select stock_dispatch_requests.picking_request_id
    into picking
    from public.stock_dispatch_requests
    where stock_dispatch_requests.id = source_dispatch;
  end if;

  for item in
    select value from jsonb_array_elements(report_lines)
  loop
    sort_no := sort_no + 1;
    begin
      line_product := (item ->> 'product_id')::uuid;
    exception
      when others then
        raise exception 'product is required' using errcode = '23514';
    end;

    if line_product is null or not exists (
      select 1 from public.products where products.id = line_product
    ) then
      raise exception 'product is inactive or missing' using errcode = '23514';
    end if;

    begin
      line_crate := nullif(item ->> 'crate_id', '')::uuid;
    exception
      when others then
        raise exception 'crate is invalid' using errcode = '23514';
    end;

    begin
      line_lot := nullif(item ->> 'lot_id', '')::uuid;
    exception
      when others then
        raise exception 'stock lot is invalid' using errcode = '23514';
    end;

    begin
      line_receipt := nullif(item ->> 'receipt_line_id', '')::uuid;
    exception
      when others then
        raise exception 'receipt line is invalid' using errcode = '23514';
    end;

    line_qty := app_private.receipt_case_count(item -> 'quantity_cases');
    if line_qty < 1 then
      raise exception 'quantity must be a whole number of carton cases'
        using errcode = '23514';
    end if;

    line_reason := pg_catalog.btrim(coalesce(item ->> 'damage_reason', ''));
    if pg_catalog.char_length(line_reason) < 1
      or pg_catalog.char_length(line_reason) > 80
    then
      raise exception 'damage reason is required' using errcode = '23514';
    end if;

    line_notes := app_private.clean_verification_text(item ->> 'notes', false);
    perform app_private.assert_optional_damage_lot(line_lot, line_product, target_godown);

    if scenario in ('refill_supply', 'unloading') then
      if line_receipt is null then
        raise exception 'inbound damage requires a receipt line' using errcode = '23514';
      end if;

      select stock_receipt_lines.damaged_cases, stock_receipt_lines.destination_crate_id
      into damaged_qty, line_crate
      from public.stock_receipt_lines
      join public.stock_receipts
        on stock_receipts.id = stock_receipt_lines.receipt_id
      where stock_receipt_lines.id = line_receipt
        and stock_receipt_lines.receipt_id = source_receipt
        and stock_receipt_lines.product_id = line_product
        and stock_receipts.godown_id = target_godown
      for update of stock_receipt_lines;

      if not found then
        raise exception 'receipt line does not match this damage report'
          using errcode = '23514';
      end if;

      already_qty := app_private.damage_open_receipt_qty(line_receipt, target_report);
      if already_qty + line_qty > damaged_qty then
        raise exception 'damaged quantity exceeds the receipt line'
          using errcode = '23514';
      end if;
    elsif scenario in ('storage', 'loading') then
      perform app_private.assert_crate_in_godown(line_crate, target_godown);

      -- Dual-write storage drafts must name the damaged lot at draft time so
      -- submit isolation never depends on a SQL workaround or browser guess.
      if scenario = 'storage' and dual_write then
        if line_lot is null then
          raise exception 'storage damage requires a lot when lot-aware dual-write is enabled'
            using errcode = '23514';
        end if;

        if not exists (
          select 1
          from public.stock_lot_balances
          join public.stock_lots on stock_lots.id = stock_lot_balances.lot_id
          where stock_lot_balances.lot_id = line_lot
            and stock_lot_balances.crate_id = line_crate
            and stock_lots.product_id = line_product
            and stock_lots.branch_id = target_godown
        ) then
          raise exception 'stock lot is not available at the selected crate'
            using errcode = '23514';
        end if;

        -- Early reject against the same available floor submit uses; submit
        -- still re-checks under grain locks for concurrency.
        if line_qty > app_private.picking_available_cases(line_lot, line_crate) then
          raise exception 'insufficient unreserved stock' using errcode = '23514';
        end if;
      end if;
    elsif scenario = 'shop_return' then
      -- Anti product-swap: only products billed on a reviewed invoice for this shop.
      if not exists (
        select 1
        from public.damage_reports
        where damage_reports.id = target_report
          and damage_reports.shop_id is not null
          and app_private.shop_return_product_from_reviewed_invoice(
            damage_reports.shop_id,
            line_product
          )
      ) then
        raise exception 'product was not sold to this shop on a reviewed invoice'
          using errcode = '23514';
      end if;

      if line_crate is not null then
        perform app_private.assert_crate_in_godown(line_crate, target_godown);
      end if;
    elsif scenario = 'transit' then
      if line_crate is not null then
        perform app_private.assert_crate_in_godown(line_crate, target_godown);
      end if;
    end if;

    if scenario in ('loading', 'transit') then
      if picking is null then
        raise exception 'loading damage requires a reserved grain' using errcode = '23514';
      end if;

      select coalesce(sum(stock_reservations.reserved_cases), 0)
      into reserved_qty
      from public.stock_reservations
      where stock_reservations.picking_request_id = picking
        and stock_reservations.product_id = line_product
        and (
          line_crate is null
          or stock_reservations.crate_id = line_crate
        );

      if reserved_qty < 1 then
        raise exception 'loading damage requires a reserved grain' using errcode = '23514';
      end if;
    end if;

    insert into public.damage_report_lines (
      damage_report_id, product_id, crate_id, lot_id, receipt_line_id,
      quantity_cases, damage_reason, notes, sort_order
    )
    values (
      target_report, line_product, line_crate, line_lot, line_receipt,
      line_qty, line_reason, line_notes, sort_no
    );
  end loop;

  if scenario in ('loading', 'transit') then
    for line_product in
      select distinct damage_report_lines.product_id
      from public.damage_report_lines
      where damage_report_lines.damage_report_id = target_report
    loop
      select coalesce(sum(damage_report_lines.quantity_cases), 0)
      into reported_qty
      from public.damage_report_lines
      where damage_report_lines.damage_report_id = target_report
        and damage_report_lines.product_id = line_product;

      select coalesce(sum(stock_reservations.reserved_cases), 0)
      into reserved_qty
      from public.stock_reservations
      where stock_reservations.picking_request_id = picking
        and stock_reservations.product_id = line_product;

      -- Other open transit reports on this dispatch already claim some cases.
      already_qty := case
        when scenario = 'transit' then
          app_private.damage_open_transit_qty(
            source_dispatch, line_product, null, null, target_report
          )
        else 0
      end;

      if already_qty + reported_qty > reserved_qty then
        raise exception '%',
          case
            when scenario = 'transit' then
              'damaged quantity exceeds the remaining cases on this dispatch'
            else 'damaged quantity exceeds the source document'
          end
          using errcode = '23514';
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function app_private.replace_damage_lines(
  uuid, text, uuid, uuid, uuid, uuid, jsonb
) from public, anon, authenticated, service_role;

comment on function app_private.replace_damage_lines(uuid, text, uuid, uuid, uuid, uuid, jsonb) is
  'Replaces damage lines. Transit quantity cannot exceed reserved cases still unclaimed by other open transit reports on the same dispatch.';

create or replace function public.list_damage_report_sources(
  scenario text,
  target_godown uuid,
  search_text text DEFAULT NULL::text,
  page integer DEFAULT 1,
  page_size integer DEFAULT 50,
  catalog_search text DEFAULT NULL::text,
  catalog_page integer DEFAULT 1,
  target_shop uuid DEFAULT NULL::uuid
)
returns jsonb
language plpgsql
security definer
set search_path TO ''
as $function$
declare
  cleaned_scenario text := pg_catalog.lower(pg_catalog.btrim(coalesce(scenario, '')));
  cleaned_search text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(search_text, ''))), '');
  cleaned_catalog text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(catalog_search, ''))), '');
  safe_page integer := greatest(coalesce(page, 1), 1);
  safe_size integer := least(greatest(coalesce(page_size, 50), 1), 50);
  safe_catalog_page integer := greatest(coalesce(catalog_page, 1), 1);
  total_count integer := 0;
  product_total integer := 0;
  items jsonb := '[]'::jsonb;
  catalogs jsonb := '{}'::jsonb;
  salesperson_only boolean;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if target_godown is null then
    raise exception 'godown is required' using errcode = '23514';
  end if;

  if cleaned_scenario not in (
    'refill_supply', 'unloading', 'storage', 'loading', 'transit', 'shop_return'
  ) then
    raise exception 'damage scenario is invalid' using errcode = '23514';
  end if;

  if cleaned_scenario = 'transit' then
    if not (
      app_private.has_permission('damage.record')
      or app_private.has_permission('deliveries.execute')
    ) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    if not app_private.can_complete_consumed_delivery_at_branch(target_godown) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  else
    perform app_private.assert_damage_create_auth(cleaned_scenario, target_godown, null);
  end if;

  if cleaned_search is not null then
    cleaned_search := replace(replace(replace(cleaned_search, '\', '\\'), '%', '\%'), '_', '\_');
  end if;
  if cleaned_catalog is not null then
    cleaned_catalog := replace(replace(replace(cleaned_catalog, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  salesperson_only :=
    cleaned_scenario = 'shop_return'
    and app_private.has_permission('damage.shop_return.record')
    and not app_private.has_permission('damage.verify');

  if cleaned_scenario in ('refill_supply', 'unloading') then
    select count(*) into total_count
    from public.stock_receipts
    where stock_receipts.godown_id = target_godown
      and stock_receipts.status = 'posted'
      and exists (
        select 1 from public.stock_receipt_lines
        where stock_receipt_lines.receipt_id = stock_receipts.id
          and stock_receipt_lines.damaged_cases > 0
      )
      and (
        cleaned_search is null
        or pg_catalog.lower(stock_receipts.receipt_number) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', stock_receipts.id,
        'kind', 'receipt',
        'label', stock_receipts.receipt_number,
        'godown_id', stock_receipts.godown_id,
        'receipt_id', stock_receipts.id,
        'received_date', stock_receipts.received_date,
        'supplier_name', suppliers.name,
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'receipt_line_id', stock_receipt_lines.id,
            'product_id', stock_receipt_lines.product_id,
            'product_sku', products.sku,
            'product_name', products.name,
            'crate_id', stock_receipt_lines.destination_crate_id,
            'crate_code', crates.code,
            'damaged_cases', stock_receipt_lines.damaged_cases,
            'already_reported', app_private.damage_open_receipt_qty(stock_receipt_lines.id, null),
            'remaining_cases', greatest(
              stock_receipt_lines.damaged_cases
              - app_private.damage_open_receipt_qty(stock_receipt_lines.id, null),
              0
            )
          ) order by stock_receipt_lines.id)
          from public.stock_receipt_lines
          join public.products on products.id = stock_receipt_lines.product_id
          left join public.crates on crates.id = stock_receipt_lines.destination_crate_id
          where stock_receipt_lines.receipt_id = stock_receipts.id
            and stock_receipt_lines.damaged_cases > 0
        ), '[]'::jsonb)
      ) as item
      from public.stock_receipts
      join public.suppliers on suppliers.id = stock_receipts.supplier_id
      where stock_receipts.godown_id = target_godown
        and stock_receipts.status = 'posted'
        and exists (
          select 1 from public.stock_receipt_lines
          where stock_receipt_lines.receipt_id = stock_receipts.id
            and stock_receipt_lines.damaged_cases > 0
        )
        and (
          cleaned_search is null
          or pg_catalog.lower(stock_receipts.receipt_number) like '%' || cleaned_search || '%' escape '\'
        )
      order by stock_receipts.received_date desc, stock_receipts.id desc
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;
  elsif cleaned_scenario = 'storage' then
    total_count := 1;
    items := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id', target_godown,
        'kind', 'godown',
        'label', (select branches.name from public.branches where branches.id = target_godown),
        'godown_id', target_godown
      )
    );
    catalogs := app_private.build_damage_storage_catalogs(target_godown);
  elsif cleaned_scenario = 'loading' then
    select count(*) into total_count
    from public.stock_picking_requests
    where stock_picking_requests.branch_id = target_godown
      and stock_picking_requests.status in ('allocated', 'picking', 'picked', 'ready_for_dispatch')
      and (
        cleaned_search is null
        or pg_catalog.lower(stock_picking_requests.request_number) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', stock_picking_requests.id,
        'kind', 'picking',
        'label', stock_picking_requests.request_number,
        'godown_id', stock_picking_requests.branch_id,
        'picking_request_id', stock_picking_requests.id,
        'dispatch_id', preparing.id,
        'order_id', stock_picking_requests.order_id,
        'status', stock_picking_requests.status,
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'product_id', grain.product_id,
            'product_sku', products.sku,
            'product_name', products.name,
            'crate_id', grain.crate_id,
            'crate_code', crates.code,
            'lot_id', grain.lot_id,
            'reserved_cases', grain.reserved_cases
          ) order by products.sku)
          from (
            select
              stock_reservations.product_id,
              stock_reservations.crate_id,
              stock_reservations.lot_id,
              sum(stock_reservations.reserved_cases)::integer as reserved_cases
            from public.stock_reservations
            where stock_reservations.picking_request_id = stock_picking_requests.id
              and stock_reservations.status = 'active'
            group by stock_reservations.product_id, stock_reservations.crate_id, stock_reservations.lot_id
          ) grain
          join public.products on products.id = grain.product_id
          join public.crates on crates.id = grain.crate_id
        ), '[]'::jsonb)
      ) as item
      from public.stock_picking_requests
      left join public.stock_dispatch_requests preparing
        on preparing.picking_request_id = stock_picking_requests.id
        and preparing.status = 'preparing'
        and preparing.stock_consumed = false
      where stock_picking_requests.branch_id = target_godown
        and stock_picking_requests.status in ('allocated', 'picking', 'picked', 'ready_for_dispatch')
        and (
          cleaned_search is null
          or pg_catalog.lower(stock_picking_requests.request_number) like '%' || cleaned_search || '%' escape '\'
        )
      order by stock_picking_requests.created_at desc, stock_picking_requests.id desc
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;
  elsif cleaned_scenario = 'transit' then
    select count(*) into total_count
    from public.stock_dispatch_requests
    where stock_dispatch_requests.branch_id = target_godown
      and stock_dispatch_requests.stock_consumed
      and stock_dispatch_requests.status in ('dispatched', 'in_transit', 'delivered', 'exception')
      and (
        app_private.has_permission('damage.record')
        or app_private.is_active_dispatch_assignee(stock_dispatch_requests)
      )
      and (
        cleaned_search is null
        or pg_catalog.lower(stock_dispatch_requests.request_number) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', stock_dispatch_requests.id,
        'kind', 'dispatch_consumed',
        'label', stock_dispatch_requests.request_number,
        'godown_id', stock_dispatch_requests.branch_id,
        'dispatch_id', stock_dispatch_requests.id,
        'picking_request_id', stock_dispatch_requests.picking_request_id,
        'order_id', stock_dispatch_requests.order_id,
        'status', stock_dispatch_requests.status,
        'assigned_to', stock_dispatch_requests.assigned_to,
        'open_draft_id', (
          select damage_reports.id
          from public.damage_reports
          where damage_reports.dispatch_id = stock_dispatch_requests.id
            and damage_reports.scenario = 'transit'
            and damage_reports.reporter_user_id = auth.uid()
            and damage_reports.status in ('draft', 'returned')
          order by damage_reports.updated_at desc
          limit 1
        ),
        'lines', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'product_id', grain.product_id,
            'product_sku', products.sku,
            'product_name', products.name,
            'crate_id', grain.crate_id,
            'crate_code', crates.code,
            'lot_id', grain.lot_id,
            'reserved_cases', grain.reserved_cases,
            'already_reported', app_private.damage_open_transit_qty(
              stock_dispatch_requests.id,
              grain.product_id,
              grain.crate_id,
              grain.lot_id,
              null
            ),
            'remaining_cases', greatest(
              grain.reserved_cases - app_private.damage_open_transit_qty(
                stock_dispatch_requests.id,
                grain.product_id,
                grain.crate_id,
                grain.lot_id,
                null
              ),
              0
            )
          ) order by products.sku)
          from (
            select
              stock_reservations.product_id,
              stock_reservations.crate_id,
              stock_reservations.lot_id,
              sum(stock_reservations.reserved_cases)::integer as reserved_cases
            from public.stock_reservations
            where stock_reservations.picking_request_id = stock_dispatch_requests.picking_request_id
              and stock_reservations.status in ('active', 'consumed')
            group by stock_reservations.product_id, stock_reservations.crate_id, stock_reservations.lot_id
          ) grain
          join public.products on products.id = grain.product_id
          join public.crates on crates.id = grain.crate_id
        ), '[]'::jsonb)
      ) as item
      from public.stock_dispatch_requests
      where stock_dispatch_requests.branch_id = target_godown
        and stock_dispatch_requests.stock_consumed
        and stock_dispatch_requests.status in ('dispatched', 'in_transit', 'delivered', 'exception')
        and (
          app_private.has_permission('damage.record')
          or app_private.is_active_dispatch_assignee(stock_dispatch_requests)
        )
        and (
          cleaned_search is null
          or pg_catalog.lower(stock_dispatch_requests.request_number) like '%' || cleaned_search || '%' escape '\'
        )
      order by stock_dispatch_requests.created_at desc, stock_dispatch_requests.id desc
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;
  elsif cleaned_scenario = 'shop_return' then
    select count(*) into total_count
    from public.shops
    where shops.is_active
      and (
        not salesperson_only
        or app_private.salesperson_assigned_to_shop(shops.id)
      )
      and (
        cleaned_search is null
        or pg_catalog.lower(shops.name) like '%' || cleaned_search || '%' escape '\'
      );

    select coalesce(pg_catalog.jsonb_agg(item), '[]'::jsonb)
    into items
    from (
      select pg_catalog.jsonb_build_object(
        'id', shops.id,
        'kind', 'shop',
        'label', shops.name,
        'godown_id', target_godown,
        'shop_id', shops.id
      ) as item
      from public.shops
      where shops.is_active
        and (
          not salesperson_only
          or app_private.salesperson_assigned_to_shop(shops.id)
        )
        and (
          cleaned_search is null
          or pg_catalog.lower(shops.name) like '%' || cleaned_search || '%' escape '\'
        )
      order by shops.name, shops.id
      offset (safe_page - 1) * safe_size
      limit safe_size
    ) listed;

    -- Products only after a shop is chosen; whitelist = reviewed invoice lines.
    if target_shop is null
      or (
        salesperson_only
        and not app_private.salesperson_assigned_to_shop(target_shop)
      )
    then
      product_total := 0;
      catalogs := pg_catalog.jsonb_build_object(
        'crates', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', crates.id,
            'code', crates.code,
            'name', crates.name,
            'zone_code', zones.code
          ) order by crates.code)
          from public.crates
          join public.zones on zones.id = crates.zone_id
          where zones.branch_id = target_godown
            and crates.is_active
            and crates.location_role is distinct from 'quarantine'
        ), '[]'::jsonb),
        'products', '[]'::jsonb,
        'products_total', 0,
        'products_page', safe_catalog_page
      );
    else
      select count(*)::integer into product_total
      from (
        select distinct products.id
        from public.invoice_notes
        join public.invoice_note_lines
          on invoice_note_lines.invoice_note_id = invoice_notes.id
        join public.products on products.id = invoice_note_lines.product_id
        where invoice_notes.shop_id = target_shop
          and invoice_notes.status = 'reviewed'
          and products.is_active
          and (
            cleaned_catalog is null
            or pg_catalog.lower(products.sku) like '%' || cleaned_catalog || '%' escape '\'
            or pg_catalog.lower(products.name) like '%' || cleaned_catalog || '%' escape '\'
          )
      ) sold;

      catalogs := pg_catalog.jsonb_build_object(
        'crates', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', crates.id,
            'code', crates.code,
            'name', crates.name,
            'zone_code', zones.code
          ) order by crates.code)
          from public.crates
          join public.zones on zones.id = crates.zone_id
          where zones.branch_id = target_godown
            and crates.is_active
            and crates.location_role is distinct from 'quarantine'
        ), '[]'::jsonb),
        'products', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', listed.id,
            'sku', listed.sku,
            'name', listed.name
          ))
          from (
            select products.id, products.sku, products.name
            from public.invoice_notes
            join public.invoice_note_lines
              on invoice_note_lines.invoice_note_id = invoice_notes.id
            join public.products on products.id = invoice_note_lines.product_id
            where invoice_notes.shop_id = target_shop
              and invoice_notes.status = 'reviewed'
              and products.is_active
              and (
                cleaned_catalog is null
                or pg_catalog.lower(products.sku) like '%' || cleaned_catalog || '%' escape '\'
                or pg_catalog.lower(products.name) like '%' || cleaned_catalog || '%' escape '\'
              )
            group by products.id, products.sku, products.name
            order by products.sku, products.id
            offset (safe_catalog_page - 1) * safe_size
            limit safe_size
          ) listed
        ), '[]'::jsonb),
        'products_total', product_total,
        'products_page', safe_catalog_page
      );
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'total', total_count,
    'page', safe_page,
    'page_size', safe_size,
    'items', coalesce(items, '[]'::jsonb),
    'catalogs', catalogs
  );
end;
$function$;

revoke all on function public.list_damage_report_sources(
  text, uuid, text, integer, integer, text, integer, uuid
) from public, anon, service_role;
grant execute on function public.list_damage_report_sources(
  text, uuid, text, integer, integer, text, integer, uuid
) to authenticated;

comment on function public.list_damage_report_sources(
  text, uuid, text, integer, integer, text, integer, uuid
) is
  'Damage source pickers. Transit lines include remaining cases after other open transit reports on the same dispatch.';

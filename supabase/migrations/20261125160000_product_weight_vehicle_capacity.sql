-- Product piece weight → case weight → order/DN load weight.
-- Vehicles gain capacity_kg so dispatch assignment can match load to capacity.
-- Capacity stays advisory in the UI when missing; when both load and capacity_kg
-- are known, overweight vehicles are marked so assignment can avoid them.

-- ---------------------------------------------------------------------------
-- Product weight
-- ---------------------------------------------------------------------------

alter table public.products
  add column if not exists piece_weight_grams numeric(12, 3);

alter table public.products
  drop constraint if exists products_piece_weight_grams_check;

alter table public.products
  add constraint products_piece_weight_grams_check check (
    piece_weight_grams is null or piece_weight_grams > 0
  );

comment on column public.products.piece_weight_grams is
  'Net weight of one billed piece (e.g. 250 g). Case weight = piece × billed_units_per_case.';

-- ---------------------------------------------------------------------------
-- Vehicle weight capacity
-- ---------------------------------------------------------------------------

alter table public.vehicles
  add column if not exists capacity_kg numeric(12, 3);

alter table public.vehicles
  drop constraint if exists vehicles_capacity_kg_check;

alter table public.vehicles
  add constraint vehicles_capacity_kg_check check (
    capacity_kg is null or capacity_kg > 0
  );

comment on column public.vehicles.capacity_kg is
  'Maximum payload in kilograms. Used with order/DN load weight for vehicle selection.';

-- ---------------------------------------------------------------------------
-- Weight helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.product_case_weight_grams(
  p_piece_weight_grams numeric,
  p_billed_units_per_case numeric
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_piece_weight_grams is null
      or p_billed_units_per_case is null
      or p_piece_weight_grams <= 0
      or p_billed_units_per_case <= 0
      then null
    else round(p_piece_weight_grams * p_billed_units_per_case, 3)
  end;
$$;

revoke all on function app_private.product_case_weight_grams(numeric, numeric)
  from public, anon, authenticated, service_role;

create or replace function app_private.order_load_weight(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  total_grams numeric := 0;
  missing_weight boolean := false;
  line_count integer := 0;
  payload jsonb;
begin
  select
    coalesce(sum(
      case
        when app_private.product_case_weight_grams(
          products.piece_weight_grams,
          products.billed_units_per_case
        ) is null then 0
        else order_lines.requested_cases * app_private.product_case_weight_grams(
          products.piece_weight_grams,
          products.billed_units_per_case
        )
      end
    ), 0),
    bool_or(
      app_private.product_case_weight_grams(
        products.piece_weight_grams,
        products.billed_units_per_case
      ) is null
    ),
    count(*)::integer
  into total_grams, missing_weight, line_count
  from public.order_lines
  join public.products on products.id = order_lines.product_id
  where order_lines.order_id = p_order_id;

  payload := jsonb_build_object(
    'order_id', p_order_id,
    'line_count', line_count,
    'total_weight_grams', round(total_grams, 3),
    'total_weight_kg', round(total_grams / 1000.0, 3),
    'complete', coalesce(not missing_weight and line_count > 0, false),
    'missing_product_weights', coalesce(missing_weight, false)
  );

  return payload;
end;
$$;

revoke all on function app_private.order_load_weight(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.get_order_load_weight(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not app_private.can_view_order(p_order_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return app_private.order_load_weight(p_order_id);
end;
$$;

revoke all on function public.get_order_load_weight(uuid) from public, anon;
grant execute on function public.get_order_load_weight(uuid) to authenticated;

comment on function public.get_order_load_weight(uuid) is
  'Total containment weight for an order from product piece weights × units/case × cases.';

create or replace function public.get_delivery_note_load_weight(p_note_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  note public.delivery_notes;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not app_private.can_view_delivery_note(p_note_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into note from public.delivery_notes where delivery_notes.id = p_note_id;
  if note.id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Prefer live order lines (same containment as the verified order).
  return app_private.order_load_weight(note.order_id);
end;
$$;

revoke all on function public.get_delivery_note_load_weight(uuid) from public, anon;
grant execute on function public.get_delivery_note_load_weight(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Set piece weight (and optionally refresh billing conversion together)
-- ---------------------------------------------------------------------------

create or replace function public.set_product_piece_weight(
  p_product_id uuid,
  p_piece_weight_grams numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_products public.products;
  case_grams numeric;
begin
  perform app_private.assert_permission('products.manage');

  if p_piece_weight_grams is null or p_piece_weight_grams <= 0 then
    raise exception 'piece weight must be greater than zero grams' using errcode = '23514';
  end if;

  update public.products
  set piece_weight_grams = round(p_piece_weight_grams, 3)
  where products.id = p_product_id
  returning * into row_products;

  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  case_grams := app_private.product_case_weight_grams(
    row_products.piece_weight_grams,
    row_products.billed_units_per_case
  );

  perform app_private.write_audit(
    auth.uid(),
    'set_product_piece_weight',
    'products',
    p_product_id,
    jsonb_build_object(
      'piece_weight_grams', row_products.piece_weight_grams,
      'case_weight_grams', case_grams
    )
  );

  return jsonb_build_object(
    'product_id', row_products.id,
    'piece_weight_grams', row_products.piece_weight_grams,
    'billed_units_per_case', row_products.billed_units_per_case,
    'case_weight_grams', case_grams,
    'case_weight_kg', case
      when case_grams is null then null
      else round(case_grams / 1000.0, 3)
    end
  );
end;
$$;

revoke all on function public.set_product_piece_weight(uuid, numeric) from public, anon;
grant execute on function public.set_product_piece_weight(uuid, numeric) to authenticated;

-- Drop the previous 3-arg signature so PostgREST resolves one conversion RPC.
drop function if exists public.set_product_billing_conversion(uuid, text, numeric);

create or replace function public.set_product_billing_conversion(
  p_product_id uuid,
  p_billing_unit text,
  p_billed_units_per_case numeric,
  p_piece_weight_grams numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_unit text;
  row_products public.products;
  case_grams numeric;
begin
  perform app_private.assert_permission('products.manage');
  perform set_config('app.invoice_write', 'on', true);

  cleaned_unit := nullif(btrim(coalesce(p_billing_unit, '')), '');
  if cleaned_unit is null or p_billed_units_per_case is null or p_billed_units_per_case <= 0 then
    raise exception 'billing unit and billed units per case must both be set'
      using errcode = '23514';
  end if;
  if p_piece_weight_grams is not null and p_piece_weight_grams <= 0 then
    raise exception 'piece weight must be greater than zero grams' using errcode = '23514';
  end if;

  update public.products
  set
    billing_unit = cleaned_unit,
    billed_units_per_case = p_billed_units_per_case,
    piece_weight_grams = coalesce(round(p_piece_weight_grams, 3), products.piece_weight_grams)
  where products.id = p_product_id
  returning * into row_products;

  if not found then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  case_grams := app_private.product_case_weight_grams(
    row_products.piece_weight_grams,
    row_products.billed_units_per_case
  );

  perform app_private.write_audit(
    auth.uid(),
    'set_product_billing_conversion',
    'products',
    p_product_id,
    jsonb_build_object(
      'billing_unit', cleaned_unit,
      'billed_units_per_case', p_billed_units_per_case,
      'piece_weight_grams', row_products.piece_weight_grams,
      'case_weight_grams', case_grams
    )
  );

  return jsonb_build_object(
    'product_id', row_products.id,
    'billing_unit', row_products.billing_unit,
    'billed_units_per_case', row_products.billed_units_per_case,
    'piece_weight_grams', row_products.piece_weight_grams,
    'case_weight_grams', case_grams,
    'case_weight_kg', case
      when case_grams is null then null
      else round(case_grams / 1000.0, 3)
    end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Vehicles: create / update / list with capacity_kg
-- ---------------------------------------------------------------------------

drop function if exists public.create_vehicle(uuid, text, text, text, integer, text);

create or replace function public.create_vehicle(
  target_branch uuid,
  registration_number text,
  vehicle_type text,
  display_name text,
  capacity_cases integer,
  operational_notes text,
  capacity_kg numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_id uuid;
  cleaned_registration text := btrim(coalesce(registration_number, ''));
  normalized text;
begin
  perform app_private.assert_vehicle_manager(target_branch);
  if target_branch is not null and not exists (
    select 1 from public.branches
    where branches.id = target_branch and branches.is_active
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if capacity_kg is not null and capacity_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;

  normalized := app_private.normalize_vehicle_registration(cleaned_registration);

  insert into public.vehicles (
    branch_id, registration_number, registration_normalized, vehicle_type,
    display_name, capacity_cases, capacity_kg, notes, created_by, updated_by
  )
  values (
    target_branch,
    cleaned_registration,
    normalized,
    app_private.clean_vehicle_type(vehicle_type),
    app_private.clean_required_name(display_name),
    capacity_cases,
    capacity_kg,
    app_private.clean_optional_text(operational_notes, 500),
    auth.uid(),
    auth.uid()
  )
  returning id into created_id;

  perform app_private.write_audit(
    auth.uid(), 'create_vehicle', 'vehicles', created_id,
    pg_catalog.jsonb_build_object(
      'branch_id', target_branch,
      'registration_normalized', normalized,
      'capacity_kg', capacity_kg
    )
  );

  return created_id;
exception
  when unique_violation then
    raise exception 'an active vehicle with this registration already exists'
      using errcode = '23505';
end;
$$;

drop function if exists public.update_vehicle(uuid, text, text, text, integer, text);

create or replace function public.update_vehicle(
  target_vehicle uuid,
  registration_number text,
  vehicle_type text,
  display_name text,
  capacity_cases integer,
  operational_notes text,
  capacity_kg numeric default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.vehicles%rowtype;
  cleaned_registration text := btrim(coalesce(registration_number, ''));
  normalized text;
begin
  select * into selected from public.vehicles where vehicles.id = target_vehicle;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform app_private.assert_vehicle_manager(selected.branch_id);
  if capacity_kg is not null and capacity_kg <= 0 then
    raise exception 'vehicle capacity kg must be greater than zero' using errcode = '23514';
  end if;
  normalized := app_private.normalize_vehicle_registration(cleaned_registration);

  update public.vehicles
  set
    registration_number = cleaned_registration,
    registration_normalized = normalized,
    vehicle_type = app_private.clean_vehicle_type(vehicle_type),
    display_name = app_private.clean_required_name(display_name),
    capacity_cases = capacity_cases,
    capacity_kg = capacity_kg,
    notes = app_private.clean_optional_text(operational_notes, 500),
    updated_by = auth.uid()
  where vehicles.id = target_vehicle;

  perform app_private.write_audit(
    auth.uid(), 'update_vehicle', 'vehicles', target_vehicle,
    pg_catalog.jsonb_build_object(
      'registration_normalized', normalized,
      'capacity_kg', capacity_kg
    )
  );
exception
  when unique_violation then
    raise exception 'an active vehicle with this registration already exists'
      using errcode = '23505';
end;
$$;

create or replace function public.list_assignable_vehicles(target_branch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.assert_dispatch_assigner(target_branch);

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', vehicles.id,
      'display_name', vehicles.display_name,
      'registration_number', vehicles.registration_number,
      'vehicle_type', vehicles.vehicle_type,
      'capacity_cases', vehicles.capacity_cases,
      'capacity_kg', vehicles.capacity_kg,
      'in_use', exists (
        select 1
        from public.stock_dispatch_requests
        where stock_dispatch_requests.vehicle_id = vehicles.id
          and stock_dispatch_requests.status in ('dispatched', 'in_transit')
      )
    ) order by vehicles.display_name, vehicles.registration_number, vehicles.id)
    from public.vehicles
    where vehicles.is_active
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.set_product_billing_conversion(uuid, text, numeric, numeric)
  from public, anon;
grant execute on function public.set_product_billing_conversion(uuid, text, numeric, numeric)
  to authenticated;

revoke all on function public.create_vehicle(uuid, text, text, text, integer, text, numeric)
  from public, anon;
revoke all on function public.update_vehicle(uuid, text, text, text, integer, text, numeric)
  from public, anon;
grant execute on function public.create_vehicle(uuid, text, text, text, integer, text, numeric)
  to authenticated;
grant execute on function public.update_vehicle(uuid, text, text, text, integer, text, numeric)
  to authenticated;

-- Include pack + piece weight on catalog search rows used by Products UI.
drop function if exists public.search_products(text, integer, integer, boolean, uuid);

create or replace function public.search_products(
  product_query text default null,
  result_limit integer default 50,
  result_offset integer default 0,
  active_only boolean default true,
  filter_supplier uuid default null
)
returns table (
  id uuid,
  sku text,
  name text,
  is_active boolean,
  expiry_policy text,
  category_id uuid,
  supplier_id uuid,
  billing_unit text,
  billed_units_per_case numeric,
  piece_weight_grams numeric,
  image_url text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(product_query, ''))), '');
  escaped text;
  capped_limit integer := coalesce(result_limit, 50);
  capped_offset integer := coalesce(result_offset, 0);
  can_manage boolean := app_private.has_permission('products.manage');
  restrict_active boolean;
begin
  if not (
    can_manage
    or app_private.has_permission('products.read')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if capped_limit < 1 then
    capped_limit := 1;
  elsif capped_limit > 200 then
    capped_limit := 200;
  end if;
  if capped_offset < 0 then
    capped_offset := 0;
  end if;

  restrict_active := active_only or not can_manage;
  escaped := replace(replace(replace(coalesce(cleaned, ''), '\', '\\'), '%', '\%'), '_', '\_');

  return query
  select
    products.id,
    products.sku,
    products.name,
    products.is_active,
    products.expiry_policy,
    products.category_id,
    products.supplier_id,
    products.billing_unit,
    products.billed_units_per_case,
    products.piece_weight_grams,
    products.image_url
  from public.products
  where (not restrict_active or products.is_active)
    and (filter_supplier is null or products.supplier_id = filter_supplier)
    and (
      cleaned is null
      or pg_catalog.lower(products.sku) like '%' || escaped || '%' escape '\'
      or pg_catalog.lower(products.name) like '%' || escaped || '%' escape '\'
    )
  order by products.name, products.sku, products.id
  offset capped_offset
  limit capped_limit;
end;
$$;

revoke all on function public.search_products(text, integer, integer, boolean, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.search_products(text, integer, integer, boolean, uuid)
  to authenticated;

notify pgrst, 'reload schema';

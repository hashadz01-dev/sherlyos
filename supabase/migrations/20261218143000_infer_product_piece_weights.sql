-- Infer piece_weight_grams from SKU/name pack size (100G, 1KG, 200ML, 1L)
-- so order containment weight can calculate without hand-entering every SKU.
-- ml/L use ~1 g/ml for planning; bag counts without a mass unit stay null.

create or replace function app_private.infer_piece_weight_grams(
  p_sku text,
  p_name text
)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  source text;
  match text[];
begin
  -- Prefer SKU suffixes (AVT-COFFEE-100G) then the product name.
  -- Use KG/G/ML/L tokens (not \b — Postgres ARE treats \b as backspace).
  foreach source in array array[
    pg_catalog.upper(coalesce(p_sku, '')),
    pg_catalog.upper(coalesce(p_name, ''))
  ]
  loop
    if source = '' then
      continue;
    end if;

    match := pg_catalog.regexp_match(source, '([0-9]+(?:\.[0-9]+)?)[[:space:]]*KG');
    if match is not null then
      return round((match[1]::numeric) * 1000, 3);
    end if;

    match := pg_catalog.regexp_match(source, '([0-9]+(?:\.[0-9]+)?)[[:space:]]*G');
    if match is not null then
      return round(match[1]::numeric, 3);
    end if;

    match := pg_catalog.regexp_match(source, '([0-9]+(?:\.[0-9]+)?)[[:space:]]*ML');
    if match is not null then
      -- Planning density ≈ water; Operators can override piece_weight_grams later.
      return round(match[1]::numeric, 3);
    end if;

    match := pg_catalog.regexp_match(source, '([0-9]+(?:\.[0-9]+)?)[[:space:]]*L');
    if match is not null then
      return round((match[1]::numeric) * 1000, 3);
    end if;
  end loop;

  return null;
end;
$$;

revoke all on function app_private.infer_piece_weight_grams(text, text)
  from public, anon, authenticated, service_role;

comment on function app_private.infer_piece_weight_grams(text, text) is
  'Best-effort piece net grams from SKU/name pack size. kg/g exact; ml/L ≈ 1 g/ml for load planning.';

-- Persist inferred weights where the column is still empty.
update public.products
set piece_weight_grams = app_private.infer_piece_weight_grams(sku, name)
where piece_weight_grams is null
  and app_private.infer_piece_weight_grams(sku, name) is not null;

-- Order load weight: use stored weight, else infer from SKU/name at read time.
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
          coalesce(
            products.piece_weight_grams,
            app_private.infer_piece_weight_grams(products.sku, products.name)
          ),
          products.billed_units_per_case
        ) is null then 0
        else order_lines.requested_cases * app_private.product_case_weight_grams(
          coalesce(
            products.piece_weight_grams,
            app_private.infer_piece_weight_grams(products.sku, products.name)
          ),
          products.billed_units_per_case
        )
      end
    ), 0),
    bool_or(
      app_private.product_case_weight_grams(
        coalesce(
          products.piece_weight_grams,
          app_private.infer_piece_weight_grams(products.sku, products.name)
        ),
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

comment on function app_private.order_load_weight(uuid) is
  'Total containment grams: requested_cases × piece grams × units/case. Piece grams from column or SKU/name inference.';

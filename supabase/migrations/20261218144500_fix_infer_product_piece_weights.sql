-- Postgres ARE treats \b as backspace, not a word boundary — rewrite inference
-- with plain pack-size suffixes (KG/G/ML/L) so backfill and load weight work.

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
  foreach source in array array[
    pg_catalog.upper(coalesce(p_sku, '')),
    pg_catalog.upper(coalesce(p_name, ''))
  ]
  loop
    if source = '' then
      continue;
    end if;

    -- Order matters: KG before G, ML before L.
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

comment on function app_private.infer_piece_weight_grams(text, text) is
  'Best-effort piece net grams from SKU/name pack size. kg/g exact; ml/L ≈ 1 g/ml for load planning.';

-- Persist inferred weights where the column is still empty.
update public.products
set piece_weight_grams = app_private.infer_piece_weight_grams(sku, name)
where piece_weight_grams is null
  and app_private.infer_piece_weight_grams(sku, name) is not null;

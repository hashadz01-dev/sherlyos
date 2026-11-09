-- Seed Sherlys company print identity so delivery-note printing is not blocked.
-- Values match the operating Sales tax-invoice stationery (legal name / address / GSTIN).
-- Also prefer a verified statutory seller row when app_configuration is still empty.

insert into public.app_configuration (key, value, description)
values
  (
    'company.legal_name',
    to_jsonb('Sherly''s Distributors & Agents'::text),
    'Legal seller name shown on delivery-note and other official print stationery.'
  ),
  (
    'company.registered_address',
    to_jsonb(
      E'20/191, Kochupally Road, Thoppumpady\nKochi 682 005'::text
    ),
    'Registered address shown on delivery-note and other official print stationery.'
  ),
  (
    'company.tax_id',
    to_jsonb('32ADUPT5554F1Z4'::text),
    'GSTIN / tax id shown on delivery-note and other official print stationery.'
  )
on conflict (key) do update
set
  value = excluded.value,
  description = excluded.description
where
  nullif(btrim(coalesce(public.app_configuration.value #>> '{}', '')), '') is null;

create or replace function app_private.read_company_print_identity()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  legal_name text;
  registered_address text;
  tax_id text;
  seller record;
begin
  select nullif(pg_catalog.btrim(coalesce(app_configuration.value #>> '{}', '')), '')
  into legal_name
  from public.app_configuration
  where app_configuration.key = 'company.legal_name';

  select nullif(pg_catalog.btrim(coalesce(app_configuration.value #>> '{}', '')), '')
  into registered_address
  from public.app_configuration
  where app_configuration.key = 'company.registered_address';

  select nullif(pg_catalog.btrim(coalesce(app_configuration.value #>> '{}', '')), '')
  into tax_id
  from public.app_configuration
  where app_configuration.key = 'company.tax_id';

  -- Prefer accountant-verified seller stationery when config keys are incomplete.
  if legal_name is null or registered_address is null then
    select
      statutory_seller_identities.legal_name,
      statutory_seller_identities.registered_address,
      statutory_seller_identities.gstin
    into seller
    from public.statutory_seller_identities
    where statutory_seller_identities.status = 'verified'
      and (
        statutory_seller_identities.effective_to is null
        or statutory_seller_identities.effective_to >= (select current_date)
      )
    order by statutory_seller_identities.version desc
    limit 1;

    if found then
      legal_name := coalesce(legal_name, nullif(pg_catalog.btrim(seller.legal_name), ''));
      registered_address := coalesce(
        registered_address,
        nullif(pg_catalog.btrim(seller.registered_address), '')
      );
      tax_id := coalesce(tax_id, nullif(pg_catalog.btrim(seller.gstin), ''));
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'ready',
    legal_name is not null and registered_address is not null,
    'legal_name',
    legal_name,
    'registered_address',
    registered_address,
    'tax_id',
    tax_id
  );
end;
$$;

revoke all on function app_private.read_company_print_identity()
  from public, anon, authenticated, service_role;

comment on function app_private.read_company_print_identity() is
  'Company print identity from app_configuration, with verified statutory seller fallback. No fictional brand inventing beyond configured/verified rows.';

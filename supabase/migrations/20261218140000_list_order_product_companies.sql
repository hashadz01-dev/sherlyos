-- Order capture: list product companies (suppliers with active SKUs) for users
-- who can read products. Avoids granting suppliers.read to salesperson (which
-- would also expose Master Data → Suppliers).

create or replace function public.list_order_product_companies()
returns table (
  id uuid,
  name text,
  product_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (
    app_private.has_permission('products.read')
    or app_private.has_permission('products.manage')
    or app_private.has_permission('orders.capture')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    suppliers.id,
    suppliers.name,
    count(products.id)::bigint as product_count
  from public.suppliers
  join public.products
    on products.supplier_id = suppliers.id
   and products.is_active
  where suppliers.is_active
  group by suppliers.id, suppliers.name
  order by suppliers.name, suppliers.id;
end;
$$;

revoke all on function public.list_order_product_companies()
  from public, anon, authenticated, service_role;
grant execute on function public.list_order_product_companies()
  to authenticated;

comment on function public.list_order_product_companies() is
  'Active suppliers that have at least one active product. For order company → product pickers. Gated by products.read, products.manage, or orders.capture.';

notify pgrst, 'reload schema';

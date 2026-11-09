-- Hard-delete shops that have no operational history.
-- Assignments and route memberships are cleared first. History-bound shops stay and must be deactivated.

create or replace function public.delete_shop(target_shop uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  shop_name text;
  blocker text;
begin
  -- Creating and permanently removing shops stay with administrators.
  perform app_private.assert_permission('shops.assign');

  select shops.name into shop_name
  from public.shops
  where shops.id = target_shop;

  if shop_name is null then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;

  -- Keep ledger-linked shops; soft deactivate is the recovery path for those.
  select case
    when exists (select 1 from public.orders where orders.shop_id = target_shop)
      then 'orders'
    when exists (select 1 from public.delivery_notes where delivery_notes.shop_id = target_shop)
      then 'delivery notes'
    when exists (select 1 from public.invoice_notes where invoice_notes.shop_id = target_shop)
      then 'invoice notes'
    when exists (
      select 1
      from public.invoice_credit_adjustments
      where invoice_credit_adjustments.shop_id = target_shop
    ) then 'credit adjustments'
    when exists (select 1 from public.damage_reports where damage_reports.shop_id = target_shop)
      then 'damage reports'
    when exists (select 1 from public.order_shipments where order_shipments.shop_id = target_shop)
      then 'shipments'
    when exists (
      select 1 from public.shop_tax_identities where shop_tax_identities.shop_id = target_shop
    ) then 'tax identities'
    when exists (
      select 1 from public.product_selling_prices where product_selling_prices.shop_id = target_shop
    ) then 'selling prices'
    else null
  end into blocker;

  if blocker is not null then
    raise exception
      'shop cannot be deleted because it has %; deactivate it instead',
      blocker
      using errcode = '23514';
  end if;

  delete from public.shop_salesperson_assignments
  where shop_salesperson_assignments.shop_id = target_shop;

  delete from public.shop_sales_route_memberships
  where shop_sales_route_memberships.shop_id = target_shop;

  delete from public.shops
  where shops.id = target_shop;

  if not found then
    raise exception 'shop not found' using errcode = 'P0002';
  end if;

  perform app_private.write_audit(
    auth.uid(),
    'delete_shop',
    'shops',
    target_shop,
    pg_catalog.jsonb_build_object('name', shop_name)
  );
end;
$$;

revoke all on function public.delete_shop(uuid) from public, anon;
grant execute on function public.delete_shop(uuid) to authenticated;

comment on function public.delete_shop(uuid) is
  'Requires shops.assign. Deletes a shop with no operational history after clearing assignments and route memberships. History-bound shops must be deactivated.';

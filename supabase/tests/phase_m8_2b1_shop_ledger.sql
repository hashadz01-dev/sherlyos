-- Shop ledger foundation grants and read contract. Rolls back.
-- Does not issue tax invoices or write stock.

begin;

do $$
declare
  admin_stmt boolean;
  accounts_stmt boolean;
  admin_pay boolean;
  accounts_pay boolean;
  salesperson_pay boolean;
  has_events boolean;
  has_receipts boolean;
  fn_src text;
begin
  select exists (
    select 1
    from public.role_permissions
    join public.roles on roles.id = role_permissions.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'admin'
      and permissions.code = 'shops.statement.read'
  ) into admin_stmt;

  select exists (
    select 1
    from public.role_permissions
    join public.roles on roles.id = role_permissions.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'accounts'
      and permissions.code = 'shops.statement.read'
  ) into accounts_stmt;

  select exists (
    select 1
    from public.role_permissions
    join public.roles on roles.id = role_permissions.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'admin'
      and permissions.code = 'shops.payments.post'
  ) into admin_pay;

  select exists (
    select 1
    from public.role_permissions
    join public.roles on roles.id = role_permissions.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'accounts'
      and permissions.code = 'shops.payments.post'
  ) into accounts_pay;

  select exists (
    select 1
    from public.role_permissions
    join public.roles on roles.id = role_permissions.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'salesperson'
      and permissions.code = 'shops.payments.post'
  ) into salesperson_pay;

  if not admin_stmt or not accounts_stmt then
    raise exception 'shops.statement.read must remain on admin and accounts';
  end if;

  if not admin_pay or not accounts_pay then
    raise exception 'shops.payments.post must be granted to admin and accounts';
  end if;

  if salesperson_pay then
    raise exception 'shops.payments.post must not be granted to salesperson';
  end if;

  select to_regclass('public.shop_financial_events') is not null into has_events;
  select to_regclass('public.shop_payment_receipts') is not null into has_receipts;
  if not has_events or not has_receipts then
    raise exception 'shop ledger tables missing';
  end if;

  select pg_get_functiondef(p.oid)
  into fn_src
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'get_shop_sales_statement';

  if fn_src is null or position('shop_financial_events' in fn_src) = 0 then
    raise exception 'get_shop_sales_statement must read shop_financial_events';
  end if;

  if position('NOT A TAX LEDGER' in fn_src) = 0 then
    raise exception 'statement watermark must remain not a tax ledger';
  end if;
end;
$$;

rollback;

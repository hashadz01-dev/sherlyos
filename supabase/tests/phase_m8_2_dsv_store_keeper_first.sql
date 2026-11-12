-- Local disposable checks for M8.2 Store Keeper–first daily verification helpers.
-- Does not post stock. Roll back at end.
-- Run only against a local disposable database after applying
-- 20261112140000_dsv_store_keeper_first_workflow.sql

begin;

do $$
begin
  if to_regprocedure('public.return_stock_verification(uuid,text,uuid[])') is null then
    raise exception 'return_stock_verification missing';
  end if;
  if to_regprocedure('public.set_verification_variance_reason(uuid,text,text)') is null then
    raise exception 'set_verification_variance_reason missing';
  end if;
  if to_regprocedure('public.list_daily_stock_verification_summary(date)') is null then
    raise exception 'list_daily_stock_verification_summary missing';
  end if;
  if not exists (select 1 from public.permissions where code = 'stock.count.start') then
    raise exception 'stock.count.start missing';
  end if;
  if not exists (select 1 from public.permissions where code = 'stock.count.submit') then
    raise exception 'stock.count.submit missing';
  end if;
  if not exists (
    select 1
    from public.role_permissions
    join public.roles on roles.id = role_permissions.role_id
    join public.permissions on permissions.id = role_permissions.permission_id
    where roles.code = 'store_keeper'
      and permissions.code = 'stock.count.start'
  ) then
    raise exception 'store_keeper missing stock.count.start';
  end if;
end;
$$;

select app_private.normalize_variance_reason_code('counting_error');

do $$
begin
  begin
    perform app_private.normalize_variance_reason_code('not-a-reason');
    raise exception 'invalid reason was accepted';
  exception
    when others then
      if sqlerrm <> 'variance reason is invalid' then
        raise;
      end if;
  end;
end;
$$;

rollback;

-- Delivery plan and the sidebar pool count are visible to Office Manager,
-- Dispatch, and operations monitors. The queue RPC still required
-- delivery_notes.issue, so Admin (operations.monitor) hit 403 on every page.
-- Reading the queue stays separate from issuing a note.

create or replace function public.list_verified_orders_without_dn()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Weekday name for tomorrow in IST (delivery day the prior-day plan targets).
  tomorrow_weekday text;
begin
  if (select auth.uid()) is null
    or not (
      (select app_private.has_permission('delivery_notes.issue'))
      or (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('delivery_runs.manage'))
      or (select app_private.has_permission('operations.monitor'))
    )
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- btrim: FMDay can still leave padding depending on locale.
  tomorrow_weekday := pg_catalog.lower(
    pg_catalog.btrim(
      pg_catalog.to_char(
        (select app_private.india_today()) + 1,
        'FMDay'
      )
    )
  );

  return coalesce(
    (
      select pg_catalog.jsonb_agg(row_payload order by row_payload ->> 'verified_at' desc nulls last)
      from (
        select pg_catalog.jsonb_build_object(
          'id', orders.id,
          'order_number', orders.order_number,
          'shop_id', orders.shop_id,
          'shop_name', shops.name,
          'branch_id', orders.branch_id,
          'status', orders.status,
          'verified_at', orders.verified_at,
          'created_at', orders.created_at,
          'created_by', orders.created_by,
          -- Salesperson for the order: who captured it (same as order Source label).
          'salesperson_id', orders.created_by,
          'salesperson_name', (
            select nullif(pg_catalog.btrim(profiles.full_name), '')
            from public.profiles
            where profiles.id = orders.created_by
          ),
          'route_id', route_pick.route_id,
          'route_name', route_pick.route_name,
          'route_weekday', route_pick.route_weekday,
          -- True when this shop's route runs on tomorrow's weekday.
          'due_tomorrow', coalesce(route_pick.route_weekday = tomorrow_weekday, false)
        ) as row_payload
        from public.orders
        join public.shops on shops.id = orders.shop_id
        left join lateral (
          -- Prefer a membership whose weekday is tomorrow; else first visit order.
          select
            sales_routes.id as route_id,
            sales_routes.name as route_name,
            sales_routes.weekday as route_weekday
          from public.shop_sales_route_memberships
          join public.sales_routes
            on sales_routes.id = shop_sales_route_memberships.route_id
           and sales_routes.is_active
          where shop_sales_route_memberships.shop_id = orders.shop_id
          order by
            case
              when sales_routes.weekday is not distinct from tomorrow_weekday then 0
              else 1
            end,
            shop_sales_route_memberships.visit_sequence,
            sales_routes.sort_order,
            sales_routes.name
          limit 1
        ) route_pick on true
        where orders.status = 'verified'
          and not exists (
            select 1
            from public.delivery_notes
            where delivery_notes.order_id = orders.id
              and delivery_notes.status <> 'voided'
          )
          and (
            -- Fulfilment godown may be null until DN create resolves stock.
            (
              orders.branch_id is null
              and (
                (select app_private.has_permission('office_manager.godowns.all'))
                or (select app_private.has_permission('accounts.godowns.all'))
                or (select app_private.has_permission('branches.access_all'))
              )
            )
            or (select app_private.can_work_at_branch(orders.branch_id))
          )
      ) queued
    ),
    '[]'::jsonb
  );
end;
$$;

comment on function public.list_verified_orders_without_dn() is
  'Verified orders with no active delivery note. Readable by note issuers, schedulers, dispatch managers, and operations monitors. Issuing a note still requires delivery_notes.issue.';

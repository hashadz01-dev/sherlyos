-- Delivery person is chosen on the route day from who is available.
-- Route lists no longer carry a permanent driver, so send no longer auto-assigns one.

create or replace function app_private.auto_bucket_delivery_note(target_note uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
begin
  select * into selected from public.delivery_notes where delivery_notes.id = target_note for update;
  if not found then
    return false;
  end if;

  -- Already scheduled: keep the note on its draft run sheet.
  if selected.delivery_date is not null then
    perform app_private.ensure_note_on_draft_run(selected.id);
    return true;
  end if;

  -- The Office Manager assigns the driver on the delivery plan before the Store Keeper send.
  return false;
end;
$$;

revoke all on function app_private.auto_bucket_delivery_note(uuid) from public, anon;
grant execute on function app_private.auto_bucket_delivery_note(uuid) to authenticated;

create or replace function public.get_delivery_schedule_suggestion(target_note uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected public.delivery_notes%rowtype;
  earliest date := app_private.india_today() + 1;
  route_rows jsonb;
  best jsonb;
begin
  if (select auth.uid()) is null
    or target_note is null
    or not (
      (select app_private.has_permission('delivery_notes.schedule'))
      or (select app_private.has_permission('operations.monitor'))
    )
    or not (select app_private.can_view_delivery_note(target_note))
  then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into selected from public.delivery_notes where delivery_notes.id = target_note;
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'route_id', found_routes.route_id,
        'route_name', found_routes.route_name,
        'route_list', found_routes.route_list,
        'weekday', found_routes.weekday,
        'next_date', found_routes.next_date,
        'delivery_person_id', null,
        'delivery_person_name', null
      )
      order by found_routes.next_date nulls last, found_routes.sort_order
    ),
    '[]'::jsonb
  )
  into route_rows
  from (
    select
      sales_routes.id as route_id,
      sales_routes.name as route_name,
      sales_routes.route_list,
      sales_routes.weekday,
      sales_routes.sort_order,
      app_private.next_weekday_on_or_after(sales_routes.weekday, earliest) as next_date
    from public.shop_sales_route_memberships
    join public.sales_routes
      on sales_routes.id = shop_sales_route_memberships.route_id and sales_routes.is_active
    where shop_sales_route_memberships.shop_id = selected.shop_id
  ) as found_routes;

  -- The array is already ordered by next date, so the first routed entry is the suggestion.
  if pg_catalog.jsonb_array_length(route_rows) > 0
    and (route_rows -> 0 ->> 'next_date') is not null
  then
    best := route_rows -> 0;
  end if;

  return pg_catalog.jsonb_build_object(
    'earliest_date', earliest,
    'routes', route_rows,
    'suggested', best,
    'reason', case
      when pg_catalog.jsonb_array_length(route_rows) = 0 then 'This shop is not on any route. Choose a date.'
      when best is null then 'The shop''s route has no delivery weekday. Choose a date.'
      else null
    end
  );
end;
$$;

revoke all on function public.get_delivery_schedule_suggestion(uuid) from public, anon;
grant execute on function public.get_delivery_schedule_suggestion(uuid) to authenticated;

-- Old route-list drivers must not keep filling in after the screen is removed.
delete from public.route_list_delivery_persons;

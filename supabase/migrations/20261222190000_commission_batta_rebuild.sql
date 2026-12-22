-- Batta rebuild replaces the month's batta lines so a second sync does not double them.

create or replace function app_private.commission_batta_sync_batta(p_year_month text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.commission_batta_settings;
  month_start date;
  month_end date;
  dispatch_row public.stock_dispatch_requests;
  target_shop uuid;
  shop_rule_row public.commission_shop_rules;
  shop_name text;
  crew uuid[];
  profile_id uuid;
  emp public.employees;
  role_code text;
  batta_amount numeric(14, 2);
  paid_share numeric(14, 2);
begin
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  month_start := (p_year_month || '-01')::date;
  month_end := (month_start + interval '1 month - 1 day')::date;
  select * into settings from public.commission_batta_settings where id;

  -- Commission rebuild already cleared the month. A direct batta rebuild still replaces its own lines.
  delete from public.commission_batta_entries
  where year_month = p_year_month
    and entry_type = 'batta';

  -- Route batta is paid once per delivered dispatch for each driver and helper.
  for dispatch_row in
    select * from public.stock_dispatch_requests
    where status = 'delivered'
      and (delivered_at at time zone 'Asia/Kolkata')::date between month_start and month_end
  loop
    target_shop := null;
    select invoice_notes.shop_id
      into target_shop
    from public.invoice_notes
    where invoice_notes.dispatch_id = dispatch_row.id
      and invoice_notes.status = 'reviewed'
    order by invoice_notes.reviewed_at desc nulls last
    limit 1;

    if target_shop is null then
      select orders.shop_id into target_shop from public.orders where orders.id = dispatch_row.order_id;
    end if;

    select shops.name into shop_name from public.shops where shops.id = target_shop;
    select * into shop_rule_row
    from public.commission_shop_rules rules
    where rules.shop_id = target_shop;
    crew := app_private.commission_dispatch_crew(dispatch_row.id);
    if coalesce(array_length(crew, 1), 0) = 0 then
      continue;
    end if;

    foreach profile_id in array crew
    loop
      select * into emp from public.employees where auth_user_id = profile_id limit 1;
      role_code := app_private.commission_role(emp.designation);
      if role_code is null then
        continue;
      end if;

      if coalesce(shop_rule_row.route_band, 'short') = 'long' then
        batta_amount := case
          when role_code = 'driver' then settings.batta_long_driver
          else settings.batta_long_helper
        end;
      else
        batta_amount := case
          when role_code = 'driver' then settings.batta_short_driver
          else settings.batta_short_helper
        end;
      end if;

      -- Immigrant crew keep the batta line, and the payable amount stays zero.
      paid_share := case when coalesce(emp.is_immigrant_worker, false) then 0 else batta_amount end;
      insert into public.commission_batta_entries (
        year_month, employee_id, profile_id, employee_name, entry_type,
        amount, payable_amount, source_kind, source_id, detail,
        occurred_on, party_name, source_amount
      ) values (
        p_year_month, emp.id, profile_id,
        coalesce(emp.full_name, (select full_name from public.profiles where id = profile_id), 'Crew'),
        'batta', batta_amount, paid_share, 'dispatch_batta',
        dispatch_row.id::text || ':' || profile_id::text,
        format('%s route %s batta', coalesce(shop_rule_row.route_band, 'short'), role_code),
        (dispatch_row.delivered_at at time zone 'Asia/Kolkata')::date,
        coalesce(shop_name, 'Shop'),
        batta_amount
      );
    end loop;
  end loop;
end;
$$;

revoke all on function app_private.commission_batta_sync_batta(text)
  from public, anon, authenticated, service_role;

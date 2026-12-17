-- Commission detail rows keep the operational link, and overtime keeps the punch-out time.
-- The month screen opens those rows from the head totals.

alter table public.commission_batta_entries
  add column if not exists link_path text,
  add column if not exists occurred_at text;

comment on column public.commission_batta_entries.link_path is
  'In-app path for the order, delivery, shop collection or return behind this commission line.';
comment on column public.commission_batta_entries.occurred_at is
  'Punch-out time for overtime, shown as HH24:MI in Asia/Kolkata.';

create or replace function app_private.commission_batta_enrich_month(p_year_month text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Sales lines open the order that was delivered and invoiced.
  update public.commission_batta_entries entries
  set link_path = case
    when ledger.order_id is not null then '/orders/' || ledger.order_id::text
    when ledger.dispatch_id is not null then '/dispatch/' || ledger.dispatch_id::text
    when ledger.invoice_note_id is not null then '/invoices/' || ledger.invoice_note_id::text
    else null
  end
  from public.sales_commission_ledger ledger
  where entries.year_month = p_year_month
    and entries.source_kind = 'sales_ledger'
    and entries.source_id = ledger.id::text;

  -- Collection lines open the shop ledger that received the payment.
  update public.commission_batta_entries entries
  set link_path = '/masters/shops/' || receipt.shop_id::text
  from public.shop_payment_receipts receipt
  where entries.year_month = p_year_month
    and entries.source_kind = 'shop_receipt'
    and split_part(entries.source_id, ':', 1) = receipt.id::text;

  -- Delivery lines open the delivered dispatch already shown in operations.
  update public.commission_batta_entries entries
  set link_path = '/dispatch/' || split_part(entries.source_id, ':', 1)
  where entries.year_month = p_year_month
    and entries.source_kind = 'dispatch';

  -- Returned or cancelled sales open the order when the return is tied to one.
  update public.commission_batta_entries entries
  set link_path = case
    when damage.order_id is not null then '/orders/' || damage.order_id::text
    when damage.dispatch_id is not null then '/dispatch/' || damage.dispatch_id::text
    else '/damage/' || damage.id::text
  end
  from public.sales_commission_clawbacks claw
  join public.damage_reports damage on damage.id = claw.damage_report_id
  where entries.year_month = p_year_month
    and entries.source_kind = 'sales_clawback'
    and entries.source_id = claw.id::text;

  -- A clearing opens the later sale that reduced the cancelled commission.
  update public.commission_batta_entries entries
  set link_path = case
    when ledger.order_id is not null then '/orders/' || ledger.order_id::text
    when ledger.dispatch_id is not null then '/dispatch/' || ledger.dispatch_id::text
    else null
  end
  from public.sales_commission_clearings clearing
  join public.sales_commission_ledger ledger on ledger.id = clearing.credit_ledger_id
  where entries.year_month = p_year_month
    and entries.source_kind = 'sales_clearing'
    and entries.source_id = clearing.id::text;

  -- Overtime has a punch-out time. Shop does not belong on this head.
  update public.commission_batta_entries entries
  set occurred_at = to_char(summary.last_punch_at at time zone 'Asia/Kolkata', 'HH24:MI'),
      party_name = null,
      link_path = null
  from public.attendance_daily_summary summary
  where entries.year_month = p_year_month
    and entries.source_kind = 'punch_day'
    and entries.source_id = summary.employee_id::text || ':' || summary.work_date::text;
end;
$$;

revoke all on function app_private.commission_batta_enrich_month(text)
  from public, anon, authenticated, service_role;

create or replace function public.commission_batta_month(p_year_month text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  month_end date;
begin
  perform app_private.commission_batta_require(false);
  if p_year_month is null or p_year_month !~ '^\d{4}-\d{2}$' then
    raise exception 'Choose a month as YYYY-MM.' using errcode = '22023';
  end if;

  perform app_private.commission_batta_sync_month(p_year_month);
  perform app_private.commission_batta_enrich_month(p_year_month);
  month_end := ((p_year_month || '-01')::date + interval '1 month - 1 day')::date;

  return jsonb_build_object(
    'year_month', p_year_month,
    'can_manage', app_private.has_permission('commission_batta.manage'),
    'totals', jsonb_build_object(
      'sales', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'sales'), 0),
      'collection', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'collection'), 0),
      'delivery', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'delivery'), 0),
      'overtime', coalesce((select sum(payable_amount) from public.commission_batta_entries where year_month = p_year_month and entry_type = 'overtime'), 0),
      'batta', 0,
      'negative_sales', coalesce((
        select -sum(greatest(claw_sum - clear_sum, 0))
        from (
          select
            plans.id,
            coalesce((
              select sum(claw.clawback_amount)
              from public.sales_commission_clawbacks claw
              where claw.plan_id = plans.id
                and (claw.created_at at time zone 'Asia/Kolkata')::date <= month_end
            ), 0) as claw_sum,
            coalesce((
              select sum(clearing.amount)
              from public.sales_commission_clearings clearing
              where clearing.plan_id = plans.id
                and (clearing.created_at at time zone 'Asia/Kolkata')::date <= month_end
            ), 0) as clear_sum
          from public.sales_commission_plans plans
        ) outstanding
      ), 0)
    ),
    'employees', coalesce((
      select jsonb_agg(row_json order by row_json ->> 'employee_name')
      from (
        select jsonb_build_object(
          'employee_id', grouped.employee_id,
          'employee_name', grouped.employee_name,
          'sales', grouped.sales,
          'collection', grouped.collection,
          'delivery', grouped.delivery,
          'overtime', grouped.overtime,
          'batta', 0,
          'negative', coalesce((
            select -greatest(
              coalesce((
                select sum(claw.clawback_amount)
                from public.sales_commission_clawbacks claw
                join public.sales_commission_plans plans on plans.id = claw.plan_id
                where plans.salesperson_id = employees.auth_user_id
                  and (claw.created_at at time zone 'Asia/Kolkata')::date <= month_end
              ), 0)
              - coalesce((
                select sum(clearing.amount)
                from public.sales_commission_clearings clearing
                join public.sales_commission_plans plans on plans.id = clearing.plan_id
                where plans.salesperson_id = employees.auth_user_id
                  and (clearing.created_at at time zone 'Asia/Kolkata')::date <= month_end
              ), 0),
              0
            )
            from public.employees
            where employees.id = grouped.employee_id
          ), 0),
          'payable', grouped.payable
        ) as row_json
        from (
          select
            employee_id,
            employee_name,
            coalesce(sum(payable_amount) filter (where entry_type = 'sales'), 0) as sales,
            coalesce(sum(payable_amount) filter (where entry_type = 'collection'), 0) as collection,
            coalesce(sum(payable_amount) filter (where entry_type = 'delivery'), 0) as delivery,
            coalesce(sum(payable_amount) filter (where entry_type = 'overtime'), 0) as overtime,
            coalesce(sum(payable_amount) filter (where entry_type in ('sales', 'collection', 'delivery', 'overtime')), 0) as payable
          from public.commission_batta_entries
          where year_month = p_year_month
            and entry_type <> 'batta'
          group by employee_id, employee_name
        ) grouped
      ) rows
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id,
        'employee_id', employee_id,
        'employee_name', employee_name,
        'entry_type', entry_type,
        'amount', amount,
        'payable_amount', payable_amount,
        'detail', detail,
        'occurred_on', occurred_on,
        'occurred_at', occurred_at,
        'party_name', party_name,
        'source_amount', source_amount,
        'source_kind', source_kind,
        'link_path', link_path
      ) order by occurred_on nulls last, employee_name, entry_type)
      from public.commission_batta_entries
      where year_month = p_year_month
        and entry_type <> 'batta'
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.commission_batta_month(text) from public, anon;
grant execute on function public.commission_batta_month(text) to authenticated;

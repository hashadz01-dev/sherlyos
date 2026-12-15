-- Petty cash overview + ledger: scope KPIs and list to one calendar day (IST default today).
-- Running balance on the list is computed across the full ledger, then the day is filtered.

drop function if exists public.petty_cash_get_overview(integer, integer);

create or replace function public.petty_cash_get_overview(
  p_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_date date := coalesce(
    p_date,
    (timezone('Asia/Kolkata', now()))::date
  );
  acct public.petty_cash_accounts%rowtype;
  bal numeric(14, 2);
  spent numeric(14, 2);
  topped numeric(14, 2);
  entry_count integer;
begin
  perform app_private.petty_cash_assert_read();

  select * into acct
  from public.petty_cash_accounts a
  where a.scope_kind = 'company' and a.is_active
  order by a.created_at
  limit 1;

  if not found then
    raise exception 'Company petty cash account is missing.' using errcode = 'P0002';
  end if;

  bal := app_private.petty_cash_balance(acct.id);

  select
    coalesce(sum(e.amount) filter (where e.entry_kind = 'expense'), 0),
    coalesce(sum(e.amount) filter (where e.entry_kind in ('top_up', 'opening')), 0),
    count(*)::integer
  into spent, topped, entry_count
  from public.petty_cash_entries e
  where e.account_id = acct.id
    and e.entry_date = v_date;

  return jsonb_build_object(
    'account', jsonb_build_object(
      'id', acct.id,
      'code', acct.code,
      'name', acct.name,
      'scope_kind', acct.scope_kind
    ),
    'entry_date', v_date,
    'balance', bal,
    'spent_this_day', spent,
    'topped_up_this_day', topped,
    'entries_this_day', entry_count,
    'can_write', app_private.petty_cash_can_write(),
    'categories', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name)
        order by c.sort_order, c.name
      )
      from public.petty_cash_categories c
      where c.is_active
    ), '[]'::jsonb),
    'godowns', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', b.id, 'code', b.code, 'name', b.name)
        order by b.name
      )
      from public.branches b
      where b.is_active
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.petty_cash_list_entries(
  p_filters jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Prefer explicit day; fall back to year+month for older callers.
  v_entry_date date := nullif(p_filters ->> 'entry_date', '')::date;
  v_year integer := nullif(p_filters ->> 'year', '')::integer;
  v_month integer := nullif(p_filters ->> 'month', '')::integer;
  v_kind text := nullif(btrim(coalesce(p_filters ->> 'entry_kind', '')), '');
  v_category uuid := nullif(p_filters ->> 'category_id', '')::uuid;
  v_search text := lower(btrim(coalesce(p_filters ->> 'search', '')));
  v_page integer := greatest(coalesce(nullif(p_filters ->> 'page', '')::integer, 1), 1);
  v_page_size integer := least(greatest(coalesce(nullif(p_filters ->> 'page_size', '')::integer, 25), 1), 100);
  v_from date;
  v_to date;
  acct_id uuid;
  total integer;
  items jsonb;
begin
  perform app_private.petty_cash_assert_read();

  select a.id into acct_id
  from public.petty_cash_accounts a
  where a.scope_kind = 'company' and a.is_active
  order by a.created_at
  limit 1;

  if acct_id is null then
    raise exception 'Company petty cash account is missing.' using errcode = 'P0002';
  end if;

  if v_entry_date is not null then
    v_from := v_entry_date;
    v_to := v_entry_date + 1;
  elsif v_year is not null and v_month is not null then
    if v_month < 1 or v_month > 12 then
      raise exception 'Month must be 1–12.' using errcode = '22023';
    end if;
    v_from := make_date(v_year, v_month, 1);
    v_to := (v_from + interval '1 month')::date;
  else
    -- Default: today IST (same as overview).
    v_from := (timezone('Asia/Kolkata', now()))::date;
    v_to := v_from + 1;
  end if;

  select count(*)::integer into total
  from public.petty_cash_entries e
  where e.account_id = acct_id
    and e.entry_date >= v_from
    and e.entry_date < v_to
    and (v_kind is null or e.entry_kind = v_kind)
    and (v_category is null or e.category_id = v_category)
    and (
      v_search = ''
      or lower(e.particulars) like '%' || v_search || '%'
      or lower(e.entry_no) like '%' || v_search || '%'
      or lower(coalesce(e.voucher_ref, '')) like '%' || v_search || '%'
    );

  -- Full-ledger running balance, then keep only rows in the day/month window.
  with ordered as (
    select
      e.*,
      c.name as category_name,
      b.name as cost_branch_name,
      p.full_name as actor_name,
      sum(app_private.petty_cash_signed_amount(e.entry_kind, e.amount))
        over (
          order by e.entry_date asc, e.created_at asc, e.entry_no asc
          rows between unbounded preceding and current row
        ) as running_balance
    from public.petty_cash_entries e
    left join public.petty_cash_categories c on c.id = e.category_id
    left join public.branches b on b.id = e.cost_branch_id
    left join public.profiles p on p.id = e.created_by
    where e.account_id = acct_id
  ),
  filtered as (
    select *
    from ordered
    where entry_date >= v_from
      and entry_date < v_to
      and (v_kind is null or entry_kind = v_kind)
      and (v_category is null or category_id = v_category)
      and (
        v_search = ''
        or lower(particulars) like '%' || v_search || '%'
        or lower(entry_no) like '%' || v_search || '%'
        or lower(coalesce(voucher_ref, '')) like '%' || v_search || '%'
      )
  ),
  paged as (
    select *
    from filtered
    order by entry_date desc, created_at desc, entry_no desc
    offset (v_page - 1) * v_page_size
    limit v_page_size
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'entry_no', p.entry_no,
      'entry_date', p.entry_date,
      'entry_kind', p.entry_kind,
      'category_id', p.category_id,
      'category_name', p.category_name,
      'particulars', p.particulars,
      'amount', p.amount,
      'debit', case when p.entry_kind = 'expense' then p.amount else null end,
      'credit', case when p.entry_kind in ('top_up', 'opening') then p.amount else null end,
      'balance', p.running_balance,
      'payment_mode', p.payment_mode,
      'cost_branch_id', p.cost_branch_id,
      'cost_branch_name', p.cost_branch_name,
      'vehicle_label', p.vehicle_label,
      'employee_label', p.employee_label,
      'voucher_ref', p.voucher_ref,
      'bill_ref', p.bill_ref,
      'notes', p.notes,
      'created_by', p.created_by,
      'actor_name', p.actor_name,
      'created_at', p.created_at
    )
    order by p.entry_date desc, p.created_at desc, p.entry_no desc
  ), '[]'::jsonb)
  into items
  from paged p;

  return jsonb_build_object(
    'items', items,
    'total', total,
    'page', v_page,
    'page_size', v_page_size
  );
end;
$$;

revoke all on function public.petty_cash_get_overview(date) from public, anon;
grant execute on function public.petty_cash_get_overview(date) to authenticated;

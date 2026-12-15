-- Add "Other" expense category plus optional free-text label when that category is used.

insert into public.petty_cash_categories (code, name, sort_order)
values ('other', 'Other', 110)
on conflict (code) do nothing;

alter table public.petty_cash_entries
  add column if not exists category_other text;

alter table public.petty_cash_entries
  drop constraint if exists petty_cash_entries_category_other_length;

alter table public.petty_cash_entries
  add constraint petty_cash_entries_category_other_length check (
    category_other is null
    or (
      char_length(btrim(category_other)) between 2 and 80
      and category_other = btrim(category_other)
    )
  );

comment on column public.petty_cash_entries.category_other is
  'Free-text label required when category is Other; null for named categories.';

create or replace function public.petty_cash_record_expense(
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  acct_id uuid;
  cat_id uuid;
  cat_code text;
  cat_other text;
  amt numeric(14, 2);
  entry_date date;
  particulars text;
  payment_mode text;
  branch_id uuid;
  new_id uuid;
  entry_no text;
  bal numeric(14, 2);
begin
  perform app_private.petty_cash_assert_write();
  perform set_config('row_security', 'off', true);

  select a.id into acct_id
  from public.petty_cash_accounts a
  where a.scope_kind = 'company' and a.is_active
  order by a.created_at
  limit 1;
  if acct_id is null then
    raise exception 'Company petty cash account is missing.' using errcode = 'P0002';
  end if;

  entry_date := coalesce((p_payload ->> 'entry_date')::date, (timezone('Asia/Kolkata', now()))::date);
  particulars := btrim(coalesce(p_payload ->> 'particulars', ''));
  payment_mode := coalesce(nullif(btrim(p_payload ->> 'payment_mode'), ''), 'cash');
  cat_id := nullif(p_payload ->> 'category_id', '')::uuid;
  cat_other := nullif(btrim(coalesce(p_payload ->> 'category_other', '')), '');
  branch_id := nullif(p_payload ->> 'cost_branch_id', '')::uuid;
  amt := round(coalesce((p_payload ->> 'amount')::numeric, 0), 2);

  if particulars = '' or char_length(particulars) < 2 then
    raise exception 'Describe the expense (particulars).' using errcode = '22023';
  end if;

  select c.code into cat_code
  from public.petty_cash_categories c
  where c.id = cat_id and c.is_active;

  if cat_id is null or cat_code is null then
    raise exception 'Choose an expense category.' using errcode = '22023';
  end if;

  -- Other requires a short free-text label; named categories ignore any supplied text.
  if cat_code = 'other' then
    if cat_other is null or char_length(cat_other) < 2 then
      raise exception 'Describe the Other category.' using errcode = '22023';
    end if;
  else
    cat_other := null;
  end if;

  if amt <= 0 then
    raise exception 'Amount must be greater than zero.' using errcode = '22023';
  end if;
  if payment_mode not in ('cash', 'upi', 'cheque', 'bank_transfer', 'other') then
    raise exception 'Invalid payment mode.' using errcode = '22023';
  end if;
  if branch_id is not null and not exists (
    select 1 from public.branches b where b.id = branch_id and b.is_active
  ) then
    raise exception 'Choose a valid godown.' using errcode = '22023';
  end if;

  entry_no := app_private.petty_cash_next_entry_no('expense');

  insert into public.petty_cash_entries (
    account_id, entry_no, entry_date, entry_kind, category_id, category_other, particulars, amount,
    payment_mode, cost_branch_id, vehicle_label, employee_label, voucher_ref, bill_ref, notes,
    created_by
  )
  values (
    acct_id, entry_no, entry_date, 'expense', cat_id, cat_other, particulars, amt,
    payment_mode, branch_id,
    nullif(btrim(coalesce(p_payload ->> 'vehicle_label', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'employee_label', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'voucher_ref', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'bill_ref', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'notes', '')), ''),
    auth.uid()
  )
  returning id into new_id;

  insert into public.petty_cash_events (account_id, entry_id, actor_id, action, metadata)
  values (
    acct_id, new_id, auth.uid(), 'expense.created',
    jsonb_build_object(
      'entry_no', entry_no,
      'amount', amt,
      'particulars', particulars,
      'category_other', cat_other
    )
  );

  bal := app_private.petty_cash_balance(acct_id);

  return jsonb_build_object(
    'id', new_id,
    'entry_no', entry_no,
    'balance', bal
  );
end;
$$;

-- List must return category_other so the ledger can show "Other · …".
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
      or lower(coalesce(e.category_other, '')) like '%' || v_search || '%'
    );

  with ordered as (
    select
      e.*,
      c.name as category_name,
      c.code as category_code,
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
        or lower(coalesce(category_other, '')) like '%' || v_search || '%'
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
      'category_code', p.category_code,
      'category_other', p.category_other,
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

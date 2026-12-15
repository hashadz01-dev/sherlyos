-- When expense uses Other + free text, promote that label into a real category
-- so it appears in the dropdown next time. Reuse by case-insensitive name.

create or replace function app_private.petty_cash_slug_category_code(p_label text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_code text;
begin
  v_code := lower(btrim(coalesce(p_label, '')));
  v_code := regexp_replace(v_code, '[^a-z0-9]+', '_', 'g');
  v_code := regexp_replace(v_code, '_+', '_', 'g');
  v_code := trim(both '_' from v_code);
  if char_length(v_code) < 2 then
    v_code := 'cat_' || substr(md5(p_label), 1, 8);
  end if;
  if char_length(v_code) > 60 then
    v_code := left(v_code, 60);
  end if;
  return v_code;
end;
$$;

revoke all on function app_private.petty_cash_slug_category_code(text) from public;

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
  existing_id uuid;
  new_code text;
  base_code text;
  suffix integer;
  next_sort integer;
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

  -- Other → promote free text into a permanent category (reuse by name).
  if cat_code = 'other' then
    if cat_other is null or char_length(cat_other) < 2 then
      raise exception 'Describe the Other category.' using errcode = '22023';
    end if;
    if lower(cat_other) = 'other' then
      raise exception 'Enter a specific category name, not Other.' using errcode = '22023';
    end if;

    select c.id into existing_id
    from public.petty_cash_categories c
    where lower(c.name) = lower(cat_other)
    limit 1;

    if existing_id is not null then
      update public.petty_cash_categories
      set is_active = true
      where id = existing_id and is_active is not true;
      cat_id := existing_id;
    else
      base_code := app_private.petty_cash_slug_category_code(cat_other);
      new_code := base_code;
      suffix := 2;
      while exists (
        select 1 from public.petty_cash_categories c where c.code = new_code
      ) loop
        new_code := left(base_code, greatest(1, 60 - 1 - char_length(suffix::text)))
          || '_' || suffix::text;
        suffix := suffix + 1;
      end loop;

      -- Keep seeded "Other" last: insert before it.
      select coalesce(max(c.sort_order), 100) + 10 into next_sort
      from public.petty_cash_categories c
      where c.code <> 'other';

      insert into public.petty_cash_categories (code, name, sort_order)
      values (new_code, cat_other, next_sort)
      returning id into cat_id;
    end if;

    -- Entry points at the promoted category; free-text kept for audit trail.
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
      'category_id', cat_id,
      'category_other', cat_other
    )
  );

  bal := app_private.petty_cash_balance(acct_id);

  return jsonb_build_object(
    'id', new_id,
    'entry_no', entry_no,
    'balance', bal,
    'category_id', cat_id
  );
end;
$$;

-- Keep Other at the bottom of the category pickers.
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
        order by
          case when c.code = 'other' then 1 else 0 end,
          c.sort_order,
          c.name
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

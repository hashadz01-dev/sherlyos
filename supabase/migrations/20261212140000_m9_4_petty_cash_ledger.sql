-- M9.4 Petty cash ledger (expense-first Phase 1).
-- Accounts records expenses and top-ups; Admin (review) can view history and balance.
-- Float is not an expense cap. Balance is ledger-derived (never a mutable column).
-- Not in this file: WhatsApp alerts, Tally mapping, verification queues, receipt storage.

-- ---------------------------------------------------------------------------
-- 1. Admin may also manage so owners can seed opening float if needed
-- ---------------------------------------------------------------------------

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('admin', 'purchasing.pettycash.manage')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create sequence if not exists public.petty_cash_entry_seq;

create table public.petty_cash_accounts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  code text not null,
  name text not null,
  scope_kind text not null default 'company',
  branch_id uuid references public.branches (id) on delete restrict,
  is_active boolean not null default true,
  notes text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint petty_cash_accounts_code_key unique (code),
  constraint petty_cash_accounts_code_shape check (code ~ '^[A-Z0-9_-]{2,40}$'),
  constraint petty_cash_accounts_name_length check (
    char_length(btrim(name)) between 2 and 80 and name = btrim(name)
  ),
  constraint petty_cash_accounts_scope_check check (
    scope_kind in ('company', 'godown')
    and (
      (scope_kind = 'company' and branch_id is null)
      or (scope_kind = 'godown' and branch_id is not null)
    )
  )
);

create unique index petty_cash_accounts_one_company
  on public.petty_cash_accounts ((scope_kind))
  where scope_kind = 'company' and is_active;

create unique index petty_cash_accounts_one_godown
  on public.petty_cash_accounts (branch_id)
  where scope_kind = 'godown' and is_active;

create trigger petty_cash_accounts_set_updated_at
  before update on public.petty_cash_accounts
  for each row execute function app_private.set_updated_at();

create table public.petty_cash_categories (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  code text not null,
  name text not null,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint petty_cash_categories_code_key unique (code),
  constraint petty_cash_categories_code_shape check (code ~ '^[a-z0-9_]{2,60}$'),
  constraint petty_cash_categories_name_length check (
    char_length(btrim(name)) between 2 and 80 and name = btrim(name)
  )
);

create unique index petty_cash_categories_name_key
  on public.petty_cash_categories (lower(name));

create trigger petty_cash_categories_set_updated_at
  before update on public.petty_cash_categories
  for each row execute function app_private.set_updated_at();

-- Append-only cash movements. Amount is always positive; sign comes from entry_kind.
create table public.petty_cash_entries (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  account_id uuid not null references public.petty_cash_accounts (id) on delete restrict,
  entry_no text not null,
  entry_date date not null,
  entry_kind text not null,
  category_id uuid references public.petty_cash_categories (id) on delete restrict,
  particulars text not null,
  amount numeric(14, 2) not null,
  payment_mode text not null default 'cash',
  cost_branch_id uuid references public.branches (id) on delete set null,
  vehicle_label text,
  employee_label text,
  voucher_ref text,
  bill_ref text,
  notes text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default timezone('utc', now()),
  constraint petty_cash_entries_entry_no_key unique (entry_no),
  constraint petty_cash_entries_kind_check check (
    entry_kind in ('expense', 'top_up', 'opening')
  ),
  constraint petty_cash_entries_amount_positive check (amount > 0),
  constraint petty_cash_entries_particulars_length check (
    char_length(btrim(particulars)) between 2 and 500
  ),
  constraint petty_cash_entries_payment_mode_check check (
    payment_mode in ('cash', 'upi', 'cheque', 'bank_transfer', 'other')
  ),
  constraint petty_cash_entries_category_for_expense check (
    (entry_kind = 'expense' and category_id is not null)
    or (entry_kind in ('top_up', 'opening') and category_id is null)
  )
);

create index petty_cash_entries_account_date_idx
  on public.petty_cash_entries (account_id, entry_date desc, created_at desc);

create index petty_cash_entries_kind_idx
  on public.petty_cash_entries (entry_kind);

create table public.petty_cash_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  account_id uuid not null references public.petty_cash_accounts (id) on delete cascade,
  entry_id uuid references public.petty_cash_entries (id) on delete set null,
  actor_id uuid,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default timezone('utc', now())
);

create index petty_cash_events_account_idx
  on public.petty_cash_events (account_id, occurred_at desc);

comment on table public.petty_cash_accounts is
  'Petty cash float accounts. Company float is the default; godown floats are optional.';
comment on table public.petty_cash_entries is
  'Append-only petty cash ledger. Balance = sum(credits) - sum(expenses).';
comment on table public.petty_cash_events is
  'Append-only petty cash audit trail.';

-- ---------------------------------------------------------------------------
-- 3. Seed company account + common expense categories
-- ---------------------------------------------------------------------------

insert into public.petty_cash_accounts (code, name, scope_kind, notes)
values (
  'PC-COMPANY',
  'Company petty cash',
  'company',
  'Day-to-day cash float for bills, travel, allowances and reimbursements.'
)
on conflict (code) do nothing;

insert into public.petty_cash_categories (code, name, sort_order)
values
  ('fuel', 'Fuel Expenses', 10),
  ('travel', 'Travelling Expenses', 20),
  ('allowances', 'Allowances', 30),
  ('refreshment', 'Refreshment Charges', 40),
  ('postage', 'Postage & Couriers', 50),
  ('printing', 'Printing & Stationery', 60),
  ('repairs', 'Repairs & Maintenance', 70),
  ('telephone', 'Telephone & Internet', 80),
  ('utilities', 'Bills & Utilities', 90),
  ('miscellaneous', 'Miscellaneous Expenses', 100)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 4. RLS — clients read via policies; writes only through SECURITY DEFINER RPCs
-- ---------------------------------------------------------------------------

alter table public.petty_cash_accounts enable row level security;
alter table public.petty_cash_categories enable row level security;
alter table public.petty_cash_entries enable row level security;
alter table public.petty_cash_events enable row level security;

create or replace function app_private.petty_cash_can_read()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and (
      app_private.has_permission('purchasing.pettycash.manage')
      or app_private.has_permission('purchasing.pettycash.review')
      or app_private.has_permission('purchasing.pettycash.request')
    );
$$;

create or replace function app_private.petty_cash_can_write()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and app_private.has_permission('purchasing.pettycash.manage');
$$;

create policy petty_cash_accounts_select on public.petty_cash_accounts
  for select to authenticated
  using (app_private.petty_cash_can_read());

create policy petty_cash_categories_select on public.petty_cash_categories
  for select to authenticated
  using (app_private.petty_cash_can_read());

create policy petty_cash_entries_select on public.petty_cash_entries
  for select to authenticated
  using (app_private.petty_cash_can_read());

create policy petty_cash_events_select on public.petty_cash_events
  for select to authenticated
  using (app_private.petty_cash_can_read());

-- ---------------------------------------------------------------------------
-- 5. Helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.petty_cash_assert_read()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.petty_cash_can_read() then
    raise exception 'Not allowed to view petty cash.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.petty_cash_assert_write()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.petty_cash_can_write() then
    raise exception 'Not allowed to record petty cash.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.petty_cash_signed_amount(
  p_kind text,
  p_amount numeric
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_kind in ('top_up', 'opening') then p_amount
    when p_kind = 'expense' then -p_amount
    else 0::numeric
  end;
$$;

create or replace function app_private.petty_cash_balance(p_account_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(app_private.petty_cash_signed_amount(e.entry_kind, e.amount)), 0)
  from public.petty_cash_entries e
  where e.account_id = p_account_id;
$$;

create or replace function app_private.petty_cash_next_entry_no(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  seq bigint;
  prefix text;
begin
  seq := nextval('public.petty_cash_entry_seq');
  prefix := case p_kind
    when 'expense' then 'PC'
    when 'top_up' then 'TU'
    when 'opening' then 'OB'
    else 'PC'
  end;
  return prefix || '-' || to_char(timezone('Asia/Kolkata', now()), 'YYYYMM')
    || '-' || lpad(seq::text, 4, '0');
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. RPCs
-- ---------------------------------------------------------------------------

create or replace function public.petty_cash_get_overview(
  p_year integer default null,
  p_month integer default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_year integer := coalesce(p_year, extract(year from timezone('Asia/Kolkata', now()))::integer);
  v_month integer := coalesce(p_month, extract(month from timezone('Asia/Kolkata', now()))::integer);
  v_from date;
  v_to date;
  acct public.petty_cash_accounts%rowtype;
  bal numeric(14, 2);
  spent numeric(14, 2);
  topped numeric(14, 2);
  entry_count integer;
begin
  perform app_private.petty_cash_assert_read();

  if v_month < 1 or v_month > 12 then
    raise exception 'Month must be 1–12.' using errcode = '22023';
  end if;

  v_from := make_date(v_year, v_month, 1);
  v_to := (v_from + interval '1 month')::date;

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
    and e.entry_date >= v_from
    and e.entry_date < v_to;

  return jsonb_build_object(
    'account', jsonb_build_object(
      'id', acct.id,
      'code', acct.code,
      'name', acct.name,
      'scope_kind', acct.scope_kind
    ),
    'year', v_year,
    'month', v_month,
    'balance', bal,
    'spent_this_month', spent,
    'topped_up_this_month', topped,
    'entries_this_month', entry_count,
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

  if v_year is not null and v_month is not null then
    if v_month < 1 or v_month > 12 then
      raise exception 'Month must be 1–12.' using errcode = '22023';
    end if;
    v_from := make_date(v_year, v_month, 1);
    v_to := (v_from + interval '1 month')::date;
  end if;

  select count(*)::integer into total
  from public.petty_cash_entries e
  where e.account_id = acct_id
    and (v_from is null or e.entry_date >= v_from)
    and (v_to is null or e.entry_date < v_to)
    and (v_kind is null or e.entry_kind = v_kind)
    and (v_category is null or e.category_id = v_category)
    and (
      v_search = ''
      or lower(e.particulars) like '%' || v_search || '%'
      or lower(e.entry_no) like '%' || v_search || '%'
      or lower(coalesce(e.voucher_ref, '')) like '%' || v_search || '%'
    );

  -- Running balance after each entry (chronological), then return page newest-first.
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
      and (v_from is null or e.entry_date >= v_from)
      and (v_to is null or e.entry_date < v_to)
      and (v_kind is null or e.entry_kind = v_kind)
      and (v_category is null or e.category_id = v_category)
      and (
        v_search = ''
        or lower(e.particulars) like '%' || v_search || '%'
        or lower(e.entry_no) like '%' || v_search || '%'
        or lower(coalesce(e.voucher_ref, '')) like '%' || v_search || '%'
      )
  ),
  paged as (
    select *
    from ordered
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
  branch_id := nullif(p_payload ->> 'cost_branch_id', '')::uuid;
  amt := round(coalesce((p_payload ->> 'amount')::numeric, 0), 2);

  if particulars = '' or char_length(particulars) < 2 then
    raise exception 'Describe the expense (particulars).' using errcode = '22023';
  end if;
  if cat_id is null or not exists (
    select 1 from public.petty_cash_categories c where c.id = cat_id and c.is_active
  ) then
    raise exception 'Choose an expense category.' using errcode = '22023';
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
    account_id, entry_no, entry_date, entry_kind, category_id, particulars, amount,
    payment_mode, cost_branch_id, vehicle_label, employee_label, voucher_ref, bill_ref, notes,
    created_by
  )
  values (
    acct_id, entry_no, entry_date, 'expense', cat_id, particulars, amt,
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
    jsonb_build_object('entry_no', entry_no, 'amount', amt, 'particulars', particulars)
  );

  bal := app_private.petty_cash_balance(acct_id);

  return jsonb_build_object(
    'id', new_id,
    'entry_no', entry_no,
    'balance', bal
  );
end;
$$;

create or replace function public.petty_cash_record_top_up(
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  acct_id uuid;
  amt numeric(14, 2);
  entry_date date;
  particulars text;
  payment_mode text;
  kind text;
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

  kind := coalesce(nullif(btrim(p_payload ->> 'entry_kind'), ''), 'top_up');
  if kind not in ('top_up', 'opening') then
    raise exception 'Top-up kind must be top_up or opening.' using errcode = '22023';
  end if;

  entry_date := coalesce((p_payload ->> 'entry_date')::date, (timezone('Asia/Kolkata', now()))::date);
  particulars := btrim(coalesce(
    p_payload ->> 'particulars',
    case when kind = 'opening' then 'Opening float' else 'Petty cash top-up' end
  ));
  payment_mode := coalesce(nullif(btrim(p_payload ->> 'payment_mode'), ''), 'cash');
  amt := round(coalesce((p_payload ->> 'amount')::numeric, 0), 2);

  if particulars = '' or char_length(particulars) < 2 then
    raise exception 'Describe the top-up.' using errcode = '22023';
  end if;
  if amt <= 0 then
    raise exception 'Amount must be greater than zero.' using errcode = '22023';
  end if;
  if payment_mode not in ('cash', 'upi', 'cheque', 'bank_transfer', 'other') then
    raise exception 'Invalid payment mode.' using errcode = '22023';
  end if;

  -- Opening float only once per account.
  if kind = 'opening' and exists (
    select 1 from public.petty_cash_entries e
    where e.account_id = acct_id and e.entry_kind = 'opening'
  ) then
    raise exception 'Opening float is already recorded. Use a top-up instead.'
      using errcode = '22023';
  end if;

  entry_no := app_private.petty_cash_next_entry_no(kind);

  insert into public.petty_cash_entries (
    account_id, entry_no, entry_date, entry_kind, category_id, particulars, amount,
    payment_mode, voucher_ref, notes, created_by
  )
  values (
    acct_id, entry_no, entry_date, kind, null, particulars, amt,
    payment_mode,
    nullif(btrim(coalesce(p_payload ->> 'voucher_ref', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'notes', '')), ''),
    auth.uid()
  )
  returning id into new_id;

  insert into public.petty_cash_events (account_id, entry_id, actor_id, action, metadata)
  values (
    acct_id, new_id, auth.uid(), kind || '.created',
    jsonb_build_object('entry_no', entry_no, 'amount', amt, 'particulars', particulars)
  );

  bal := app_private.petty_cash_balance(acct_id);

  return jsonb_build_object(
    'id', new_id,
    'entry_no', entry_no,
    'balance', bal
  );
end;
$$;

revoke all on function public.petty_cash_get_overview(integer, integer) from public, anon;
revoke all on function public.petty_cash_list_entries(jsonb) from public, anon;
revoke all on function public.petty_cash_record_expense(jsonb) from public, anon;
revoke all on function public.petty_cash_record_top_up(jsonb) from public, anon;

grant execute on function public.petty_cash_get_overview(integer, integer) to authenticated;
grant execute on function public.petty_cash_list_entries(jsonb) to authenticated;
grant execute on function public.petty_cash_record_expense(jsonb) to authenticated;
grant execute on function public.petty_cash_record_top_up(jsonb) to authenticated;

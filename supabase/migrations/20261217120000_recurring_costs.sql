-- Recurring costs: rent, utilities and other repeating bills.
-- Accounts and Admin can add plans. Readers can list them and their due dates.
-- Payments are recorded against the current due date; the next due date is then
-- computed from the start date plus n intervals so month-end dates do not drift.

-- ---------------------------------------------------------------------------
-- 1. Admin may also manage, matching petty cash, so owners can add costs
-- ---------------------------------------------------------------------------

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('admin', 'purchasing.recurring.manage')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create sequence if not exists public.recurring_cost_seq;

create table public.recurring_cost_categories (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  code text not null,
  name text not null,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint recurring_cost_categories_code_key unique (code),
  constraint recurring_cost_categories_code_shape check (code ~ '^[a-z0-9_]{2,60}$'),
  constraint recurring_cost_categories_name_length check (
    char_length(btrim(name)) between 2 and 80 and name = btrim(name)
  )
);

create unique index recurring_cost_categories_name_key
  on public.recurring_cost_categories (lower(name));

create trigger recurring_cost_categories_set_updated_at
  before update on public.recurring_cost_categories
  for each row execute function app_private.set_updated_at();

create table public.recurring_costs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  cost_no text not null,
  name text not null,
  category_id uuid not null references public.recurring_cost_categories (id) on delete restrict,
  category_other text,
  payee text,
  amount numeric(14, 2) not null,
  frequency text not null,
  interval_months integer not null,
  start_date date not null,
  next_due_date date not null,
  end_date date,
  branch_id uuid references public.branches (id) on delete set null,
  notes text,
  status text not null default 'active',
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint recurring_costs_cost_no_key unique (cost_no),
  constraint recurring_costs_name_length check (
    char_length(btrim(name)) between 2 and 120 and name = btrim(name)
  ),
  constraint recurring_costs_payee_length check (
    payee is null
    or (char_length(btrim(payee)) between 2 and 120 and payee = btrim(payee))
  ),
  constraint recurring_costs_category_other_length check (
    category_other is null
    or (
      char_length(btrim(category_other)) between 2 and 80
      and category_other = btrim(category_other)
    )
  ),
  constraint recurring_costs_notes_length check (
    notes is null
    or (char_length(btrim(notes)) between 2 and 500 and notes = btrim(notes))
  ),
  constraint recurring_costs_amount_positive check (amount > 0),
  constraint recurring_costs_frequency_check check (
    frequency in ('monthly', 'quarterly', 'half_yearly', 'yearly', 'custom')
  ),
  constraint recurring_costs_interval_check check (
    interval_months between 1 and 24
    and (
      (frequency = 'monthly' and interval_months = 1)
      or (frequency = 'quarterly' and interval_months = 3)
      or (frequency = 'half_yearly' and interval_months = 6)
      or (frequency = 'yearly' and interval_months = 12)
      or (frequency = 'custom')
    )
  ),
  constraint recurring_costs_dates_check check (
    next_due_date >= start_date
    and (end_date is null or end_date >= start_date)
  ),
  constraint recurring_costs_status_check check (
    status in ('active', 'paused', 'cancelled')
  )
);

create index recurring_costs_status_due_idx
  on public.recurring_costs (status, next_due_date, name);

create index recurring_costs_category_idx
  on public.recurring_costs (category_id);

create trigger recurring_costs_set_updated_at
  before update on public.recurring_costs
  for each row execute function app_private.set_updated_at();

create table public.recurring_cost_payments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  cost_id uuid not null references public.recurring_costs (id) on delete restrict,
  due_date date not null,
  paid_on date not null,
  amount numeric(14, 2) not null,
  payment_mode text not null default 'bank_transfer',
  voucher_ref text,
  notes text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default timezone('utc', now()),
  constraint recurring_cost_payments_occurrence_key unique (cost_id, due_date),
  constraint recurring_cost_payments_amount_positive check (amount > 0),
  constraint recurring_cost_payments_mode_check check (
    payment_mode in ('cash', 'upi', 'cheque', 'bank_transfer', 'other')
  ),
  constraint recurring_cost_payments_voucher_length check (
    voucher_ref is null
    or (
      char_length(btrim(voucher_ref)) between 1 and 80
      and voucher_ref = btrim(voucher_ref)
    )
  ),
  constraint recurring_cost_payments_notes_length check (
    notes is null
    or (char_length(btrim(notes)) between 2 and 500 and notes = btrim(notes))
  )
);

create index recurring_cost_payments_cost_idx
  on public.recurring_cost_payments (cost_id, paid_on desc);

comment on table public.recurring_costs is
  'Repeating cost plans such as rent and utilities. next_due_date is the unpaid occurrence.';
comment on table public.recurring_cost_payments is
  'Recorded payments for one due date of a recurring cost. Unique per plan and due date.';

-- ---------------------------------------------------------------------------
-- 3. Seed categories only. Cost plans stay empty until someone adds them.
-- ---------------------------------------------------------------------------

insert into public.recurring_cost_categories (code, name, sort_order)
values
  ('rent', 'Rent', 10),
  ('electricity', 'Electricity', 20),
  ('water', 'Water', 30),
  ('internet', 'Internet', 40),
  ('telephone', 'Telephone', 50),
  ('insurance', 'Insurance', 60),
  ('software', 'Software', 70),
  ('vehicle', 'Vehicle', 80),
  ('maintenance', 'Maintenance', 90),
  ('other', 'Other', 100)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 4. RLS — reads go through policies; writes only through SECURITY DEFINER RPCs
-- ---------------------------------------------------------------------------

alter table public.recurring_cost_categories enable row level security;
alter table public.recurring_costs enable row level security;
alter table public.recurring_cost_payments enable row level security;

create or replace function app_private.recurring_costs_can_read()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and (
      app_private.has_permission('purchasing.recurring.read')
      or app_private.has_permission('purchasing.recurring.manage')
    );
$$;

create or replace function app_private.recurring_costs_can_write()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and app_private.has_permission('purchasing.recurring.manage');
$$;

create policy recurring_cost_categories_select on public.recurring_cost_categories
  for select to authenticated
  using (app_private.recurring_costs_can_read());

create policy recurring_costs_select on public.recurring_costs
  for select to authenticated
  using (app_private.recurring_costs_can_read());

create policy recurring_cost_payments_select on public.recurring_cost_payments
  for select to authenticated
  using (app_private.recurring_costs_can_read());

-- ---------------------------------------------------------------------------
-- 5. Helpers
-- ---------------------------------------------------------------------------

create or replace function app_private.recurring_costs_assert_read()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.recurring_costs_can_read() then
    raise exception 'Not allowed to view recurring costs.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.recurring_costs_assert_write()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not app_private.recurring_costs_can_write() then
    raise exception 'Not allowed to manage recurring costs.' using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.recurring_costs_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (timezone('Asia/Kolkata', now()))::date;
$$;

create or replace function app_private.recurring_costs_interval_months(
  p_frequency text,
  p_custom integer
)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_frequency = 'monthly' then
    return 1;
  elsif p_frequency = 'quarterly' then
    return 3;
  elsif p_frequency = 'half_yearly' then
    return 6;
  elsif p_frequency = 'yearly' then
    return 12;
  elsif p_frequency = 'custom' then
    if p_custom is null or p_custom < 1 or p_custom > 24 then
      raise exception 'Custom interval must be between 1 and 24 months.'
        using errcode = '22023';
    end if;
    return p_custom;
  end if;
  raise exception 'Choose a valid frequency.' using errcode = '22023';
end;
$$;

-- First occurrence strictly after p_after, counted from the start date so
-- 31 Jan -> 28 Feb -> 31 Mar does not drift.
create or replace function app_private.recurring_costs_due_after(
  p_start date,
  p_months integer,
  p_after date
)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  n integer := 0;
  candidate date;
begin
  if p_start is null or p_months is null or p_months < 1 or p_after is null then
    raise exception 'Start date, interval and due date are required.'
      using errcode = '22023';
  end if;

  loop
    candidate := (p_start + make_interval(months => n * p_months))::date;
    if candidate > p_after then
      return candidate;
    end if;
    n := n + 1;
    if n > 2400 then
      raise exception 'Could not compute the next due date.' using errcode = '22023';
    end if;
  end loop;
end;
$$;

create or replace function app_private.recurring_costs_next_no()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  return 'RC-' || lpad(nextval('public.recurring_cost_seq')::text, 4, '0');
end;
$$;

create or replace function app_private.recurring_costs_parse_amount(p_raw text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  amt numeric(14, 2);
begin
  begin
    amt := round(coalesce(nullif(btrim(p_raw), '')::numeric, 0), 2);
  exception
    when others then
      raise exception 'Enter a valid amount.' using errcode = '22023';
  end;
  if amt is null or amt <= 0 then
    raise exception 'Amount must be greater than zero.' using errcode = '22023';
  end if;
  return amt;
end;
$$;

create or replace function app_private.recurring_costs_optional_text(
  p_raw text,
  p_min integer,
  p_max integer,
  p_label text
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := nullif(btrim(coalesce(p_raw, '')), '');
begin
  if cleaned is null then
    return null;
  end if;
  if char_length(cleaned) < p_min or char_length(cleaned) > p_max then
    raise exception '% must be between % and % characters.', p_label, p_min, p_max
      using errcode = '22023';
  end if;
  return cleaned;
end;
$$;

create or replace function app_private.recurring_costs_row_json(
  p_cost public.recurring_costs,
  p_today date
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_cost.id,
    'cost_no', p_cost.cost_no,
    'name', p_cost.name,
    'category_id', p_cost.category_id,
    'category_other', p_cost.category_other,
    'payee', p_cost.payee,
    'amount', p_cost.amount,
    'frequency', p_cost.frequency,
    'interval_months', p_cost.interval_months,
    'start_date', p_cost.start_date,
    'next_due_date', p_cost.next_due_date,
    'end_date', p_cost.end_date,
    'branch_id', p_cost.branch_id,
    'notes', p_cost.notes,
    'status', p_cost.status,
    'created_by', p_cost.created_by,
    'created_at', p_cost.created_at,
    'due_state', case
      when p_cost.status <> 'active' then 'none'
      when p_cost.next_due_date < p_today then 'overdue'
      when p_cost.next_due_date = p_today then 'due'
      else 'upcoming'
    end
  );
$$;

-- ---------------------------------------------------------------------------
-- 6. RPCs
-- ---------------------------------------------------------------------------

create or replace function public.recurring_costs_get_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := app_private.recurring_costs_today();
  v_active integer;
  v_due integer;
  v_overdue integer;
begin
  perform app_private.recurring_costs_assert_read();

  select
    count(*) filter (where status = 'active')::integer,
    count(*) filter (
      where status = 'active' and next_due_date <= v_today
    )::integer,
    count(*) filter (
      where status = 'active' and next_due_date < v_today
    )::integer
  into v_active, v_due, v_overdue
  from public.recurring_costs;

  return jsonb_build_object(
    'today', v_today,
    'can_write', app_private.recurring_costs_can_write(),
    'active_count', v_active,
    'due_count', v_due,
    'overdue_count', v_overdue,
    'categories', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name)
        order by c.sort_order, c.name
      )
      from public.recurring_cost_categories c
      where c.is_active
    ), '[]'::jsonb),
    'branches', coalesce((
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

create or replace function public.recurring_costs_list(p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := app_private.recurring_costs_today();
  v_search text := nullif(btrim(coalesce(p_filters ->> 'search', '')), '');
  v_status text := nullif(btrim(coalesce(p_filters ->> 'status', '')), '');
  v_due text := nullif(btrim(coalesce(p_filters ->> 'due_state', '')), '');
  v_category uuid;
  v_page integer := greatest(coalesce((p_filters ->> 'page')::integer, 1), 1);
  v_size integer := least(greatest(coalesce((p_filters ->> 'page_size')::integer, 25), 1), 100);
  v_total integer;
  v_items jsonb;
begin
  perform app_private.recurring_costs_assert_read();

  if v_status is not null and v_status not in ('active', 'paused', 'cancelled') then
    raise exception 'Choose a valid status.' using errcode = '22023';
  end if;
  if v_due is not null and v_due not in ('overdue', 'due', 'upcoming') then
    raise exception 'Choose a valid due filter.' using errcode = '22023';
  end if;

  begin
    v_category := nullif(btrim(coalesce(p_filters ->> 'category_id', '')), '')::uuid;
  exception
    when others then
      raise exception 'Choose a valid category.' using errcode = '22023';
  end;

  select count(*)::integer
  into v_total
  from public.recurring_costs c
  left join public.recurring_cost_categories cat on cat.id = c.category_id
  where (v_status is null or c.status = v_status)
    and (v_category is null or c.category_id = v_category)
    and (
      v_due is null
      or (
        c.status = 'active'
        and (
          (v_due = 'overdue' and c.next_due_date < v_today)
          or (v_due = 'due' and c.next_due_date = v_today)
          or (v_due = 'upcoming' and c.next_due_date > v_today)
        )
      )
    )
    and (
      v_search is null
      or c.cost_no ilike '%' || v_search || '%'
      or c.name ilike '%' || v_search || '%'
      or coalesce(c.payee, '') ilike '%' || v_search || '%'
      or coalesce(c.category_other, '') ilike '%' || v_search || '%'
      or cat.name ilike '%' || v_search || '%'
    );

  select coalesce(jsonb_agg(item order by sort_due, sort_name), '[]'::jsonb)
  into v_items
  from (
    select
      app_private.recurring_costs_row_json(c, v_today)
        || jsonb_build_object(
          'category_code', cat.code,
          'category_name', cat.name,
          'branch_name', b.name,
          'branch_code', b.code,
          'actor_name', p.full_name,
          'last_paid_on', lp.paid_on,
          'last_paid_amount', lp.amount
        ) as item,
      case when c.status = 'active' then c.next_due_date else date '9999-12-31' end as sort_due,
      c.name as sort_name
    from public.recurring_costs c
    join public.recurring_cost_categories cat on cat.id = c.category_id
    left join public.branches b on b.id = c.branch_id
    left join public.profiles p on p.id = c.created_by
    left join lateral (
      select pay.paid_on, pay.amount
      from public.recurring_cost_payments pay
      where pay.cost_id = c.id
      order by pay.paid_on desc, pay.created_at desc
      limit 1
    ) lp on true
    where (v_status is null or c.status = v_status)
      and (v_category is null or c.category_id = v_category)
      and (
        v_due is null
        or (
          c.status = 'active'
          and (
            (v_due = 'overdue' and c.next_due_date < v_today)
            or (v_due = 'due' and c.next_due_date = v_today)
            or (v_due = 'upcoming' and c.next_due_date > v_today)
          )
        )
      )
      and (
        v_search is null
        or c.cost_no ilike '%' || v_search || '%'
        or c.name ilike '%' || v_search || '%'
        or coalesce(c.payee, '') ilike '%' || v_search || '%'
        or coalesce(c.category_other, '') ilike '%' || v_search || '%'
        or cat.name ilike '%' || v_search || '%'
      )
    order by
      case when c.status = 'active' then c.next_due_date else date '9999-12-31' end,
      c.name
    offset (v_page - 1) * v_size
    limit v_size
  ) listed;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'page_size', v_size,
    'today', v_today
  );
end;
$$;

create or replace function public.recurring_costs_save(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_existing public.recurring_costs%rowtype;
  v_name text := btrim(coalesce(p_payload ->> 'name', ''));
  v_category uuid;
  v_category_code text;
  v_other text;
  v_payee text;
  v_amount numeric(14, 2);
  v_frequency text := btrim(coalesce(p_payload ->> 'frequency', ''));
  v_interval integer;
  v_start date;
  v_next date;
  v_end date;
  v_branch uuid;
  v_notes text;
  v_row public.recurring_costs%rowtype;
begin
  perform app_private.recurring_costs_assert_write();

  begin
    v_id := nullif(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  exception
    when others then
      raise exception 'Choose a valid recurring cost.' using errcode = '22023';
  end;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Name must be between 2 and 120 characters.' using errcode = '22023';
  end if;

  begin
    v_category := nullif(btrim(coalesce(p_payload ->> 'category_id', '')), '')::uuid;
  exception
    when others then
      raise exception 'Choose a category.' using errcode = '22023';
  end;
  if v_category is null then
    raise exception 'Choose a category.' using errcode = '22023';
  end if;

  select code into v_category_code
  from public.recurring_cost_categories
  where id = v_category and is_active;
  if v_category_code is null then
    raise exception 'Choose an active category.' using errcode = '22023';
  end if;

  v_other := app_private.recurring_costs_optional_text(
    p_payload ->> 'category_other', 2, 80, 'Other category'
  );
  if v_category_code = 'other' then
    if v_other is null then
      raise exception 'Describe the Other category.' using errcode = '22023';
    end if;
  else
    v_other := null;
  end if;

  v_payee := app_private.recurring_costs_optional_text(p_payload ->> 'payee', 2, 120, 'Payee');
  v_amount := app_private.recurring_costs_parse_amount(p_payload ->> 'amount');
  v_notes := app_private.recurring_costs_optional_text(p_payload ->> 'notes', 2, 500, 'Notes');

  begin
    v_interval := app_private.recurring_costs_interval_months(
      v_frequency,
      nullif(btrim(coalesce(p_payload ->> 'interval_months', '')), '')::integer
    );
  exception
    when invalid_text_representation then
      raise exception 'Custom interval must be a whole number of months.'
        using errcode = '22023';
  end;

  begin
    v_start := nullif(btrim(coalesce(p_payload ->> 'start_date', '')), '')::date;
    v_next := nullif(btrim(coalesce(p_payload ->> 'next_due_date', '')), '')::date;
    v_end := nullif(btrim(coalesce(p_payload ->> 'end_date', '')), '')::date;
  exception
    when others then
      raise exception 'Enter valid dates.' using errcode = '22023';
  end;
  if v_start is null then
    raise exception 'Start date is required.' using errcode = '22023';
  end if;
  if v_next is null then
    v_next := v_start;
  end if;
  if v_next < v_start then
    raise exception 'Next due date cannot be before the start date.' using errcode = '22023';
  end if;
  if v_end is not null and v_end < v_start then
    raise exception 'End date cannot be before the start date.' using errcode = '22023';
  end if;
  if v_end is not null and v_next > v_end then
    raise exception 'Next due date cannot be after the end date.' using errcode = '22023';
  end if;

  begin
    v_branch := nullif(btrim(coalesce(p_payload ->> 'branch_id', '')), '')::uuid;
  exception
    when others then
      raise exception 'Choose a valid godown.' using errcode = '22023';
  end;
  if v_branch is not null and not exists (
    select 1 from public.branches b where b.id = v_branch and b.is_active
  ) then
    raise exception 'Choose an active godown.' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.recurring_costs (
      cost_no, name, category_id, category_other, payee, amount, frequency,
      interval_months, start_date, next_due_date, end_date, branch_id, notes,
      status, created_by
    )
    values (
      app_private.recurring_costs_next_no(),
      v_name, v_category, v_other, v_payee, v_amount, v_frequency, v_interval,
      v_start, v_next, v_end, v_branch, v_notes, 'active', auth.uid()
    )
    returning * into v_row;
  else
    select * into v_existing
    from public.recurring_costs
    where id = v_id
    for update;
    if not found then
      raise exception 'Recurring cost not found.' using errcode = 'P0002';
    end if;
    if v_existing.status = 'cancelled' then
      raise exception 'A cancelled recurring cost cannot be edited.' using errcode = '22023';
    end if;

    update public.recurring_costs
    set
      name = v_name,
      category_id = v_category,
      category_other = v_other,
      payee = v_payee,
      amount = v_amount,
      frequency = v_frequency,
      interval_months = v_interval,
      start_date = v_start,
      next_due_date = v_next,
      end_date = v_end,
      branch_id = v_branch,
      notes = v_notes
    where id = v_id
    returning * into v_row;
  end if;

  return app_private.recurring_costs_row_json(v_row, app_private.recurring_costs_today());
end;
$$;

create or replace function public.recurring_costs_set_status(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_status text := btrim(coalesce(p_payload ->> 'status', ''));
  v_row public.recurring_costs%rowtype;
begin
  perform app_private.recurring_costs_assert_write();

  begin
    v_id := nullif(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  exception
    when others then
      raise exception 'Choose a valid recurring cost.' using errcode = '22023';
  end;
  if v_id is null then
    raise exception 'Choose a valid recurring cost.' using errcode = '22023';
  end if;
  if v_status not in ('active', 'paused', 'cancelled') then
    raise exception 'Choose a valid status.' using errcode = '22023';
  end if;

  select * into v_row
  from public.recurring_costs
  where id = v_id
  for update;
  if not found then
    raise exception 'Recurring cost not found.' using errcode = 'P0002';
  end if;
  if v_row.status = 'cancelled' then
    raise exception 'A cancelled recurring cost cannot be changed.' using errcode = '22023';
  end if;

  update public.recurring_costs
  set status = v_status
  where id = v_id
  returning * into v_row;

  return app_private.recurring_costs_row_json(v_row, app_private.recurring_costs_today());
end;
$$;

create or replace function public.recurring_costs_record_payment(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_row public.recurring_costs%rowtype;
  v_amount numeric(14, 2);
  v_paid_on date;
  v_mode text := btrim(coalesce(p_payload ->> 'payment_mode', 'bank_transfer'));
  v_voucher text;
  v_notes text;
  v_next date;
  v_payment_id uuid;
begin
  perform app_private.recurring_costs_assert_write();

  begin
    v_id := nullif(btrim(coalesce(p_payload ->> 'id', '')), '')::uuid;
  exception
    when others then
      raise exception 'Choose a valid recurring cost.' using errcode = '22023';
  end;
  if v_id is null then
    raise exception 'Choose a valid recurring cost.' using errcode = '22023';
  end if;

  select * into v_row
  from public.recurring_costs
  where id = v_id
  for update;
  if not found then
    raise exception 'Recurring cost not found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'active' then
    raise exception 'Only an active recurring cost can be paid.' using errcode = '22023';
  end if;

  v_amount := app_private.recurring_costs_parse_amount(
    coalesce(nullif(btrim(coalesce(p_payload ->> 'amount', '')), ''), v_row.amount::text)
  );

  begin
    v_paid_on := coalesce(
      nullif(btrim(coalesce(p_payload ->> 'paid_on', '')), '')::date,
      app_private.recurring_costs_today()
    );
  exception
    when others then
      raise exception 'Enter a valid payment date.' using errcode = '22023';
  end;

  if v_mode not in ('cash', 'upi', 'cheque', 'bank_transfer', 'other') then
    raise exception 'Choose a valid payment mode.' using errcode = '22023';
  end if;

  v_voucher := app_private.recurring_costs_optional_text(
    p_payload ->> 'voucher_ref', 1, 80, 'Voucher'
  );
  v_notes := app_private.recurring_costs_optional_text(p_payload ->> 'notes', 2, 500, 'Notes');

  insert into public.recurring_cost_payments (
    cost_id, due_date, paid_on, amount, payment_mode, voucher_ref, notes, created_by
  )
  values (
    v_row.id, v_row.next_due_date, v_paid_on, v_amount, v_mode, v_voucher, v_notes, auth.uid()
  )
  returning id into v_payment_id;

  v_next := app_private.recurring_costs_due_after(
    v_row.start_date,
    v_row.interval_months,
    v_row.next_due_date
  );

  if v_row.end_date is not null and v_next > v_row.end_date then
    update public.recurring_costs
    set next_due_date = v_row.next_due_date, status = 'cancelled'
    where id = v_row.id
    returning * into v_row;
  else
    update public.recurring_costs
    set next_due_date = v_next
    where id = v_row.id
    returning * into v_row;
  end if;

  return app_private.recurring_costs_row_json(v_row, app_private.recurring_costs_today())
    || jsonb_build_object('payment_id', v_payment_id);
end;
$$;

revoke all on function public.recurring_costs_get_overview() from public, anon;
revoke all on function public.recurring_costs_list(jsonb) from public, anon;
revoke all on function public.recurring_costs_save(jsonb) from public, anon;
revoke all on function public.recurring_costs_set_status(jsonb) from public, anon;
revoke all on function public.recurring_costs_record_payment(jsonb) from public, anon;

grant execute on function public.recurring_costs_get_overview() to authenticated;
grant execute on function public.recurring_costs_list(jsonb) to authenticated;
grant execute on function public.recurring_costs_save(jsonb) to authenticated;
grant execute on function public.recurring_costs_set_status(jsonb) to authenticated;
grant execute on function public.recurring_costs_record_payment(jsonb) to authenticated;

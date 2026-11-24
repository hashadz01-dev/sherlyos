-- Archived copy of an already-applied development-cloud migration statement.
-- Do not move this file into supabase/migrations and do not apply it again.
-- Cloud version: 20261124191000 (local source: 20261125010000_shop_return_debit_notes.sql)
-- Shop-return Debit Notes (Accounts → shopkeeper).
-- Same document family as invoice notes: priced from reviewed invoice lines for
-- the returned cases, issued by Accounts for the shop. Not a separate GST
-- statutory number series until legal allocation is enabled for invoices.

create sequence if not exists public.shop_return_debit_note_seq as bigint;

revoke all on sequence public.shop_return_debit_note_seq
  from public, anon, authenticated, service_role;

comment on sequence public.shop_return_debit_note_seq is
  'Internal debit-note numbers (DN-YYYYMMDD-######). Same operational family as invoice notes.';

create table if not exists public.shop_return_debit_notes (
  id uuid primary key default gen_random_uuid(),
  note_number text not null,
  status text not null default 'draft',
  version integer not null default 1,
  idempotency_key text not null,
  damage_report_id uuid not null
    references public.damage_reports (id) on delete restrict,
  shop_id uuid not null references public.shops (id) on delete restrict,
  godown_id uuid not null references public.branches (id) on delete restrict,
  returned_cases integer not null,
  subtotal_amount numeric(14, 2) not null,
  cgst_amount numeric(14, 2) not null default 0,
  sgst_amount numeric(14, 2) not null default 0,
  igst_amount numeric(14, 2) not null default 0,
  tax_amount numeric(14, 2) not null default 0,
  grand_total numeric(14, 2) not null,
  notes text,
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  issued_by uuid references public.profiles (id) on delete set null,
  issued_at timestamptz,
  constraint shop_return_debit_notes_number_key unique (note_number),
  constraint shop_return_debit_notes_idempotency_key unique (idempotency_key),
  constraint shop_return_debit_notes_damage_uidx unique (damage_report_id),
  constraint shop_return_debit_notes_status_check check (
    status in ('draft', 'issued', 'cancelled')
  ),
  constraint shop_return_debit_notes_cases_check check (returned_cases >= 1),
  constraint shop_return_debit_notes_amounts_check check (
    subtotal_amount >= 0
    and cgst_amount >= 0
    and sgst_amount >= 0
    and igst_amount >= 0
    and tax_amount >= 0
    and grand_total >= 0
  ),
  constraint shop_return_debit_notes_issued_check check (
    (status = 'issued' and issued_at is not null and issued_by is not null)
    or (status is distinct from 'issued' and issued_at is null and issued_by is null)
  )
);

create index if not exists shop_return_debit_notes_shop_idx
  on public.shop_return_debit_notes (shop_id, created_at desc);

create index if not exists shop_return_debit_notes_status_idx
  on public.shop_return_debit_notes (status, created_at desc);

comment on table public.shop_return_debit_notes is
  'Accounts debit note for a verified shop-return damage report, given to the shopkeeper.';

create table if not exists public.shop_return_debit_note_lines (
  id uuid primary key default gen_random_uuid(),
  debit_note_id uuid not null
    references public.shop_return_debit_notes (id) on delete cascade,
  line_no integer not null,
  damage_report_line_id uuid not null
    references public.damage_report_lines (id) on delete restrict,
  product_id uuid not null references public.products (id) on delete restrict,
  product_sku text not null,
  product_name text not null,
  quantity_cases integer not null,
  invoice_note_id uuid not null
    references public.invoice_notes (id) on delete restrict,
  invoice_note_line_id uuid not null
    references public.invoice_note_lines (id) on delete restrict,
  unit_amount numeric(14, 4) not null,
  line_amount numeric(14, 2) not null,
  billing_unit text,
  billed_units_per_case numeric(14, 4),
  constraint shop_return_debit_note_lines_note_line_uidx unique (debit_note_id, line_no),
  constraint shop_return_debit_note_lines_qty_check check (quantity_cases >= 1),
  constraint shop_return_debit_note_lines_amounts_check check (
    unit_amount >= 0 and line_amount >= 0
  )
);

create index if not exists shop_return_debit_note_lines_note_idx
  on public.shop_return_debit_note_lines (debit_note_id, line_no);

comment on table public.shop_return_debit_note_lines is
  'Debit-note lines priced from reviewed invoice note lines for returned cases.';

alter table public.shop_return_debit_notes enable row level security;
alter table public.shop_return_debit_note_lines enable row level security;

create or replace function app_private.can_manage_shop_return_debit_notes()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('invoices.review');
$$;

revoke all on function app_private.can_manage_shop_return_debit_notes()
  from public, anon, service_role;
grant execute on function app_private.can_manage_shop_return_debit_notes()
  to authenticated;

create policy shop_return_debit_notes_select
  on public.shop_return_debit_notes
  for select
  to authenticated
  using (app_private.can_manage_shop_return_debit_notes());

create policy shop_return_debit_note_lines_select
  on public.shop_return_debit_note_lines
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.shop_return_debit_notes
      where shop_return_debit_notes.id = shop_return_debit_note_lines.debit_note_id
        and app_private.can_manage_shop_return_debit_notes()
    )
  );

create or replace function app_private.assign_shop_return_debit_note_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.note_number is null then
    new.note_number := 'DN-'
      || to_char(clock_timestamp() at time zone 'Asia/Kolkata', 'YYYYMMDD')
      || '-'
      || lpad(nextval('public.shop_return_debit_note_seq')::text, 6, '0');
  end if;
  if tg_op = 'UPDATE' and new.note_number is distinct from old.note_number then
    raise exception 'debit note number cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function app_private.assign_shop_return_debit_note_number()
  from public, anon, authenticated, service_role;

drop trigger if exists shop_return_debit_notes_assign_number
  on public.shop_return_debit_notes;
create trigger shop_return_debit_notes_assign_number
  before insert or update on public.shop_return_debit_notes
  for each row execute function app_private.assign_shop_return_debit_note_number();

create or replace function app_private.shop_return_debit_note_payload(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header public.shop_return_debit_notes;
  shop_name text;
  godown_name text;
  report_number text;
  creator_name text;
  issuer_name text;
begin
  select * into header
  from public.shop_return_debit_notes
  where shop_return_debit_notes.id = p_id;

  if header.id is null then
    raise exception 'debit note not found' using errcode = 'P0002';
  end if;

  select shops.name into shop_name from public.shops where shops.id = header.shop_id;
  select branches.name into godown_name
  from public.branches where branches.id = header.godown_id;
  select damage_reports.report_number into report_number
  from public.damage_reports where damage_reports.id = header.damage_report_id;
  select coalesce(profiles.full_name, 'Accounts') into creator_name
  from public.profiles where profiles.id = header.created_by;
  if header.issued_by is not null then
    select coalesce(profiles.full_name, 'Accounts') into issuer_name
    from public.profiles where profiles.id = header.issued_by;
  end if;

  return jsonb_build_object(
    'id', header.id,
    'note_number', header.note_number,
    'status', header.status,
    'version', header.version,
    'damage_report_id', header.damage_report_id,
    'damage_report_number', report_number,
    'shop_id', header.shop_id,
    'shop_name', shop_name,
    'godown_id', header.godown_id,
    'godown_name', godown_name,
    'returned_cases', header.returned_cases,
    'subtotal_amount', header.subtotal_amount,
    'cgst_amount', header.cgst_amount,
    'sgst_amount', header.sgst_amount,
    'igst_amount', header.igst_amount,
    'tax_amount', header.tax_amount,
    'grand_total', header.grand_total,
    'notes', header.notes,
    'created_by', header.created_by,
    'created_by_name', creator_name,
    'created_at', header.created_at,
    'issued_by', header.issued_by,
    'issued_by_name', issuer_name,
    'issued_at', header.issued_at,
    'lines', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', lines.id,
          'line_no', lines.line_no,
          'damage_report_line_id', lines.damage_report_line_id,
          'product_id', lines.product_id,
          'product_sku', lines.product_sku,
          'product_name', lines.product_name,
          'quantity_cases', lines.quantity_cases,
          'invoice_note_id', lines.invoice_note_id,
          'invoice_note_line_id', lines.invoice_note_line_id,
          'invoice_note_number', invoice_notes.note_number,
          'unit_amount', lines.unit_amount,
          'line_amount', lines.line_amount,
          'billing_unit', lines.billing_unit,
          'billed_units_per_case', lines.billed_units_per_case
        )
        order by lines.line_no
      )
      from public.shop_return_debit_note_lines as lines
      join public.invoice_notes on invoice_notes.id = lines.invoice_note_id
      where lines.debit_note_id = header.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function app_private.shop_return_debit_note_payload(uuid)
  from public, anon, authenticated, service_role;

-- Eligible verified shop returns that do not yet have a debit note.
create or replace function public.list_shop_return_debit_note_sources()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.can_manage_shop_return_debit_notes() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(item order by item ->> 'verified_at' desc, item ->> 'report_number' desc)
    from (
      select jsonb_build_object(
        'damage_report_id', damage_reports.id,
        'report_number', damage_reports.report_number,
        'shop_id', damage_reports.shop_id,
        'shop_name', shops.name,
        'godown_id', damage_reports.godown_id,
        'godown_name', branches.name,
        'verified_at', damage_reports.verified_at,
        'returned_cases', (
          select coalesce(sum(damage_report_lines.quantity_cases), 0)::integer
          from public.damage_report_lines
          where damage_report_lines.damage_report_id = damage_reports.id
        )
      ) as item
      from public.damage_reports
      join public.shops on shops.id = damage_reports.shop_id
      join public.branches on branches.id = damage_reports.godown_id
      where damage_reports.scenario = 'shop_return'
        and damage_reports.status = 'verified'
        and not exists (
          select 1
          from public.shop_return_debit_notes
          where shop_return_debit_notes.damage_report_id = damage_reports.id
            and shop_return_debit_notes.status is distinct from 'cancelled'
        )
    ) listed
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_shop_return_debit_note_sources()
  from public, anon, service_role;
grant execute on function public.list_shop_return_debit_note_sources()
  to authenticated;

create or replace function public.list_shop_return_debit_notes(
  p_status text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cleaned text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_status, ''))), '');
begin
  if auth.uid() is null or not app_private.can_manage_shop_return_debit_notes() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if cleaned is not null and cleaned not in ('draft', 'issued', 'cancelled') then
    raise exception 'status is invalid' using errcode = '23514';
  end if;

  return coalesce((
    select jsonb_agg(item order by item ->> 'created_at' desc)
    from (
      select jsonb_build_object(
        'id', notes.id,
        'note_number', notes.note_number,
        'status', notes.status,
        'shop_id', notes.shop_id,
        'shop_name', shops.name,
        'damage_report_id', notes.damage_report_id,
        'damage_report_number', damage_reports.report_number,
        'returned_cases', notes.returned_cases,
        'grand_total', notes.grand_total,
        'created_at', notes.created_at,
        'issued_at', notes.issued_at
      ) as item
      from public.shop_return_debit_notes as notes
      join public.shops on shops.id = notes.shop_id
      join public.damage_reports on damage_reports.id = notes.damage_report_id
      where cleaned is null or notes.status = cleaned
    ) listed
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_shop_return_debit_notes(text)
  from public, anon, service_role;
grant execute on function public.list_shop_return_debit_notes(text)
  to authenticated;

create or replace function public.get_shop_return_debit_note(p_debit_note_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app_private.can_manage_shop_return_debit_notes() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return app_private.shop_return_debit_note_payload(p_debit_note_id);
end;
$$;

revoke all on function public.get_shop_return_debit_note(uuid)
  from public, anon, service_role;
grant execute on function public.get_shop_return_debit_note(uuid)
  to authenticated;

-- Create draft debit note from a verified shop-return report.
create or replace function public.create_shop_return_debit_note(
  p_damage_report_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  report public.damage_reports;
  existing_id uuid;
  cleaned_key text := nullif(pg_catalog.btrim(coalesce(p_idempotency_key, '')), '');
  dline public.damage_report_lines;
  remaining integer;
  sold record;
  already_cases integer;
  available integer;
  take_cases integer;
  unit_value numeric(14, 4);
  line_value numeric(14, 2);
  line_no integer := 0;
  total_cases integer := 0;
  subtotal numeric(14, 2) := 0;
  created_id uuid;
  product_row public.products;
begin
  if auth.uid() is null or not app_private.can_manage_shop_return_debit_notes() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_damage_report_id is null then
    raise exception 'damage report is required' using errcode = '23514';
  end if;
  if cleaned_key is null or pg_catalog.char_length(cleaned_key) < 8 then
    raise exception 'idempotency key is required' using errcode = '23514';
  end if;

  select shop_return_debit_notes.id into existing_id
  from public.shop_return_debit_notes
  where shop_return_debit_notes.idempotency_key = cleaned_key;
  if existing_id is not null then
    return app_private.shop_return_debit_note_payload(existing_id);
  end if;

  select * into report
  from public.damage_reports
  where damage_reports.id = p_damage_report_id
  for update;

  if report.id is null then
    raise exception 'damage report not found' using errcode = 'P0002';
  end if;
  if report.scenario is distinct from 'shop_return' then
    raise exception 'debit notes require a shop-return damage report' using errcode = '23514';
  end if;
  if report.status is distinct from 'verified' then
    raise exception 'shop return must be verified before a debit note is created'
      using errcode = '23514';
  end if;
  if report.shop_id is null then
    raise exception 'shop return has no shop' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.shop_return_debit_notes
    where shop_return_debit_notes.damage_report_id = report.id
      and shop_return_debit_notes.status is distinct from 'cancelled'
  ) then
    raise exception 'a debit note already exists for this shop return' using errcode = '23505';
  end if;

  -- Placeholder header; amounts rewritten after lines.
  insert into public.shop_return_debit_notes (
    note_number,
    status,
    idempotency_key,
    damage_report_id,
    shop_id,
    godown_id,
    returned_cases,
    subtotal_amount,
    grand_total,
    created_by
  )
  values (
    null,
    'draft',
    cleaned_key,
    report.id,
    report.shop_id,
    report.godown_id,
    1,
    0,
    0,
    auth.uid()
  )
  returning id into created_id;

  for dline in
    select *
    from public.damage_report_lines
    where damage_report_lines.damage_report_id = report.id
    order by damage_report_lines.sort_order, damage_report_lines.id
  loop
    remaining := dline.quantity_cases;
    select * into product_row from public.products where products.id = dline.product_id;

    for sold in
      select
        invoice_note_lines.id as invoice_note_line_id,
        invoice_note_lines.invoice_note_id,
        invoice_note_lines.shipped_cases,
        invoice_note_lines.line_amount,
        invoice_note_lines.unit_amount,
        invoice_note_lines.billing_unit,
        invoice_note_lines.billed_units_per_case,
        invoice_notes.reviewed_at
      from public.invoice_note_lines
      join public.invoice_notes
        on invoice_notes.id = invoice_note_lines.invoice_note_id
      where invoice_notes.shop_id = report.shop_id
        and invoice_notes.status = 'reviewed'
        and invoice_note_lines.product_id = dline.product_id
        and invoice_note_lines.shipped_cases > 0
      order by invoice_notes.reviewed_at asc nulls last, invoice_note_lines.id asc
    loop
      exit when remaining < 1;

      -- Cases already consumed by earlier debit-note lines on the same invoice line.
      select coalesce(sum(shop_return_debit_note_lines.quantity_cases), 0)
      into already_cases
      from public.shop_return_debit_note_lines
      join public.shop_return_debit_notes
        on shop_return_debit_notes.id = shop_return_debit_note_lines.debit_note_id
      where shop_return_debit_note_lines.invoice_note_line_id = sold.invoice_note_line_id
        and shop_return_debit_notes.status is distinct from 'cancelled';

      available := sold.shipped_cases - already_cases;
      if available < 1 then
        continue;
      end if;

      take_cases := least(remaining, available);
      unit_value := round(sold.line_amount / sold.shipped_cases::numeric, 4);
      line_value := round(unit_value * take_cases, 2);
      line_no := line_no + 1;

      insert into public.shop_return_debit_note_lines (
        debit_note_id,
        line_no,
        damage_report_line_id,
        product_id,
        product_sku,
        product_name,
        quantity_cases,
        invoice_note_id,
        invoice_note_line_id,
        unit_amount,
        line_amount,
        billing_unit,
        billed_units_per_case
      )
      values (
        created_id,
        line_no,
        dline.id,
        dline.product_id,
        coalesce(product_row.sku, 'UNKNOWN'),
        coalesce(product_row.name, 'Product'),
        take_cases,
        sold.invoice_note_id,
        sold.invoice_note_line_id,
        unit_value,
        line_value,
        sold.billing_unit,
        sold.billed_units_per_case
      );

      total_cases := total_cases + take_cases;
      subtotal := subtotal + line_value;
      remaining := remaining - take_cases;
    end loop;

    if remaining > 0 then
      raise exception
        'returned cases exceed reviewed invoice quantity for product %',
        coalesce(product_row.sku, dline.product_id::text)
        using errcode = '23514';
    end if;
  end loop;

  if line_no < 1 or total_cases < 1 then
    delete from public.shop_return_debit_notes where id = created_id;
    raise exception 'no priced debit-note lines could be built from reviewed invoices'
      using errcode = '23514';
  end if;

  update public.shop_return_debit_notes
  set
    returned_cases = total_cases,
    subtotal_amount = subtotal,
    tax_amount = 0,
    grand_total = subtotal,
    updated_at = clock_timestamp()
  where id = created_id;

  perform app_private.write_audit(
    auth.uid(),
    'create_shop_return_debit_note',
    'shop_return_debit_notes',
    created_id,
    jsonb_build_object(
      'damage_report_id', report.id,
      'returned_cases', total_cases,
      'grand_total', subtotal
    )
  );

  return app_private.shop_return_debit_note_payload(created_id);
end;
$$;

revoke all on function public.create_shop_return_debit_note(uuid, text)
  from public, anon, service_role;
grant execute on function public.create_shop_return_debit_note(uuid, text)
  to authenticated;

create or replace function public.issue_shop_return_debit_note(
  p_debit_note_id uuid,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  header public.shop_return_debit_notes;
begin
  if auth.uid() is null or not app_private.can_manage_shop_return_debit_notes() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select * into header
  from public.shop_return_debit_notes
  where shop_return_debit_notes.id = p_debit_note_id
  for update;

  if header.id is null then
    raise exception 'debit note not found' using errcode = 'P0002';
  end if;
  if header.version is distinct from p_expected_version then
    raise exception 'debit note was updated by someone else' using errcode = '40001';
  end if;
  if header.status is distinct from 'draft' then
    raise exception 'only draft debit notes can be issued' using errcode = '23514';
  end if;

  update public.shop_return_debit_notes
  set
    status = 'issued',
    issued_by = auth.uid(),
    issued_at = clock_timestamp(),
    version = header.version + 1,
    updated_at = clock_timestamp()
  where id = header.id;

  perform app_private.write_audit(
    auth.uid(),
    'issue_shop_return_debit_note',
    'shop_return_debit_notes',
    header.id,
    jsonb_build_object('note_number', header.note_number)
  );

  return app_private.shop_return_debit_note_payload(header.id);
end;
$$;

revoke all on function public.issue_shop_return_debit_note(uuid, integer)
  from public, anon, service_role;
grant execute on function public.issue_shop_return_debit_note(uuid, integer)
  to authenticated;

notify pgrst, 'reload schema';

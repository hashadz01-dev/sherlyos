-- Purchase-order intake: store an email attachment once, keep the Gemini
-- extraction, and let Accounts review it before a draft shop order is created.
-- Tables have no direct grants. Every read and write goes through the functions below.

insert into public.permissions (code, description)
values (
  'po_intake.review',
  'Review extracted purchase orders and create a draft shop order from them.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'po_intake.review'
where roles.code in ('admin', 'accounts')
on conflict do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'po-documents',
  'po-documents',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do nothing;

drop policy if exists po_documents_select on storage.objects;
create policy po_documents_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'po-documents'
    and app_private.has_permission('emails.inbox.read')
  );

create table if not exists public.po_documents (
  id uuid primary key default gen_random_uuid(),
  sha256 text not null,
  storage_path text not null,
  mime_type text not null,
  filename text not null,
  byte_size integer not null,
  gmail_message_id text not null,
  gmail_attachment_id text not null,
  gmail_thread_id text,
  sender_email text,
  subject text,
  received_at timestamptz,
  status text not null default 'extracting',
  rejection_reason text,
  is_purchase_order boolean,
  legibility text,
  po_number text,
  po_date text,
  delivery_date text,
  expiry_date text,
  buyer_name text,
  buyer_gstin text,
  buyer_email text,
  shipping_address text,
  supplier_gstin text,
  grand_total numeric(14, 2),
  shop_id uuid references public.shops (id) on delete set null,
  shop_match_method text,
  extraction_json jsonb,
  model text,
  order_id uuid references public.orders (id) on delete set null,
  created_by uuid not null references public.profiles (id),
  reviewed_by uuid references public.profiles (id),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  version integer not null default 1,
  constraint po_documents_sha256_key unique (sha256),
  constraint po_documents_sha256_shape check (sha256 ~ '^[a-f0-9]{64}$'),
  constraint po_documents_status_check check (
    status in (
      'extracting',
      'extracted',
      'failed',
      'not_po',
      'unreadable',
      'converted',
      'rejected'
    )
  ),
  constraint po_documents_byte_size_check check (byte_size > 0 and byte_size <= 10485760)
);

create index if not exists po_documents_status_created_idx
  on public.po_documents (status, created_at desc);
create index if not exists po_documents_message_idx
  on public.po_documents (gmail_message_id);

create table if not exists public.po_email_links (
  document_id uuid not null references public.po_documents (id) on delete cascade,
  gmail_message_id text not null,
  gmail_attachment_id text not null,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (document_id, gmail_message_id, gmail_attachment_id)
);

create table if not exists public.po_lines (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.po_documents (id) on delete cascade,
  line_no integer not null,
  buyer_item_code text,
  ean text,
  hsn text,
  description text not null,
  quantity numeric(14, 3),
  uom_raw text,
  units_per_pack numeric(14, 3),
  rate numeric(14, 4),
  amount numeric(14, 2),
  product_id uuid references public.products (id) on delete set null,
  product_name text,
  match_method text,
  match_score numeric(6, 3),
  requested_cases integer,
  skip_reason text,
  suggestions jsonb not null default '[]'::jsonb,
  constraint po_lines_line_no_check check (line_no >= 1),
  constraint po_lines_cases_check check (requested_cases is null or requested_cases >= 1)
);

create unique index if not exists po_lines_document_line_key
  on public.po_lines (document_id, line_no);

create table if not exists public.po_flags (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.po_documents (id) on delete cascade,
  line_id uuid references public.po_lines (id) on delete cascade,
  rule_code text not null,
  severity text not null,
  message text not null,
  constraint po_flags_severity_check check (severity in ('blocking', 'warning'))
);

create index if not exists po_flags_document_idx on public.po_flags (document_id);

create table if not exists public.po_buyer_aliases (
  id uuid primary key default gen_random_uuid(),
  alias_kind text not null,
  alias_value text not null,
  shop_id uuid not null references public.shops (id) on delete cascade,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default pg_catalog.now(),
  constraint po_buyer_aliases_kind_check check (alias_kind in ('gstin', 'email', 'name')),
  constraint po_buyer_aliases_value_key unique (alias_kind, alias_value)
);

create table if not exists public.po_item_aliases (
  id uuid primary key default gen_random_uuid(),
  buyer_key text not null,
  buyer_item_code text not null,
  product_id uuid not null references public.products (id) on delete cascade,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default pg_catalog.now(),
  constraint po_item_aliases_key unique (buyer_key, buyer_item_code)
);

alter table public.po_documents enable row level security;
alter table public.po_email_links enable row level security;
alter table public.po_lines enable row level security;
alter table public.po_flags enable row level security;
alter table public.po_buyer_aliases enable row level security;
alter table public.po_item_aliases enable row level security;

revoke all on public.po_documents from public, anon, authenticated;
revoke all on public.po_email_links from public, anon, authenticated;
revoke all on public.po_lines from public, anon, authenticated;
revoke all on public.po_flags from public, anon, authenticated;
revoke all on public.po_buyer_aliases from public, anon, authenticated;
revoke all on public.po_item_aliases from public, anon, authenticated;

drop trigger if exists po_documents_set_updated_at on public.po_documents;
create trigger po_documents_set_updated_at
  before update on public.po_documents
  for each row execute function app_private.set_updated_at();

create or replace function public.assert_po_intake_review()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  if not app_private.has_permission('po_intake.review') then
    raise exception 'Not allowed to review purchase orders' using errcode = '42501';
  end if;
end;
$$;

-- Catalogue used by the Edge Function after Gemini returns a PO.
create or replace function public.get_po_match_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  return jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'sku', p.sku,
          'name', p.name,
          'billed_units_per_case', p.billed_units_per_case
        )
        order by p.name
      )
      from public.products p
      where p.is_active
    ), '[]'::jsonb),
    'shops', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'email', s.email,
          'gstin', tax.gstin
        )
        order by s.name
      )
      from public.shops s
      left join lateral (
        select t.gstin
        from public.shop_tax_identities t
        where t.shop_id = s.id
          and t.gstin is not null
        order by case when t.status = 'verified' then 0 else 1 end, t.effective_from desc
        limit 1
      ) tax on true
      where s.is_active
    ), '[]'::jsonb),
    'buyer_aliases', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'alias_kind', a.alias_kind,
          'alias_value', a.alias_value,
          'shop_id', a.shop_id
        )
      )
      from public.po_buyer_aliases a
    ), '[]'::jsonb),
    'item_aliases', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'buyer_key', a.buyer_key,
          'buyer_item_code', a.buyer_item_code,
          'product_id', a.product_id
        )
      )
      from public.po_item_aliases a
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.begin_po_capture(
  p_sha256 text,
  p_storage_path text,
  p_mime_type text,
  p_filename text,
  p_byte_size integer,
  p_gmail_message_id text,
  p_gmail_attachment_id text,
  p_gmail_thread_id text,
  p_sender_email text,
  p_subject text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.po_documents;
  created public.po_documents;
begin
  perform public.assert_email_inbox_read();

  select * into existing
  from public.po_documents
  where sha256 = p_sha256;

  if found then
    insert into public.po_email_links (document_id, gmail_message_id, gmail_attachment_id)
    values (existing.id, p_gmail_message_id, p_gmail_attachment_id)
    on conflict do nothing;
    return jsonb_build_object('id', existing.id, 'status', existing.status, 'duplicate', true);
  end if;

  insert into public.po_documents (
    sha256, storage_path, mime_type, filename, byte_size,
    gmail_message_id, gmail_attachment_id, gmail_thread_id,
    sender_email, subject, created_by, status
  ) values (
    p_sha256, p_storage_path, p_mime_type, p_filename, p_byte_size,
    p_gmail_message_id, p_gmail_attachment_id, nullif(btrim(coalesce(p_gmail_thread_id, '')), ''),
    nullif(btrim(coalesce(p_sender_email, '')), ''),
    nullif(btrim(coalesce(p_subject, '')), ''),
    auth.uid(),
    'extracting'
  )
  returning * into created;

  insert into public.po_email_links (document_id, gmail_message_id, gmail_attachment_id)
  values (created.id, p_gmail_message_id, p_gmail_attachment_id);

  return jsonb_build_object('id', created.id, 'status', created.status, 'duplicate', false);
end;
$$;

create or replace function public.complete_po_extraction(
  p_document_id uuid,
  p_status text,
  p_model text,
  p_extraction jsonb,
  p_header jsonb,
  p_lines jsonb,
  p_flags jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.po_documents;
begin
  perform public.assert_email_inbox_read();

  select * into doc from public.po_documents where id = p_document_id for update;
  if not found then
    raise exception 'Purchase order was not found' using errcode = 'P0002';
  end if;
  if doc.status = 'converted' then
    raise exception 'This purchase order was already converted' using errcode = '23514';
  end if;
  if p_status not in ('extracted', 'not_po', 'unreadable', 'failed') then
    raise exception 'Extraction status is invalid' using errcode = '23514';
  end if;

  delete from public.po_flags where document_id = p_document_id;
  delete from public.po_lines where document_id = p_document_id;

  update public.po_documents
  set
    status = p_status,
    model = p_model,
    extraction_json = p_extraction,
    is_purchase_order = coalesce((p_header ->> 'is_purchase_order')::boolean, false),
    legibility = p_header ->> 'legibility',
    po_number = nullif(btrim(coalesce(p_header ->> 'po_number', '')), ''),
    po_date = nullif(btrim(coalesce(p_header ->> 'po_date', '')), ''),
    delivery_date = nullif(btrim(coalesce(p_header ->> 'delivery_date', '')), ''),
    expiry_date = nullif(btrim(coalesce(p_header ->> 'expiry_date', '')), ''),
    buyer_name = nullif(btrim(coalesce(p_header ->> 'buyer_name', '')), ''),
    buyer_gstin = nullif(btrim(coalesce(p_header ->> 'buyer_gstin', '')), ''),
    buyer_email = nullif(btrim(coalesce(p_header ->> 'buyer_email', '')), ''),
    shipping_address = nullif(btrim(coalesce(p_header ->> 'shipping_address', '')), ''),
    supplier_gstin = nullif(btrim(coalesce(p_header ->> 'supplier_gstin', '')), ''),
    grand_total = nullif(p_header ->> 'grand_total', '')::numeric,
    shop_id = nullif(p_header ->> 'shop_id', '')::uuid,
    shop_match_method = nullif(p_header ->> 'shop_match_method', ''),
    rejection_reason = nullif(p_header ->> 'rejection_reason', ''),
    version = version + 1
  where id = p_document_id;

  insert into public.po_lines (
    document_id, line_no, buyer_item_code, ean, hsn, description, quantity, uom_raw,
    units_per_pack, rate, amount, product_id, product_name, match_method, match_score,
    requested_cases, suggestions
  )
  select
    p_document_id,
    coalesce((line ->> 'line_no')::integer, ordinality::integer),
    nullif(line ->> 'buyer_item_code', ''),
    nullif(line ->> 'ean', ''),
    nullif(line ->> 'hsn', ''),
    coalesce(nullif(btrim(line ->> 'description'), ''), 'Untitled line'),
    nullif(line ->> 'quantity', '')::numeric,
    nullif(line ->> 'uom_raw', ''),
    nullif(line ->> 'units_per_pack', '')::numeric,
    nullif(line ->> 'rate', '')::numeric,
    nullif(line ->> 'amount', '')::numeric,
    nullif(line ->> 'product_id', '')::uuid,
    nullif(line ->> 'product_name', ''),
    nullif(line ->> 'match_method', ''),
    nullif(line ->> 'match_score', '')::numeric,
    nullif(line ->> 'requested_cases', '')::integer,
    coalesce(line -> 'suggestions', '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as t(line, ordinality);

  insert into public.po_flags (document_id, line_id, rule_code, severity, message)
  select
    p_document_id,
    lines.id,
    flag ->> 'rule_code',
    flag ->> 'severity',
    flag ->> 'message'
  from jsonb_array_elements(coalesce(p_flags, '[]'::jsonb)) flag
  left join public.po_lines lines
    on lines.document_id = p_document_id
   and lines.line_no = nullif(flag ->> 'line_no', '')::integer;

  return public.get_po_document(p_document_id);
end;
$$;

create or replace function public.fail_po_extraction(p_document_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  update public.po_documents
  set status = 'failed',
      rejection_reason = left(coalesce(p_reason, 'Extraction failed'), 300),
      version = version + 1
  where id = p_document_id
    and status <> 'converted';
end;
$$;

create or replace function public.get_po_queue(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  return coalesce((
    select jsonb_agg(row_data order by created_at desc)
    from (
      select
        d.created_at,
        jsonb_build_object(
          'id', d.id,
          'filename', d.filename,
          'status', d.status,
          'buyer_name', d.buyer_name,
          'shop_id', d.shop_id,
          'shop_name', s.name,
          'po_number', d.po_number,
          'po_date', d.po_date,
          'delivery_date', d.delivery_date,
          'grand_total', d.grand_total,
          'line_count', (select count(*) from public.po_lines l where l.document_id = d.id),
          'matched_count', (
            select count(*) from public.po_lines l
            where l.document_id = d.id and l.product_id is not null and l.skip_reason is null
          ),
          'flag_count', (select count(*) from public.po_flags f where f.document_id = d.id),
          'order_id', d.order_id,
          'gmail_message_id', d.gmail_message_id,
          'created_at', d.created_at
        ) as row_data
      from public.po_documents d
      left join public.shops s on s.id = d.shop_id
      where
        case
          when coalesce(p_status, 'open') = 'all' then true
          when p_status = 'converted' then d.status = 'converted'
          when p_status = 'rejected' then d.status in ('rejected', 'not_po', 'unreadable', 'failed')
          else d.status in ('extracting', 'extracted')
        end
    ) q
  ), '[]'::jsonb);
end;
$$;

create or replace function public.list_po_documents_for_message(p_message_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'status', d.status,
        'filename', d.filename,
        'gmail_attachment_id', l.gmail_attachment_id,
        'po_number', d.po_number,
        'order_id', d.order_id
      )
      order by d.created_at
    )
    from public.po_email_links l
    join public.po_documents d on d.id = l.document_id
    where l.gmail_message_id = p_message_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.get_po_document(p_document_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  doc public.po_documents;
begin
  perform public.assert_email_inbox_read();
  select * into doc from public.po_documents where id = p_document_id;
  if not found then
    raise exception 'Purchase order was not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'document', jsonb_build_object(
      'id', doc.id,
      'filename', doc.filename,
      'mime_type', doc.mime_type,
      'storage_path', doc.storage_path,
      'status', doc.status,
      'rejection_reason', doc.rejection_reason,
      'is_purchase_order', doc.is_purchase_order,
      'legibility', doc.legibility,
      'po_number', doc.po_number,
      'po_date', doc.po_date,
      'delivery_date', doc.delivery_date,
      'expiry_date', doc.expiry_date,
      'buyer_name', doc.buyer_name,
      'buyer_gstin', doc.buyer_gstin,
      'buyer_email', doc.buyer_email,
      'shipping_address', doc.shipping_address,
      'supplier_gstin', doc.supplier_gstin,
      'grand_total', doc.grand_total,
      'shop_id', doc.shop_id,
      'shop_match_method', doc.shop_match_method,
      'gmail_message_id', doc.gmail_message_id,
      'order_id', doc.order_id,
      'version', doc.version,
      'created_at', doc.created_at
    ),
    'lines', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'line_no', l.line_no,
          'buyer_item_code', l.buyer_item_code,
          'ean', l.ean,
          'hsn', l.hsn,
          'description', l.description,
          'quantity', l.quantity,
          'uom_raw', l.uom_raw,
          'units_per_pack', l.units_per_pack,
          'rate', l.rate,
          'amount', l.amount,
          'product_id', l.product_id,
          'product_name', l.product_name,
          'match_method', l.match_method,
          'match_score', l.match_score,
          'requested_cases', l.requested_cases,
          'skip_reason', l.skip_reason,
          'suggestions', l.suggestions
        )
        order by l.line_no
      )
      from public.po_lines l
      where l.document_id = doc.id
    ), '[]'::jsonb),
    'flags', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'line_id', f.line_id,
          'rule_code', f.rule_code,
          'severity', f.severity,
          'message', f.message
        )
        order by f.severity, f.rule_code
      )
      from public.po_flags f
      where f.document_id = doc.id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.update_po_review(
  p_document_id uuid,
  p_expected_version integer,
  p_header jsonb,
  p_lines jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.po_documents;
  line jsonb;
begin
  perform public.assert_po_intake_review();
  select * into doc from public.po_documents where id = p_document_id for update;
  if not found then
    raise exception 'Purchase order was not found' using errcode = 'P0002';
  end if;
  if doc.version <> p_expected_version then
    raise exception 'This purchase order changed. Reload and try again.' using errcode = '40001';
  end if;
  if doc.status not in ('extracted', 'failed', 'unreadable', 'not_po') then
    raise exception 'This purchase order cannot be edited' using errcode = '23514';
  end if;

  update public.po_documents
  set
    po_number = nullif(btrim(coalesce(p_header ->> 'po_number', doc.po_number, '')), ''),
    po_date = nullif(btrim(coalesce(p_header ->> 'po_date', doc.po_date, '')), ''),
    delivery_date = nullif(btrim(coalesce(p_header ->> 'delivery_date', doc.delivery_date, '')), ''),
    expiry_date = nullif(btrim(coalesce(p_header ->> 'expiry_date', doc.expiry_date, '')), ''),
    shop_id = coalesce(nullif(p_header ->> 'shop_id', '')::uuid, doc.shop_id),
    shop_match_method = case
      when nullif(p_header ->> 'shop_id', '') is not null then 'reviewer'
      else doc.shop_match_method
    end,
    status = 'extracted',
    reviewed_by = auth.uid(),
    version = version + 1
  where id = p_document_id;

  for line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb))
  loop
    update public.po_lines
    set
      product_id = nullif(line ->> 'product_id', '')::uuid,
      product_name = coalesce(
        (select p.name from public.products p where p.id = nullif(line ->> 'product_id', '')::uuid),
        product_name
      ),
      requested_cases = nullif(line ->> 'requested_cases', '')::integer,
      skip_reason = nullif(btrim(coalesce(line ->> 'skip_reason', '')), ''),
      match_method = case
        when nullif(line ->> 'product_id', '') is not null then 'reviewer'
        else match_method
      end
    where id = (line ->> 'id')::uuid
      and document_id = p_document_id;
  end loop;

  -- Remember confirmed buyer and item matches for the next PO from the same buyer.
  if nullif(p_header ->> 'shop_id', '') is not null then
    insert into public.po_buyer_aliases (alias_kind, alias_value, shop_id, created_by)
    select 'gstin', upper(btrim(doc.buyer_gstin)), (p_header ->> 'shop_id')::uuid, auth.uid()
    where doc.buyer_gstin is not null and btrim(doc.buyer_gstin) <> ''
    on conflict (alias_kind, alias_value) do update
      set shop_id = excluded.shop_id;
  end if;

  insert into public.po_item_aliases (buyer_key, buyer_item_code, product_id, created_by)
  select
    coalesce(nullif(upper(btrim(coalesce(doc.buyer_gstin, ''))), ''), 'shop:' || coalesce(p_header ->> 'shop_id', doc.shop_id::text, 'unknown')),
    upper(btrim(l.buyer_item_code)),
    l.product_id,
    auth.uid()
  from public.po_lines l
  where l.document_id = p_document_id
    and l.product_id is not null
    and l.buyer_item_code is not null
    and btrim(l.buyer_item_code) <> ''
    and l.skip_reason is null
  on conflict (buyer_key, buyer_item_code) do update
    set product_id = excluded.product_id;

  -- Flags follow the saved review so the queue no longer shows matches the reviewer already fixed.
  delete from public.po_flags where document_id = p_document_id;

  insert into public.po_flags (document_id, line_id, rule_code, severity, message)
  select p_document_id, null, 'shop_unmatched', 'blocking', 'Match the buyer to a shop before creating an order.'
  where (select shop_id from public.po_documents where id = p_document_id) is null;

  insert into public.po_flags (document_id, line_id, rule_code, severity, message)
  select
    p_document_id,
    l.id,
    'product_unmatched',
    'blocking',
    'Match "' || l.description || '" to a Sherlys product, or mark it not ours.'
  from public.po_lines l
  where l.document_id = p_document_id
    and l.skip_reason is null
    and l.product_id is null;

  insert into public.po_flags (document_id, line_id, rule_code, severity, message)
  select
    p_document_id,
    l.id,
    'cases_unclear',
    'blocking',
    'Enter whole cases for this line.'
  from public.po_lines l
  where l.document_id = p_document_id
    and l.skip_reason is null
    and l.product_id is not null
    and (l.requested_cases is null or l.requested_cases < 1);

  insert into public.po_flags (document_id, line_id, rule_code, severity, message)
  select p_document_id, null, 'supplier_gstin', 'blocking', 'The supplier GSTIN on this PO is not Sherlys.'
  where (select supplier_gstin from public.po_documents where id = p_document_id) is not null
    and (select supplier_gstin from public.po_documents where id = p_document_id) <> '32ADUPT5554F1Z4';

  return public.get_po_document(p_document_id);
end;
$$;

create or replace function public.create_order_from_po(
  p_document_id uuid,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc public.po_documents;
  unmatched integer;
  missing_cases integer;
  order_lines jsonb;
  created jsonb;
  notes text;
  reference text;
begin
  perform public.assert_po_intake_review();
  perform app_private.assert_permission('orders.capture');

  select * into doc from public.po_documents where id = p_document_id for update;
  if not found then
    raise exception 'Purchase order was not found' using errcode = 'P0002';
  end if;
  if doc.version <> p_expected_version then
    raise exception 'This purchase order changed. Reload and try again.' using errcode = '40001';
  end if;
  if doc.status = 'converted' and doc.order_id is not null then
    return public.get_order(doc.order_id);
  end if;
  if doc.status <> 'extracted' then
    raise exception 'Review the extracted purchase order before creating an order' using errcode = '23514';
  end if;
  if doc.shop_id is null then
    raise exception 'Match the buyer to a shop before creating an order' using errcode = '23514';
  end if;

  select count(*) into unmatched
  from public.po_lines
  where document_id = p_document_id
    and skip_reason is null
    and product_id is null;
  if unmatched > 0 then
    raise exception 'Match every line to a product, or mark it not ours' using errcode = '23514';
  end if;

  select count(*) into missing_cases
  from public.po_lines
  where document_id = p_document_id
    and skip_reason is null
    and (requested_cases is null or requested_cases < 1);
  if missing_cases > 0 then
    raise exception 'Enter whole cases for every matched line' using errcode = '23514';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', product_id,
    'requested_cases', requested_cases
  ) order by line_no), '[]'::jsonb)
  into order_lines
  from public.po_lines
  where document_id = p_document_id
    and skip_reason is null;

  if jsonb_array_length(order_lines) = 0 then
    raise exception 'Keep at least one product line' using errcode = '23514';
  end if;

  reference := left(coalesce(nullif(btrim(doc.po_number), ''), doc.filename), 80);
  notes := left(
    concat_ws(
      ' ',
      'From email PO',
      coalesce(doc.po_number, doc.filename),
      case when doc.delivery_date is not null then 'Delivery ' || doc.delivery_date else null end
    ),
    500
  );

  created := public.create_order(
    doc.shop_id,
    null,
    'accounts',
    reference,
    notes,
    order_lines,
    'po-' || replace(doc.id::text, '-', '')
  );

  update public.po_documents
  set status = 'converted',
      order_id = (created -> 'order' ->> 'id')::uuid,
      reviewed_by = auth.uid(),
      version = version + 1
  where id = p_document_id;

  return created;
end;
$$;

create or replace function public.reject_po_document(p_document_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_po_intake_review();
  update public.po_documents
  set status = 'rejected',
      rejection_reason = left(coalesce(nullif(btrim(p_reason), ''), 'Rejected'), 300),
      reviewed_by = auth.uid(),
      version = version + 1
  where id = p_document_id
    and status <> 'converted';
  if not found then
    raise exception 'This purchase order cannot be rejected' using errcode = '23514';
  end if;
  return public.get_po_document(p_document_id);
end;
$$;

revoke all on function public.assert_po_intake_review() from public, anon, service_role;
revoke all on function public.get_po_match_catalog() from public, anon, service_role;
revoke all on function public.begin_po_capture(text, text, text, text, integer, text, text, text, text, text) from public, anon, service_role;
revoke all on function public.complete_po_extraction(uuid, text, text, jsonb, jsonb, jsonb, jsonb) from public, anon, service_role;
revoke all on function public.fail_po_extraction(uuid, text) from public, anon, service_role;
revoke all on function public.get_po_queue(text) from public, anon, service_role;
revoke all on function public.list_po_documents_for_message(text) from public, anon, service_role;
revoke all on function public.get_po_document(uuid) from public, anon, service_role;
revoke all on function public.update_po_review(uuid, integer, jsonb, jsonb) from public, anon, service_role;
revoke all on function public.create_order_from_po(uuid, integer) from public, anon, service_role;
revoke all on function public.reject_po_document(uuid, text) from public, anon, service_role;

grant execute on function public.assert_po_intake_review() to authenticated;
grant execute on function public.get_po_match_catalog() to authenticated;
grant execute on function public.begin_po_capture(text, text, text, text, integer, text, text, text, text, text) to authenticated;
grant execute on function public.complete_po_extraction(uuid, text, text, jsonb, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.fail_po_extraction(uuid, text) to authenticated;
grant execute on function public.get_po_queue(text) to authenticated;
grant execute on function public.list_po_documents_for_message(text) to authenticated;
grant execute on function public.get_po_document(uuid) to authenticated;
grant execute on function public.update_po_review(uuid, integer, jsonb, jsonb) to authenticated;
grant execute on function public.create_order_from_po(uuid, integer) to authenticated;
grant execute on function public.reject_po_document(uuid, text) to authenticated;

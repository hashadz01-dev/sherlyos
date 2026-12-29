-- One screen to fill in HSN codes, GST rates, and shop states for many rows at once.
-- Every value still goes through the existing prepare, submit, and verify procedures,
-- so versions, events, and the Accounts/Admin split stay as they were. No rate is seeded.

-- Admin approves what Accounts prepares. Also granted by 20261227090000; repeated so
-- this file works on its own.
insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'statutory.config.verify'
where roles.code = 'admin'
on conflict do nothing;

-- Roles that may already open an invoice note with its prices (Office Manager, through
-- operations.monitor) may also see its GST. Drivers still cannot.
do $patch$
declare
  target record;
  definition text;
  patched text;
begin
  for target in
    select pg_proc.oid, pg_proc.proname
    from pg_proc
    join pg_namespace on pg_namespace.oid = pg_proc.pronamespace
    where pg_namespace.nspname = 'public'
      and pg_proc.proname in (
        'preview_invoice_tax', 'get_invoice_tax_preview', 'get_tally_invoice_reference'
      )
  loop
    definition := pg_get_functiondef(target.oid);
    if definition like '%if not app_private.can_view_invoice_note() then%' then
      continue;
    end if;
    patched := regexp_replace(
      definition,
      'if not \(\s*app_private\.has_permission\(''invoice_notes\.prepare''\)\s*or app_private\.has_permission\(''invoices\.review''\)\s*\) then',
      'if not app_private.can_view_invoice_note() then'
    );
    if patched = definition then
      raise exception 'permission check not found in %', target.proname;
    end if;
    execute patched;
  end loop;
end;
$patch$;

-- Approves one submitted record. The record it replaces ends the day before, or is
-- superseded when the new one covers its whole period.
create or replace function app_private.approve_gst_record(p_kind text, p_id uuid, p_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  table_name text;
  same_subject text;
begin
  if not app_private.can_verify_statutory_config() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  case p_kind
    when 'hsn' then
      table_name := 'product_hsn_classifications';
      same_subject := 'old.product_id = new.product_id';
    when 'rate' then
      table_name := 'tax_rate_schedules';
      same_subject := 'old.hsn_sac_code = new.hsn_sac_code and old.treatment = new.treatment';
    when 'policy' then
      table_name := 'statutory_policies';
      same_subject := 'old.policy_kind = new.policy_kind';
    when 'shop' then
      table_name := 'shop_tax_identities';
      same_subject := 'old.shop_id = new.shop_id';
  end case;

  perform set_config('app.statutory_write', 'on', true);
  execute format(
    'update public.%1$I old
     set effective_to = case when old.effective_from < new.effective_from
           then new.effective_from - 1 else old.effective_to end,
         status = case when old.effective_from < new.effective_from
           then old.status else ''superseded'' end,
         version = case when old.effective_from < new.effective_from
           then old.version else old.version + 1 end,
         superseded_at = case when old.effective_from < new.effective_from
           then null else clock_timestamp() end,
         superseded_by = case when old.effective_from < new.effective_from
           then null else auth.uid() end
     from public.%1$I new
     where new.id = $1 and old.id <> new.id and old.status = ''verified''
       and old.ownership_code = new.ownership_code and %2$s
       and (old.effective_to is null or old.effective_to >= new.effective_from)',
    table_name, same_subject
  ) using p_id;

  case p_kind
    when 'hsn' then perform public.verify_product_hsn_classification(p_id, p_version);
    when 'rate' then perform public.verify_tax_rate_schedule(p_id, p_version);
    when 'policy' then perform public.verify_statutory_policy(p_id, p_version);
    when 'shop' then perform public.verify_shop_tax_identity(p_id, p_version);
  end case;
end;
$$;

create or replace function app_private.gst_shop_state_name(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select names.name
  from (values
    ('01', 'Jammu and Kashmir'), ('02', 'Himachal Pradesh'), ('03', 'Punjab'),
    ('04', 'Chandigarh'), ('05', 'Uttarakhand'), ('06', 'Haryana'), ('07', 'Delhi'),
    ('08', 'Rajasthan'), ('09', 'Uttar Pradesh'), ('10', 'Bihar'), ('11', 'Sikkim'),
    ('12', 'Arunachal Pradesh'), ('13', 'Nagaland'), ('14', 'Manipur'), ('15', 'Mizoram'),
    ('16', 'Tripura'), ('17', 'Meghalaya'), ('18', 'Assam'), ('19', 'West Bengal'),
    ('20', 'Jharkhand'), ('21', 'Odisha'), ('22', 'Chhattisgarh'), ('23', 'Madhya Pradesh'),
    ('24', 'Gujarat'), ('26', 'Dadra and Nagar Haveli and Daman and Diu'),
    ('27', 'Maharashtra'), ('29', 'Karnataka'), ('30', 'Goa'), ('31', 'Lakshadweep'),
    ('32', 'Kerala'), ('33', 'Tamil Nadu'), ('34', 'Puducherry'),
    ('35', 'Andaman and Nicobar Islands'), ('36', 'Telangana'), ('37', 'Andhra Pradesh'),
    ('38', 'Ladakh')
  ) names (code, name)
  where names.code = p_code;
$$;

-- Everything the GST setup screen shows, without the 100-row cap of the older lists.
create or replace function public.get_gst_setup()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.can_read_statutory_config() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'business_code', app_private.registered_operating_ownership_code(),
    'seller_ready', exists (
      select 1 from public.statutory_seller_identities seller
      where seller.status = 'verified' and seller.gstin is not null
        and seller.state_code is not null
    ),
    'pricing', (
      select jsonb_build_object(
        'value', policy.payload ->> 'pricing',
        'status', case when policy.status = 'verified' then 'approved' else 'waiting' end
      )
      from public.statutory_policies policy
      where policy.policy_kind = 'tax_inclusive_exclusive'
        and policy.status in ('draft', 'submitted', 'verified')
      order by (policy.status <> 'verified') desc, policy.effective_from desc
      limit 1
    ),
    'waiting', (
      select count(*) from (
        select id from public.product_hsn_classifications where status = 'submitted'
        union all select id from public.tax_rate_schedules
          where status = 'submitted' and hsn_sac_code is not null
        union all select id from public.shop_tax_identities where status = 'submitted'
        union all select id from public.statutory_policies
          where status = 'submitted' and policy_kind in (
            'tax_inclusive_exclusive', 'place_of_supply', 'gst_component', 'rounding')
      ) pending
    ),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', products.id, 'sku', products.sku, 'name', products.name,
        'hsn', hsn.hsn_sac_code, 'gst_rate', rate.percent,
        'status', case
          when hsn.id is null or rate.id is null then 'missing'
          when hsn.status = 'verified' and rate.status = 'verified' then 'approved'
          else 'waiting' end
      ) order by products.name, products.id)
      from public.products
      left join lateral (
        select * from public.product_hsn_classifications item
        where item.product_id = products.id
          and item.status in ('draft', 'submitted', 'verified')
        order by (item.status <> 'verified') desc, item.effective_from desc limit 1
      ) hsn on true
      left join lateral (
        select item.id, item.status, item.cgst_rate + item.sgst_rate as percent
        from public.tax_rate_schedules item
        where item.hsn_sac_code = hsn.hsn_sac_code and item.treatment = 'intra_state'
          and item.status in ('draft', 'submitted', 'verified')
        order by (item.status <> 'verified') desc, item.effective_from desc limit 1
      ) rate on true
      where products.is_active
    ), '[]'::jsonb),
    'shops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', shops.id, 'name', shops.name,
        'address', coalesce(tax.billing_address, shops.address),
        'state_code', tax.state_code, 'gstin', tax.gstin,
        'status', case
          when tax.state_code is null then 'missing'
          when tax.status = 'verified' then 'approved'
          else 'waiting' end
      ) order by shops.name, shops.id)
      from public.shops
      left join lateral (
        select * from public.shop_tax_identities item
        where item.shop_id = shops.id
          and item.status in ('draft', 'submitted', 'verified')
        order by (item.status <> 'verified') desc, item.effective_from desc limit 1
      ) tax on true
      where shops.is_active
    ), '[]'::jsonb)
  );
end;
$$;

-- Saves many rows in one transaction and sends them for approval. A caller who may
-- approve has them approved at once.
create or replace function public.save_gst_setup(
  p_effective_from date,
  p_prices_include_gst boolean default null,
  p_products jsonb default '[]'::jsonb,
  p_shops jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  approver boolean := app_private.can_verify_statutory_config();
  entry record;
  part record;
  open_id uuid;
  open_version integer;
  open_code text;
  saved jsonb;
  clash text;
begin
  if not app_private.can_prepare_statutory_config() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if app_private.registered_operating_ownership_code() is null then
    raise exception 'save the business code and seller details first' using errcode = '23514';
  end if;
  if p_effective_from is null then
    raise exception 'enter the date these details apply from' using errcode = '23514';
  end if;

  create temp table if not exists gst_setup_products (
    product_id uuid, hsn text, rate numeric
  ) on commit drop;
  truncate pg_temp.gst_setup_products;
  insert into pg_temp.gst_setup_products
  select (item ->> 'product_id')::uuid, btrim(item ->> 'hsn'), (item ->> 'gst_rate')::numeric
  from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) item;

  select coalesce(products.name, 'a product') into clash
  from pg_temp.gst_setup_products input
  left join public.products on products.id = input.product_id
  where input.hsn is null or input.hsn !~ '^[0-9]{4,8}$'
    or input.rate is null or input.rate < 0 or input.rate > 100
  limit 1;
  if clash is not null then
    raise exception 'check the HSN code (4 to 8 digits) and GST rate of %', clash
      using errcode = '23514';
  end if;

  -- GST is looked up by HSN code, so one code can carry only one rate.
  select input.hsn into clash
  from pg_temp.gst_setup_products input
  group by input.hsn having count(distinct input.rate) > 1
  limit 1;
  if clash is not null then
    raise exception 'HSN % has two different GST rates in this list. One HSN code can have one rate', clash
      using errcode = '23514';
  end if;
  select format('HSN %s is already used at another GST rate by %s. Change both products together',
    input.hsn, products.name) into clash
  from (select distinct hsn, rate from pg_temp.gst_setup_products) input
  join lateral (
    select item.cgst_rate + item.sgst_rate as percent from public.tax_rate_schedules item
    where item.hsn_sac_code = input.hsn and item.treatment = 'intra_state'
      and item.status in ('draft', 'submitted', 'verified')
    order by (item.status <> 'verified') desc, item.effective_from desc limit 1
  ) current_rate on current_rate.percent is distinct from input.rate
  join public.product_hsn_classifications other
    on other.hsn_sac_code = input.hsn and other.status in ('draft', 'submitted', 'verified')
    and (other.effective_to is null or other.effective_to >= p_effective_from)
  join public.products on products.id = other.product_id and products.is_active
  where not exists (
    select 1 from pg_temp.gst_setup_products listed where listed.product_id = other.product_id
  )
  limit 1;
  if clash is not null then
    raise exception '%', clash using errcode = '23514';
  end if;

  for entry in select * from pg_temp.gst_setup_products loop
    if exists (
      select 1 from public.product_hsn_classifications item
      where item.product_id = entry.product_id and item.status = 'verified'
        and item.hsn_sac_code = entry.hsn and item.effective_from <= p_effective_from
        and item.effective_to is null
    ) and not exists (
      select 1 from public.product_hsn_classifications item
      where item.product_id = entry.product_id and item.status in ('draft', 'submitted')
    ) then
      continue;
    end if;
    select item.id, item.version into open_id, open_version
    from public.product_hsn_classifications item
    where item.product_id = entry.product_id and item.status in ('draft', 'submitted');
    saved := public.upsert_product_hsn_classification(
      p_product_id => entry.product_id, p_classification_kind => 'hsn',
      p_hsn_sac_code => entry.hsn, p_effective_from => p_effective_from,
      p_expected_version => coalesce(open_version, 1), p_id => open_id
    );
    saved := public.submit_product_hsn_classification(
      (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
    if approver then
      perform app_private.approve_gst_record(
        'hsn', (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
    end if;
  end loop;

  -- Same state: half CGST, half SGST. Another state: the whole rate as IGST.
  for entry in
    select distinct input.hsn, input.rate, kind.treatment
    from pg_temp.gst_setup_products input
    cross join (values ('intra_state'), ('inter_state')) kind (treatment)
  loop
    if exists (
      select 1 from public.tax_rate_schedules item
      where item.hsn_sac_code = entry.hsn and item.treatment = entry.treatment
        and item.status = 'verified' and item.effective_from <= p_effective_from
        and item.effective_to is null
        and case when entry.treatment = 'intra_state'
          then item.cgst_rate = entry.rate / 2 and item.sgst_rate = entry.rate / 2
          else item.igst_rate = entry.rate end
    ) and not exists (
      select 1 from public.tax_rate_schedules item
      where item.hsn_sac_code = entry.hsn and item.treatment = entry.treatment
        and item.status in ('draft', 'submitted')
    ) then
      continue;
    end if;
    select item.id, item.version, item.schedule_code into open_id, open_version, open_code
    from public.tax_rate_schedules item
    where item.hsn_sac_code = entry.hsn and item.treatment = entry.treatment
      and item.status in ('draft', 'submitted')
    order by item.created_at desc limit 1;
    saved := public.upsert_tax_rate_schedule(
      p_schedule_code => coalesce(open_code, format('GST-%s-%s', entry.hsn,
        case entry.treatment when 'intra_state' then 'LOCAL' else 'INTERSTATE' end)),
      p_treatment => entry.treatment, p_effective_from => p_effective_from,
      p_expected_version => coalesce(open_version, 1), p_hsn_sac_code => entry.hsn,
      p_cgst_rate => case entry.treatment when 'intra_state' then entry.rate / 2 end,
      p_sgst_rate => case entry.treatment when 'intra_state' then entry.rate / 2 end,
      p_igst_rate => case entry.treatment when 'inter_state' then entry.rate end,
      p_id => open_id
    );
    saved := public.submit_tax_rate_schedule(
      (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
    if approver then
      perform app_private.approve_gst_record(
        'rate', (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
    end if;
  end loop;

  -- Only the price answer is a choice. The GST calculation accepts a single value for
  -- each of the other three.
  if p_prices_include_gst is not null then
    for part in
      select * from (values
        ('tax_inclusive_exclusive', jsonb_build_object(
          'pricing', case when p_prices_include_gst then 'inclusive' else 'exclusive' end)),
        ('place_of_supply', '{"basis":"billing_state"}'::jsonb),
        ('gst_component', '{"intra_state":"cgst_sgst","inter_state":"igst"}'::jsonb),
        ('rounding', '{"mode":"nearest_half_up","increment":0.01}'::jsonb)
      ) policy (kind, payload)
    loop
      if exists (
        select 1 from public.statutory_policies item
        where item.policy_kind = part.kind and item.status = 'verified'
          and item.payload @> part.payload and item.effective_from <= p_effective_from
          and item.effective_to is null
      ) and not exists (
        select 1 from public.statutory_policies item
        where item.policy_kind = part.kind and item.status in ('draft', 'submitted')
      ) then
        continue;
      end if;
      select item.id, item.version into open_id, open_version
      from public.statutory_policies item
      where item.policy_kind = part.kind and item.status in ('draft', 'submitted');
      saved := public.upsert_statutory_policy(
        p_policy_kind => part.kind, p_payload => part.payload,
        p_effective_from => p_effective_from,
        p_expected_version => coalesce(open_version, 1), p_id => open_id
      );
      saved := public.submit_statutory_policy(
        (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
      if approver then
        perform app_private.approve_gst_record(
          'policy', (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
      end if;
    end loop;
  end if;

  for entry in
    select shops.id, shops.name,
      nullif(btrim(item ->> 'state_code'), '') as state_code,
      upper(nullif(btrim(item ->> 'gstin'), '')) as gstin,
      coalesce(nullif(btrim(item ->> 'address'), ''), shops.address) as address
    from jsonb_array_elements(coalesce(p_shops, '[]'::jsonb)) item
    join public.shops on shops.id = (item ->> 'shop_id')::uuid
  loop
    if app_private.gst_shop_state_name(entry.state_code) is null then
      raise exception 'choose the state of %', entry.name using errcode = '23514';
    end if;
    if entry.gstin is not null and left(entry.gstin, 2) <> entry.state_code then
      raise exception 'the GSTIN of % belongs to another state', entry.name using errcode = '23514';
    end if;
    if entry.address is null then
      raise exception 'enter the address of %', entry.name using errcode = '23514';
    end if;
    select item.id, item.version into open_id, open_version
    from public.shop_tax_identities item
    where item.shop_id = entry.id and item.status in ('draft', 'submitted');
    select item.billing_name, item.registration_status into part
    from public.shop_tax_identities item
    where item.shop_id = entry.id and item.status in ('draft', 'submitted', 'verified')
    order by (item.status <> 'verified') desc, item.effective_from desc limit 1;
    saved := public.upsert_shop_tax_identity(
      p_shop_id => entry.id, p_billing_name => coalesce(part.billing_name, entry.name),
      p_billing_address => entry.address,
      -- A blank GSTIN does not prove that the shop is unregistered.
      p_registration_status => case
        when entry.gstin is not null and part.registration_status = 'composition' then 'composition'
        when entry.gstin is not null then 'gst_registered'
        when part.registration_status = 'unregistered' then 'unregistered'
        else 'unknown' end,
      p_effective_from => p_effective_from, p_expected_version => coalesce(open_version, 1),
      p_state_name => app_private.gst_shop_state_name(entry.state_code),
      p_state_code => entry.state_code, p_gstin => entry.gstin, p_id => open_id
    );
    saved := public.submit_shop_tax_identity(
      (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
    if approver then
      perform app_private.approve_gst_record(
        'shop', (saved ->> 'id')::uuid, (saved ->> 'version')::integer);
    end if;
  end loop;

  return public.get_gst_setup();
end;
$$;

-- Admin approves everything Accounts sent from the GST setup screen.
create or replace function public.approve_gst_setup()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry record;
begin
  if not app_private.can_verify_statutory_config() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  for entry in
    select 'hsn' as kind, id, version from public.product_hsn_classifications
      where status = 'submitted'
    union all select 'rate', id, version from public.tax_rate_schedules
      where status = 'submitted' and hsn_sac_code is not null
    union all select 'shop', id, version from public.shop_tax_identities
      where status = 'submitted'
    union all select 'policy', id, version from public.statutory_policies
      where status = 'submitted' and policy_kind in (
        'tax_inclusive_exclusive', 'place_of_supply', 'gst_component', 'rounding')
  loop
    perform app_private.approve_gst_record(entry.kind, entry.id, entry.version);
  end loop;
  return public.get_gst_setup();
end;
$$;

revoke all on function app_private.approve_gst_record(text, uuid, integer)
  from public, anon, authenticated, service_role;
revoke all on function app_private.gst_shop_state_name(text)
  from public, anon, authenticated, service_role;
revoke all on function public.get_gst_setup() from public, anon;
revoke all on function public.save_gst_setup(date, boolean, jsonb, jsonb) from public, anon;
revoke all on function public.approve_gst_setup() from public, anon;
grant execute on function public.get_gst_setup() to authenticated;
grant execute on function public.save_gst_setup(date, boolean, jsonb, jsonb) to authenticated;
grant execute on function public.approve_gst_setup() to authenticated;

notify pgrst, 'reload schema';

-- Email inbox order check: the gmail-inbox Edge Function decides whether a Gmail message is an
-- order request (a catalogue product with a quantity). The decision needs the full message body,
-- which is slow to read, so each result is cached here by Gmail message id.
-- Only the decision is stored (matched products, quantities, shop name). No mail text is kept.
-- Everything goes through the three functions below, each gated by assert_email_inbox_read().

create table if not exists public.email_order_checks (
  message_id text primary key,
  -- Bumped in the Edge Function when the matching rules change, so old results are re-checked.
  rules_version integer not null,
  is_order boolean not null,
  result jsonb not null,
  checked_at timestamptz not null default now(),
  constraint email_order_checks_message_id_format
    check (message_id ~ '^[A-Za-z0-9_-]{6,100}$')
);

alter table public.email_order_checks enable row level security;
-- No policies and no direct grants: the table is reached only through the functions below.
revoke all on public.email_order_checks from public, anon, authenticated;

comment on table public.email_order_checks is
  'Cached order/not-order decision per Gmail message for the ops email inbox. Written by the gmail-inbox Edge Function.';

-- Product and shop names the Edge Function matches mail against.
create or replace function public.get_email_order_catalog()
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
        jsonb_build_object('id', p.id, 'sku', p.sku, 'name', p.name)
        order by p.name
      )
      from public.products p
      where p.is_active
    ), '[]'::jsonb),
    'shops', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', s.id, 'name', s.name, 'email', s.email)
        order by s.name
      )
      from public.shops s
      where s.is_active
    ), '[]'::jsonb)
  );
end;
$$;

-- Cached decisions for some message ids: { "<message id>": <result>, ... }.
-- Results from older rules, or older than a day, are left out so they get checked again
-- (the product list may have changed since).
create or replace function public.get_email_order_checks(p_ids text[], p_version integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  if coalesce(cardinality(p_ids), 0) > 100 then
    raise exception 'Too many message ids' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_object_agg(c.message_id, c.result)
    from public.email_order_checks c
    where c.message_id = any (p_ids)
      and c.rules_version = p_version
      and c.checked_at > now() - interval '1 day'
  ), '{}'::jsonb);
end;
$$;

-- Store decisions: p_checks is { "<message id>": <result>, ... }.
create or replace function public.save_email_order_checks(p_version integer, p_checks jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_email_inbox_read();
  if jsonb_typeof(p_checks) <> 'object' then
    raise exception 'p_checks must be an object' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_checks)) > 100 then
    raise exception 'Too many message ids' using errcode = '22023';
  end if;

  insert into public.email_order_checks (message_id, rules_version, is_order, result, checked_at)
  select e.key,
         p_version,
         coalesce((e.value ->> 'isOrder')::boolean, false),
         e.value,
         now()
  from jsonb_each(p_checks) e
  where e.key ~ '^[A-Za-z0-9_-]{6,100}$'
  on conflict (message_id) do update
    set rules_version = excluded.rules_version,
        is_order = excluded.is_order,
        result = excluded.result,
        checked_at = excluded.checked_at;
end;
$$;

revoke all on function public.get_email_order_catalog() from public, anon, service_role;
revoke all on function public.get_email_order_checks(text[], integer) from public, anon, service_role;
revoke all on function public.save_email_order_checks(integer, jsonb) from public, anon, service_role;
grant execute on function public.get_email_order_catalog() to authenticated;
grant execute on function public.get_email_order_checks(text[], integer) to authenticated;
grant execute on function public.save_email_order_checks(integer, jsonb) to authenticated;

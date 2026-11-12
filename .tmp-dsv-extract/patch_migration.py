from pathlib import Path

orig = Path(
    r"c:\Users\Hash\Desktop\Hashdev\sherlyos\supabase\migrations\20261015220000_daily_stock_verification.sql"
).read_text(encoding="utf-8")
mig_path = Path(
    r"c:\Users\Hash\Desktop\Hashdev\sherlyos\supabase\migrations\20261112140000_dsv_store_keeper_first_workflow.sql"
)
text = mig_path.read_text(encoding="utf-8")

c0 = orig.find("create or replace function public.close_stock_verification(")
c1 = orig.find("create or replace function public.list_stock_verifications(", c0)
close_fn = orig[c0:c1]
needle = (
    "header := app_private.lock_stock_verification(target_verification);\n\n"
    "  if header.status not in ('submitted', 'recount', 'review') then"
)
insert = (
    "header := app_private.lock_stock_verification(target_verification);\n\n"
    "  -- Separation of duties: submitter cannot close their own report.\n"
    "  if header.submitted_by is not null and header.submitted_by = auth.uid() then\n"
    "    raise exception 'self approval is not allowed' using errcode = '42501';\n"
    "  end if;\n\n"
    "  if header.status not in ('submitted', 'recount', 'review') then"
)
if needle not in close_fn:
    raise SystemExit("needle missing in close")
close_fn = close_fn.replace(needle, insert, 1)

p0 = orig.find("create or replace function public.preview_verification_scope(")
p1 = orig.find("create or replace function public.list_verification_options()", p0)
preview_fn = orig[p0:p1]
preview_fn = preview_fn.replace(
    "perform app_private.assert_permission('stock.verify');",
    "perform app_private.assert_verification_starter();",
    1,
)

# Replace list_verification_options in migration with original + starter assert.
l0 = orig.find("create or replace function public.list_verification_options()")
l1 = orig.find("create or replace function public.add_verification_found_product(", l0)
if l1 < 0:
    l1 = orig.find("\ncreate or replace function public.", l0 + 10)
    # find next public function after options - start_stock is before options in orig
    # options is followed by add_verification or similar; search save path:
    for marker in (
        "create or replace function public.add_verification_found_product(",
        "create or replace function public.save_verification_count(",
        "create or replace function public.start_stock_verification(",
    ):
        idx = orig.find(marker, l0 + 10)
        if idx > 0:
            l1 = idx
            break
list_fn = orig[l0:l1]
list_fn = list_fn.replace(
    "perform app_private.assert_permission('stock.verify');",
    "perform app_private.assert_verification_starter();",
    1,
)

ls = text.find("create or replace function public.list_verification_options()")
# list sits before preview in our migration; ends at preview
le = text.find("create or replace function public.preview_verification_scope(", ls)
if ls < 0 or le < 0:
    raise SystemExit(f"list markers missing {ls} {le}")
text = text[:ls] + list_fn + "\n" + text[le:]

ps = text.find("create or replace function public.preview_verification_scope(")
pe = text.find("-- ---------------------------------------------------------------------------\n-- Start: SK/GM", ps)
if ps < 0 or pe < 0:
    raise SystemExit(f"preview markers missing {ps} {pe}")
text = text[:ps] + preview_fn + "\n" + text[pe:]

cs = text.find("create or replace function public.close_stock_verification(")
ce = text.find("create or replace function public.list_stock_verifications()", cs)
if cs < 0 or ce < 0:
    raise SystemExit(f"close markers missing {cs} {ce}")
text = text[:cs] + close_fn + "\n" + text[ce:]

text += r"""
-- Enrich detail payload with M8.2 fields without rewriting the full payload builder.
create or replace function public.get_stock_verification(target_verification uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  payload jsonb;
  header public.stock_verifications;
begin
  payload := app_private.stock_verification_payload(target_verification);

  select *
  into header
  from public.stock_verifications
  where stock_verifications.id = target_verification;

  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  payload := pg_catalog.jsonb_set(
    payload,
    '{verification}',
    (payload -> 'verification') || pg_catalog.jsonb_build_object(
      'planned_crate_count', header.planned_crate_count,
      'daily_scope_kind', header.daily_scope_kind,
      'manager_return_note', header.manager_return_note,
      'submission_revision', header.submission_revision,
      'returned_by', header.returned_by,
      'returned_at', header.returned_at,
      'returned_by_name', (
        select profiles.full_name from public.profiles where profiles.id = header.returned_by
      )
    )
  );

  payload := pg_catalog.jsonb_set(
    payload,
    '{lines}',
    coalesce((
      select pg_catalog.jsonb_agg(
        line_obj || pg_catalog.jsonb_build_object(
          'variance_reason_code', stock_verification_lines.variance_reason_code,
          'variance_reason_note', stock_verification_lines.variance_reason_note
        )
        order by line_obj ->> 'zone_code', line_obj ->> 'crate_code', line_obj ->> 'sku'
      )
      from pg_catalog.jsonb_array_elements(payload -> 'lines') as line_obj
      join public.stock_verification_lines
        on stock_verification_lines.id = (line_obj ->> 'id')::uuid
    ), '[]'::jsonb)
  );

  return payload;
end;
$$;
"""

mig_path.write_text(text, encoding="utf-8")
print("patched", mig_path.stat().st_size)

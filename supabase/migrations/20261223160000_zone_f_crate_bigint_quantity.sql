-- sum(integer) returns bigint. Shop-return verification, quarantine transfer,
-- and delivery-return posting pass that sum into select_zone_f_crate, which
-- only accepted integer. PostgreSQL then reports the bigint signature missing.

create or replace function app_private.select_zone_f_crate(
  target_godown uuid,
  requested_cases bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if requested_cases is null
    or requested_cases < 1
    or requested_cases > 2147483647
  then
    raise exception 'quarantine intake quantity must be positive'
      using errcode = '23514';
  end if;

  -- Keep the capacity check on the existing integer implementation.
  return app_private.select_zone_f_crate(
    target_godown,
    requested_cases::integer
  );
end;
$function$;

revoke all on function app_private.select_zone_f_crate(uuid, bigint)
  from public, anon, authenticated, service_role;

comment on function app_private.select_zone_f_crate(uuid, bigint) is
  'Accepts the bigint quantity produced by sum() and selects a Zone F crate through the integer checker.';

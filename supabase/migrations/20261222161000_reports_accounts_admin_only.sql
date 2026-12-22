-- Operational Reports are for Accounts and Admin only.
-- Other roles keep their own work screens. Overview dashboard RPCs stay unchanged.

insert into public.permissions (code, description)
values (
  'reports.read',
  'Open operational Reports and export their figures. Granted to Accounts and Admin.'
)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.code = 'reports.read'
where roles.code in ('admin', 'accounts')
on conflict do nothing;

create or replace function app_private.report_require_reports_reader()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_auth();
  if not app_private.has_permission('reports.read') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app_private.report_require_reports_reader() from public;

-- Accounts can read every report section once reports.read is granted.
-- Dashboard helpers stay available to the roles that already use Overview.
create or replace function app_private.report_can_view_inventory()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('reports.read')
    or app_private.has_permission('stock.read')
    or app_private.has_permission('operations.monitor');
$$;

create or replace function app_private.report_can_view_orders()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('reports.read')
    or app_private.has_permission('operations.monitor')
    or app_private.has_permission('orders.verify')
    or app_private.has_permission('orders.capture')
    or app_private.has_permission('picking.allocate')
    or app_private.has_permission('picking.manage')
    or app_private.has_permission('picking.execute');
$$;

create or replace function app_private.report_can_view_dispatch()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('reports.read')
    or app_private.has_permission('dispatch.view')
    or app_private.has_permission('dispatch.confirm')
    or app_private.has_permission('deliveries.execute')
    or app_private.has_permission('deliveries.assign')
    or app_private.has_permission('operations.monitor');
$$;

create or replace function app_private.report_can_view_operations()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_permission('reports.read')
    or app_private.report_can_view_inventory()
    or app_private.has_permission('receiving.execute')
    or app_private.has_permission('receiving.verify')
    or app_private.has_permission('stock.verify')
    or app_private.has_permission('stock.adjustment.request')
    or app_private.has_permission('stock.adjustment.post')
    or app_private.has_permission('stock.lots.physical_reconcile')
    or app_private.has_permission('stock.lots.legacy.reconcile')
    or app_private.has_permission('operations.monitor');
$$;

-- Keep the existing report bodies, and require reports.read on the public RPCs.
alter function public.list_inventory_report(text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, integer, integer)
  set schema app_private;
alter function public.list_lot_stock_report(uuid, uuid, uuid, text, text, integer, integer)
  set schema app_private;
alter function public.list_stock_movement_report(uuid, uuid, text, timestamptz, timestamptz, integer, integer)
  set schema app_private;
alter function public.list_order_picking_report(uuid, uuid, uuid, text, text, timestamptz, timestamptz, integer, integer)
  set schema app_private;
alter function public.list_dispatch_delivery_report(uuid, text, timestamptz, timestamptz, integer, integer)
  set schema app_private;
alter function public.list_operations_exceptions(uuid, integer, integer)
  set schema app_private;
alter function public.export_operations_report(text, text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, text, text, text, timestamptz, timestamptz, uuid, uuid, text, text, text)
  set schema app_private;
alter function public.list_stock_refill_report(integer, integer, text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz)
  set schema app_private;
alter function public.export_stock_refill_report(text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz)
  set schema app_private;

revoke all on function app_private.list_inventory_report(text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, integer, integer) from public, anon, authenticated;
revoke all on function app_private.list_lot_stock_report(uuid, uuid, uuid, text, text, integer, integer) from public, anon, authenticated;
revoke all on function app_private.list_stock_movement_report(uuid, uuid, text, timestamptz, timestamptz, integer, integer) from public, anon, authenticated;
revoke all on function app_private.list_order_picking_report(uuid, uuid, uuid, text, text, timestamptz, timestamptz, integer, integer) from public, anon, authenticated;
revoke all on function app_private.list_dispatch_delivery_report(uuid, text, timestamptz, timestamptz, integer, integer) from public, anon, authenticated;
revoke all on function app_private.list_operations_exceptions(uuid, integer, integer) from public, anon, authenticated;
revoke all on function app_private.export_operations_report(text, text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, text, text, text, timestamptz, timestamptz, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function app_private.list_stock_refill_report(integer, integer, text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function app_private.export_stock_refill_report(text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz) from public, anon, authenticated;

create function public.list_inventory_report(
  grain text default 'crate',
  filter_branch uuid default null,
  filter_zone uuid default null,
  filter_crate uuid default null,
  filter_product uuid default null,
  filter_category uuid default null,
  filter_supplier uuid default null,
  include_zero boolean default false,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_inventory_report(
    grain, filter_branch, filter_zone, filter_crate, filter_product,
    filter_category, filter_supplier, include_zero, page, page_size
  );
end;
$$;

create function public.list_lot_stock_report(
  filter_branch uuid default null,
  filter_crate uuid default null,
  filter_product uuid default null,
  filter_lot_status text default null,
  expiry_bucket text default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_lot_stock_report(
    filter_branch, filter_crate, filter_product, filter_lot_status, expiry_bucket, page, page_size
  );
end;
$$;

create function public.list_stock_movement_report(
  filter_branch uuid default null,
  filter_product uuid default null,
  movement_type text default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_stock_movement_report(
    filter_branch, filter_product, movement_type, posted_from, posted_to, page, page_size
  );
end;
$$;

create function public.list_order_picking_report(
  filter_branch uuid default null,
  filter_shop uuid default null,
  filter_salesperson uuid default null,
  order_status text default null,
  picking_status text default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_order_picking_report(
    filter_branch, filter_shop, filter_salesperson, order_status, picking_status,
    posted_from, posted_to, page, page_size
  );
end;
$$;

create function public.list_dispatch_delivery_report(
  filter_branch uuid default null,
  dispatch_status text default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_dispatch_delivery_report(
    filter_branch, dispatch_status, posted_from, posted_to, page, page_size
  );
end;
$$;

create function public.list_operations_exceptions(
  filter_branch uuid default null,
  page integer default 1,
  page_size integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_operations_exceptions(filter_branch, page, page_size);
end;
$$;

create function public.export_operations_report(
  report_kind text,
  grain text default 'crate',
  filter_branch uuid default null,
  filter_zone uuid default null,
  filter_crate uuid default null,
  filter_product uuid default null,
  filter_category uuid default null,
  filter_supplier uuid default null,
  include_zero boolean default false,
  filter_lot_status text default null,
  expiry_bucket text default null,
  movement_type text default null,
  posted_from timestamptz default null,
  posted_to timestamptz default null,
  filter_shop uuid default null,
  filter_salesperson uuid default null,
  order_status text default null,
  picking_status text default null,
  dispatch_status text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.export_operations_report(
    report_kind, grain, filter_branch, filter_zone, filter_crate, filter_product,
    filter_category, filter_supplier, include_zero, filter_lot_status, expiry_bucket,
    movement_type, posted_from, posted_to, filter_shop, filter_salesperson,
    order_status, picking_status, dispatch_status
  );
end;
$$;

create function public.list_stock_refill_report(
  page integer default 1,
  page_size integer default 50,
  status_filter text default null,
  target_godown uuid default null,
  target_supplier uuid default null,
  search_text text default null,
  communication_filter text default null,
  acknowledgement_filter text default null,
  dispatch_filter text default null,
  receiving_filter text default null,
  created_from timestamptz default null,
  created_to timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.list_stock_refill_report(
    page, page_size, status_filter, target_godown, target_supplier, search_text,
    communication_filter, acknowledgement_filter, dispatch_filter, receiving_filter,
    created_from, created_to
  );
end;
$$;

create function public.export_stock_refill_report(
  status_filter text default null,
  target_godown uuid default null,
  target_supplier uuid default null,
  search_text text default null,
  communication_filter text default null,
  acknowledgement_filter text default null,
  dispatch_filter text default null,
  receiving_filter text default null,
  created_from timestamptz default null,
  created_to timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.report_require_reports_reader();
  return app_private.export_stock_refill_report(
    status_filter, target_godown, target_supplier, search_text, communication_filter,
    acknowledgement_filter, dispatch_filter, receiving_filter, created_from, created_to
  );
end;
$$;

revoke all on function public.list_inventory_report(text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, integer, integer) from public, anon;
revoke all on function public.list_lot_stock_report(uuid, uuid, uuid, text, text, integer, integer) from public, anon;
revoke all on function public.list_stock_movement_report(uuid, uuid, text, timestamptz, timestamptz, integer, integer) from public, anon;
revoke all on function public.list_order_picking_report(uuid, uuid, uuid, text, text, timestamptz, timestamptz, integer, integer) from public, anon;
revoke all on function public.list_dispatch_delivery_report(uuid, text, timestamptz, timestamptz, integer, integer) from public, anon;
revoke all on function public.list_operations_exceptions(uuid, integer, integer) from public, anon;
revoke all on function public.export_operations_report(text, text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, text, text, text, timestamptz, timestamptz, uuid, uuid, text, text, text) from public, anon;
revoke all on function public.list_stock_refill_report(integer, integer, text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz) from public, anon;
revoke all on function public.export_stock_refill_report(text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz) from public, anon;

grant execute on function public.list_inventory_report(text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, integer, integer) to authenticated;
grant execute on function public.list_lot_stock_report(uuid, uuid, uuid, text, text, integer, integer) to authenticated;
grant execute on function public.list_stock_movement_report(uuid, uuid, text, timestamptz, timestamptz, integer, integer) to authenticated;
grant execute on function public.list_order_picking_report(uuid, uuid, uuid, text, text, timestamptz, timestamptz, integer, integer) to authenticated;
grant execute on function public.list_dispatch_delivery_report(uuid, text, timestamptz, timestamptz, integer, integer) to authenticated;
grant execute on function public.list_operations_exceptions(uuid, integer, integer) to authenticated;
grant execute on function public.export_operations_report(text, text, uuid, uuid, uuid, uuid, uuid, uuid, boolean, text, text, text, timestamptz, timestamptz, uuid, uuid, text, text, text) to authenticated;
grant execute on function public.list_stock_refill_report(integer, integer, text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz) to authenticated;
grant execute on function public.export_stock_refill_report(text, uuid, uuid, text, text, text, text, text, timestamptz, timestamptz) to authenticated;

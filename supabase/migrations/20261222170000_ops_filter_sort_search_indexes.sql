-- Indexes for columns the non-godown screens filter, search, or sort by.
-- Godown/warehouse location tables (zones, crates, stock_*) are intentionally omitted.
--
-- Planned indexes (listed before create):
--   shops_name_idx                          shops.name                         (list sort)
--   shops_name_trgm_idx                     shops.name gin_trgm                (ILIKE search)
--   shops_phone_trgm_idx                    shops.phone gin_trgm               (phone search)
--   products_name_sku_id_idx                products.name, sku, id             (search_products sort)
--   products_name_trgm_idx                  products.name gin_trgm             (ILIKE search)
--   products_sku_trgm_idx                   products.sku gin_trgm              (ILIKE search)
--   suppliers_name_idx                      suppliers.name                     (list sort)
--   suppliers_name_trgm_idx                 suppliers.name gin_trgm            (name search)
--   sales_routes_active_sort_idx            sales_routes.is_active, sort_order (route lists)
--   sales_routes_weekday_idx                sales_routes.weekday               (weekday filter)
--   leave_applications_employee_dates_idx   leave_applications.employee_id, from_date, to_date
--   attendance_punches_serial_time_idx      attendance_punches.device_serial, punched_at
--   attendance_punches_serial_ist_date_idx  device_serial + IST work_date      (daily roster)
--   profiles_full_name_idx                  profiles.full_name                 (users list sort)
--   invoice_notes_status_created_idx        invoice_notes.status, created_at desc
--   invoice_notes_shop_created_idx          invoice_notes.shop_id, created_at desc
--   pc_tickets_priority_created_idx         pc_tickets.priority, created_at desc
--   payroll_run_lines_run_name_idx          payroll_run_lines.run_id, full_name
--   payroll_advances_status_idx             payroll_advances.status
--   vehicles_display_name_idx               vehicles.display_name, registration_number
--   vehicles_capacity_status_idx            vehicles.capacity_status
--   employees_email_idx                     employees.email
--   employees_full_name_trgm_idx            employees.full_name gin_trgm
--   order_lines_product_id_idx              order_lines.product_id
--   delivery_notes_created_at_idx           delivery_notes.created_at desc
--   commission_batta_entries_employee_idx   commission_batta_entries.employee_id
--   po_email_links_message_idx              po_email_links.gmail_message_id
--   holidays_starts_on_idx                  holidays.starts_on
--   recurring_costs_next_due_idx            recurring_costs.next_due_date
--   petty_cash_entries_entry_date_idx       petty_cash_entries.entry_date

create extension if not exists pg_trgm with schema extensions;

create index if not exists shops_name_idx on public.shops (name);
create index if not exists shops_name_trgm_idx on public.shops using gin (name extensions.gin_trgm_ops);
create index if not exists shops_phone_trgm_idx on public.shops using gin (phone extensions.gin_trgm_ops);

create index if not exists products_name_sku_id_idx on public.products (name, sku, id);
create index if not exists products_name_trgm_idx on public.products using gin (name extensions.gin_trgm_ops);
create index if not exists products_sku_trgm_idx on public.products using gin (sku extensions.gin_trgm_ops);

create index if not exists suppliers_name_idx on public.suppliers (name);
create index if not exists suppliers_name_trgm_idx on public.suppliers using gin (name extensions.gin_trgm_ops);

create index if not exists sales_routes_active_sort_idx on public.sales_routes (is_active, sort_order);
create index if not exists sales_routes_weekday_idx on public.sales_routes (weekday);

create index if not exists leave_applications_employee_dates_idx
  on public.leave_applications (employee_id, from_date, to_date);

create index if not exists attendance_punches_serial_time_idx
  on public.attendance_punches (device_serial, punched_at);
create index if not exists attendance_punches_serial_ist_date_idx
  on public.attendance_punches (
    device_serial,
    ((punched_at at time zone 'Asia/Kolkata')::date),
    device_user_id
  );

create index if not exists profiles_full_name_idx on public.profiles (full_name);

create index if not exists invoice_notes_status_created_idx
  on public.invoice_notes (status, created_at desc);
create index if not exists invoice_notes_shop_created_idx
  on public.invoice_notes (shop_id, created_at desc);

create index if not exists pc_tickets_priority_created_idx
  on public.pc_tickets (priority, created_at desc);

create index if not exists payroll_run_lines_run_name_idx
  on public.payroll_run_lines (run_id, full_name);
create index if not exists payroll_advances_status_idx
  on public.payroll_advances (status);

create index if not exists vehicles_display_name_idx
  on public.vehicles (display_name, registration_number);
create index if not exists vehicles_capacity_status_idx
  on public.vehicles (capacity_status);

create index if not exists employees_email_idx
  on public.employees (email)
  where email is not null;
create index if not exists employees_full_name_trgm_idx
  on public.employees using gin (full_name extensions.gin_trgm_ops);

create index if not exists order_lines_product_id_idx on public.order_lines (product_id);
create index if not exists delivery_notes_created_at_idx
  on public.delivery_notes (created_at desc);
create index if not exists commission_batta_entries_employee_idx
  on public.commission_batta_entries (employee_id);
create index if not exists po_email_links_message_idx
  on public.po_email_links (gmail_message_id);
create index if not exists holidays_starts_on_idx on public.holidays (starts_on);
create index if not exists recurring_costs_next_due_idx
  on public.recurring_costs (next_due_date);
create index if not exists petty_cash_entries_entry_date_idx
  on public.petty_cash_entries (entry_date);

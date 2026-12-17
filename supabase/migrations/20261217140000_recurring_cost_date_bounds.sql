-- Keep the unpaid due date inside the plan window.
alter table public.recurring_costs
  drop constraint if exists recurring_costs_dates_check;

alter table public.recurring_costs
  add constraint recurring_costs_dates_check check (
    next_due_date >= start_date
    and (
      end_date is null
      or (end_date >= start_date and next_due_date <= end_date)
    )
  );

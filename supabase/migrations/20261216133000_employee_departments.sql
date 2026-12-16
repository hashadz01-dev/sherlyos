-- HR departments: Office, Sales, Godown, Un-registered (Native), Un-registered (Immigrant).
-- Immigrant staff win over temporary; temporary native staff are Un-registered (Native).

update public.employees
set
  department = case
    when is_immigrant_worker then 'Un-registered (Immigrant)'
    when lower(employment_type) = 'temporary' then 'Un-registered (Native)'
    when lower(trim(designation)) in ('sales executive', 'salesperson', 'sales person') then 'Sales'
    when lower(trim(designation)) in (
      'helper', 'store keeper', 'storekeeper', 'driver', 'godown manager', 'packing', 'packer'
    ) then 'Godown'
    else 'Office'
  end,
  updated_at = timezone('utc', now())
where department is distinct from case
  when is_immigrant_worker then 'Un-registered (Immigrant)'
  when lower(employment_type) = 'temporary' then 'Un-registered (Native)'
  when lower(trim(designation)) in ('sales executive', 'salesperson', 'sales person') then 'Sales'
  when lower(trim(designation)) in (
    'helper', 'store keeper', 'storekeeper', 'driver', 'godown manager', 'packing', 'packer'
  ) then 'Godown'
  else 'Office'
end;

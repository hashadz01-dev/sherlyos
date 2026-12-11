-- Owner designation: leave-only principal (no punch). Link Admin Auth for Apply leave.
-- Additive. Prefer applying via project MCP; keep this file for repo history.

insert into public.employees (
  employee_code,
  full_name,
  designation,
  employment_type,
  status,
  email,
  auth_user_id
)
select
  'EMP-0046',
  coalesce(nullif(btrim(p.full_name), ''), 'Owner'),
  'Owner',
  'permanent',
  'active',
  u.email,
  u.id
from auth.users u
left join public.profiles p on p.id = u.id
where u.email = 'jeffinpappachan110@gmail.com'
  and not exists (
    select 1 from public.employees e where e.auth_user_id = u.id
  )
  and not exists (
    select 1 from public.employees e where e.employee_code = 'EMP-0046'
  );

update public.employees e
set
  auth_user_id = u.id,
  designation = 'Owner',
  email = coalesce(e.email, u.email),
  updated_at = timezone('utc', now())
from auth.users u
where u.email = 'jeffinpappachan110@gmail.com'
  and e.employee_code = 'EMP-0046'
  and (e.auth_user_id is null or e.auth_user_id = u.id);

insert into public.leave_balances (employee_id, year, leave_type, entitled, used)
select
  e.id,
  extract(year from (timezone('Asia/Kolkata', now())))::integer,
  'casual',
  12,
  0
from public.employees e
where e.employee_code = 'EMP-0046'
on conflict (employee_id, year, leave_type) do nothing;

-- Ensure petty cash permission codes and role grants exist on environments
-- where the full M9.1 purchasing permission seed was not applied.

insert into public.permissions (code, description)
values
  ('purchasing.access', 'Open the Purchasing & Cost module.'),
  ('purchasing.pettycash.request', 'Request a petty cash allocation or top-up.'),
  ('purchasing.pettycash.manage', 'Maintain petty cash accounts, transfers, expenses and reconciliation.'),
  ('purchasing.pettycash.review', 'Review petty cash reconciliation and approve corrections.')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from (
  values
    ('admin', 'purchasing.access'),
    ('admin', 'purchasing.pettycash.manage'),
    ('admin', 'purchasing.pettycash.review'),
    ('accounts', 'purchasing.access'),
    ('accounts', 'purchasing.pettycash.request'),
    ('accounts', 'purchasing.pettycash.manage'),
    ('godown_manager', 'purchasing.access'),
    ('godown_manager', 'purchasing.pettycash.request'),
    ('office_manager', 'purchasing.access'),
    ('office_manager', 'purchasing.pettycash.request')
) as grants (role_code, permission_code)
join public.roles on roles.code = grants.role_code
join public.permissions on permissions.code = grants.permission_code
on conflict do nothing;

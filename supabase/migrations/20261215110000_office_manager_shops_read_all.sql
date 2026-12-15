-- Office Manager already has shops.read (Routes / Shops nav), but shop rows and
-- shop_sales_route_memberships RLS also require shops.read_all (or assign / own
-- assignment). Without it, Routes shows every route with "0 shops".

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
cross join public.permissions
where roles.code = 'office_manager'
  and permissions.code = 'shops.read_all'
on conflict do nothing;

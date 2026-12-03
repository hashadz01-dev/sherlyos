-- Route lists: which owner's route sheet a geographic sales route belongs to
-- (Tom, Liji, Mahin Manoj, Arun). It is a label for the Routes master only. It is not a salesperson
-- assignment: ownership of a shop stays on shop_salesperson_assignments, and no stock, price or
-- order data is touched here.

alter table public.sales_routes
  add column route_list text;

alter table public.sales_routes
  add constraint sales_routes_route_list_length check (
    route_list is null
    or (
      char_length(btrim(route_list)) between 1 and 80
      and route_list = btrim(route_list)
    )
  );

comment on column public.sales_routes.route_list is
  'Name of the route list (sheet) this route came from, for example Tom, Liji, Mahin Manoj or Arun. A label only; it assigns no salesperson.';

-- Routes already imported from the Tom and Liji sheets.
update public.sales_routes
set route_list = 'Tom'
where code in (
  'thevara', 'vyttila', 'nettoor-panangad', 'manjummel-vennala', 'karukappally', 'thripunithura'
);

update public.sales_routes
set route_list = 'Liji'
where code in (
  'palarivattom', 'kadavanthra', 'kaloor', 'kalamassery', 'kkd-1', 'ernakulam', 'market'
);

-- Mahin Manoj and Arun route lists. Chullikkal already exists and is Arun's Wednesday route.
insert into public.sales_routes (code, name, weekday, sort_order, route_list)
values
  ('mahin-varapuzha', 'Varapuzha', 'monday', 15, 'Mahin Manoj'),
  ('mahin-vypin', 'Vypin', 'tuesday', 16, 'Mahin Manoj'),
  ('mahin-kadavantra-kaloor', 'Kadavantra / Kaloor / MKT', 'wednesday', 17, 'Mahin Manoj'),
  ('mahin-cheranaloor', 'Cheranaloor / Mannumal / Muppatadam', 'thursday', 18, 'Mahin Manoj'),
  ('mahin-kakkand-karukapally', 'Kakkand / Karukapally', 'friday', 19, 'Mahin Manoj'),
  ('mahin-tripunithura-udayamperoor', 'Tripunithura / Udayamperoor', 'saturday', 20, 'Mahin Manoj'),
  ('arun-kumbalangi', 'Kumbalangi', 'monday', 21, 'Arun'),
  ('arun-thoppumpady', 'Thoppumpady / Mundamveli', 'tuesday', 22, 'Arun'),
  ('chullikkal', 'Chullikkal', 'wednesday', 14, 'Arun'),
  ('arun-cheranalloor', 'Cheranalloor', 'thursday', 23, 'Arun'),
  ('arun-kakkanad', 'Kakkanad', 'friday', 24, 'Arun'),
  ('arun-kochi', 'Kochi', 'saturday', 25, 'Arun')
on conflict (code) do update
  set
    name = excluded.name,
    weekday = excluded.weekday,
    sort_order = excluded.sort_order,
    route_list = excluded.route_list;

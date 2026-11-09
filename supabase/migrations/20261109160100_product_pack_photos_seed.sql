-- Link extracted Matta / Sunpure pack photos. Idempotent for re-apply.
-- Photos live under public/products and are served as static site assets.

do $$
declare
  supplier_matta uuid;
  category_rice uuid;
  rec record;
begin
  select id into supplier_matta from public.suppliers where name ilike 'MattaNaad%' limit 1;
  select id into category_rice from public.product_categories where name = 'Rice & Grains' limit 1;

  if supplier_matta is null or category_rice is null then
    raise exception 'MattaNaad supplier or Rice & Grains category missing';
  end if;

  for rec in
    select * from (values
      ('MATTA-VADI-1KG', 'MattaNaad Matta Vadi Rice 1kg', '/products/matta/matta-vadi-1kg.jpg'),
      ('MATTA-VADI-2KG', 'MattaNaad Matta Vadi Rice 2kg', '/products/matta/matta-vadi-2kg.jpg'),
      ('MATTA-VADI-5KG', 'MattaNaad Matta Vadi Rice 5kg', '/products/matta/matta-vadi-5kg.jpg'),
      ('MATTA-VADI-10KG', 'MattaNaad Matta Vadi Rice 10kg', '/products/matta/matta-vadi-10kg.jpg'),
      ('MATTA-VADI-30KG', 'MattaNaad Matta Vadi Rice 30kg', '/products/matta/matta-vadi-30kg.jpg'),
      ('MATTA-VADI-50KG', 'MattaNaad Matta Vadi Rice 50kg', '/products/matta/matta-vadi-50kg.jpg')
    ) as t(sku, name, image_url)
  loop
    insert into public.products (sku, name, supplier_id, category_id, is_active, image_url)
    values (rec.sku, rec.name, supplier_matta, category_rice, true, rec.image_url)
    on conflict ((lower(sku))) do update
      set name = excluded.name,
          supplier_id = excluded.supplier_id,
          category_id = excluded.category_id,
          image_url = excluded.image_url,
          updated_at = now();
  end loop;

  update public.products set image_url = '/products/sunpure/gulab-jamun-90g.jpg', updated_at = now()
    where sku = 'SUN-GULAB-90G';
  update public.products set image_url = '/products/sunpure/gulab-jamun-120g.jpg', updated_at = now()
    where sku = 'SUN-GULAB-120G';
  update public.products set image_url = '/products/sunpure/swaad-atta.jpg', updated_at = now()
    where sku in ('SUN-ATTA-1KG', 'SUN-ATTA-5KG', 'SUN-ATTA-10KG');
  update public.products set image_url = '/products/sunpure/sunflower-oil-5l.jpg', updated_at = now()
    where sku = 'SUN-SFO-5L';
  update public.products set image_url = '/products/sunpure/sunflower-oil-family.jpg', updated_at = now()
    where sku in (
      'SUN-SFO-500ML-PCH', 'SUN-SFO-1L-PCH', 'SUN-SFO-100ML-PCH', 'SUN-SFO-200ML-PCH',
      'SUN-SFO-1L-PET', 'SUN-SFO-2L-PET', 'SUN-SFO-10L-BKT', 'SUN-SFO-15L-TAP'
    );
  update public.products set image_url = '/products/sunpure/sunflower-oil-15l-tin.jpg', updated_at = now()
    where sku = 'SUN-SFO-15L-TIN';
  update public.products set image_url = '/products/sunpure/groundnut-oil-15l.jpg', updated_at = now()
    where sku in ('SUN-GNO-15', 'SUN-GNO-500ML', 'SUN-GNO-1L', 'SUN-GNO-5L');
end $$;

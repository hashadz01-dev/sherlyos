-- Pack photos cropped from the Sherlys Distribution catalogue (AVT, Dairy Sure,
-- Kera, Parry's, GoodLife). Family shots cover every size of that product line.

-- AVT tea / coffee / dairy
update public.products set image_url = '/products/avt/catering-blend.jpg', updated_at = now()
  where sku = 'AVT-CATER-BLEND-1KG';
update public.products set image_url = '/products/avt/coffee-powder.jpg', updated_at = now()
  where sku in ('AVT-COFFEE-50G', 'AVT-COFFEE-100G', 'AVT-COFFEE-200G', 'AVT-COFFEE-500G');
update public.products set image_url = '/products/avt/dairy-whitener.jpg', updated_at = now()
  where sku in ('AVT-WHITENER-10G', 'AVT-WHITENER-200G', 'AVT-WHITENER-400G');
update public.products set image_url = '/products/avt/ghee.jpg', updated_at = now()
  where sku in ('AVT-GHEE-50ML', 'AVT-GHEE-100ML', 'AVT-GHEE-200ML', 'AVT-GHEE-500ML');
update public.products set image_url = '/products/avt/gold-cup.jpg', updated_at = now()
  where sku in ('AVT-GOLD-100G', 'AVT-GOLD-250G', 'AVT-GOLD-500G');
update public.products set image_url = '/products/avt/green-tea-bags.jpg', updated_at = now()
  where sku in ('AVT-GTEA-BAG-10', 'AVT-GTEA-BAG-30', 'AVT-GTEA-BAG-100');
update public.products set image_url = '/products/avt/green-tea-leaf.jpg', updated_at = now()
  where sku in ('AVT-GTEA-LEAF-100G', 'AVT-GTEA-LEAF-250G');
update public.products set image_url = '/products/avt/premium-leaf.jpg', updated_at = now()
  where sku in ('AVT-PREM-LEAF-100G', 'AVT-PREM-LEAF-250G');
update public.products set image_url = '/products/avt/premium-select.jpg', updated_at = now()
  where sku in ('AVT-PREM-SEL-100G', 'AVT-PREM-SEL-250G');
update public.products set image_url = '/products/avt/premium-tea-dust.jpg', updated_at = now()
  where sku in ('AVT-PREM-DUST-100G', 'AVT-PREM-DUST-250G', 'AVT-PREM-DUST-500G', 'AVT-PREM-DUST-1KG');
update public.products set image_url = '/products/avt/premium-tea-jar.jpg', updated_at = now()
  where sku in ('AVT-PREM-JAR-100G', 'AVT-PREM-JAR-250G', 'AVT-PREM-JAR-500G');
update public.products set image_url = '/products/avt/raja-tea-dust.jpg', updated_at = now()
  where sku in ('AVT-RAJA-DUST-250G', 'AVT-RAJA-DUST-1KG');
update public.products set image_url = '/products/avt/supreme-tea-dust.jpg', updated_at = now()
  where sku in ('AVT-SUPR-DUST-100G', 'AVT-SUPR-DUST-250G', 'AVT-SUPR-DUST-500G', 'AVT-SUPR-DUST-1KG');
update public.products set image_url = '/products/avt/tea-bags.jpg', updated_at = now()
  where sku in ('AVT-TEABAG-25', 'AVT-TEABAG-100');

-- Dairy Sure milkshakes
update public.products set image_url = '/products/dairy-sure/milkshake-butterscotch.jpg', updated_at = now()
  where sku = 'DSURE-MS-BTRSC-200ML';
update public.products set image_url = '/products/dairy-sure/milkshake-chocolate.jpg', updated_at = now()
  where sku = 'DSURE-MS-CHOC-200ML';
update public.products set image_url = '/products/dairy-sure/milkshake-strawberry.jpg', updated_at = now()
  where sku = 'DSURE-MS-STRW-200ML';
update public.products set image_url = '/products/dairy-sure/milkshake-vanilla.jpg', updated_at = now()
  where sku = 'DSURE-MS-VAN-200ML';

-- GoodLife dairy
update public.products set image_url = '/products/goodlife/fresh-cream.jpg', updated_at = now()
  where sku in ('GOODLIFE-CREAM-500ML', 'GOODLIFE-CREAM-1L');
update public.products set image_url = '/products/goodlife/gold.jpg', updated_at = now()
  where sku = 'GOODLIFE-GOLD-1L';
update public.products set image_url = '/products/goodlife/milk-180ml.jpg', updated_at = now()
  where sku = 'GOODLIFE-MILK-180ML';
update public.products set image_url = '/products/goodlife/milk.jpg', updated_at = now()
  where sku in ('GOODLIFE-MILK-500ML', 'GOODLIFE-MILK-1L');
update public.products set image_url = '/products/goodlife/slim.jpg', updated_at = now()
  where sku in ('GOODLIFE-SLIM-500ML', 'GOODLIFE-SLIM-1L');

-- Kera coconut line
update public.products set image_url = '/products/kera/coconut-milk-powder.jpg', updated_at = now()
  where sku = 'KERA-CMPOW-100G';
update public.products set image_url = '/products/kera/coconut-oil.jpg', updated_at = now()
  where sku in ('KERA-COIL-500ML-PCH', 'KERA-COIL-1L-PCH');
update public.products set image_url = '/products/kera/desiccated-coconut.jpg', updated_at = now()
  where sku = 'KERA-DESS-100G';

-- Parry's sugar / jaggery
update public.products set image_url = '/products/parrys/amrit-jaggery.jpg', updated_at = now()
  where sku = 'PARRY-JAG-500G';
update public.products set image_url = '/products/parrys/amrit-sugar.jpg', updated_at = now()
  where sku in ('PARRY-AMRIT-500G', 'PARRY-AMRIT-750G-JR');
update public.products set image_url = '/products/parrys/pure-refined-sugar.jpg', updated_at = now()
  where sku in ('PARRY-REF-1KG', 'PARRY-REF-1KG-JAR', 'PARRY-REF-5KG');
update public.products set image_url = '/products/parrys/sugar-cubes.jpg', updated_at = now()
  where sku = 'PARRY-CUBE-500G';
update public.products set image_url = '/products/parrys/white-label-sugar.jpg', updated_at = now()
  where sku in ('PARRY-WHITE-500G', 'PARRY-WHITE-1KG', 'PARRY-WHITE-5KG');

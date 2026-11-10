-- Remaining Sunpure pack photos from the SP Heart brochure.
-- Family shots cover every size of that product; the 15kg vanaspati tin is separate.

update public.products set image_url = '/products/sunpure/jaggery-powder.jpg', updated_at = now()
  where sku = 'SUN-JAGPOW-500G';
update public.products set image_url = '/products/sunpure/khandsari-sugar.jpg', updated_at = now()
  where sku in ('SUN-KHAND-500G', 'SUN-KHAND-1KG');
update public.products set image_url = '/products/sunpure/premium-sugar.jpg', updated_at = now()
  where sku in ('SUN-SUGAR-250G', 'SUN-SUGAR-500G', 'SUN-SUGAR-1KG', 'SUN-SUGAR-5KG');
update public.products set image_url = '/products/sunpure/mustard-oil.jpg', updated_at = now()
  where sku in ('SUN-MST-200ML-PET', 'SUN-MST-500ML-PET', 'SUN-MST-500ML-PCH', 'SUN-MST-1L-PET', 'SUN-MST-1L-PCH');
update public.products set image_url = '/products/sunpure/vanaspati-15kg.jpg', updated_at = now()
  where sku = 'SUN-VAN-15KG';
update public.products set image_url = '/products/sunpure/vanaspati-pouch.jpg', updated_at = now()
  where sku in ('SUN-VAN-50ML', 'SUN-VAN-100ML', 'SUN-VAN-200ML', 'SUN-VAN-500ML', 'SUN-VAN-1L-PCH');

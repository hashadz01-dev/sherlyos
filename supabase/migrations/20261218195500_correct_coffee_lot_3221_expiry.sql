-- Coffee lot 3221 was received with a 30-day expiry (2026-12-08) while other
-- AVT lots run about a year. Correct the live lot rows FEFO reads. Posted
-- receipt attributions stay as the original receive record.

update public.stock_lots
set
  expiry_date = date '2027-11-08',
  notes = 'Expiry corrected from 2026-12-08 to 2027-11-08 to match AVT shelf life.'
where manufacturer_lot_code = '3221'
  and expiry_date = date '2026-12-08'
  and product_id in (
    select products.id
    from public.products
    where products.sku in ('AVT-COFFEE-100G', 'AVT-COFFEE-200G')
  );

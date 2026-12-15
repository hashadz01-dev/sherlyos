-- Remove seeded preset categories from pickers. Keep "Other" so staff can type
-- new names that get promoted. Soft-deactivate (not hard-delete) so the existing
-- Fuel expense row keeps a valid category FK and historical label.

update public.petty_cash_categories
set is_active = false
where code <> 'other'
  and is_active is true;

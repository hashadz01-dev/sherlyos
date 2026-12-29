-- Storage policies call app_private.delivery_crew_employee_id() as the signed-in user.
-- The helper was revoked from authenticated, so the selfie upload failed with permission denied.
-- Grant execute so Driver and Helper can store their own delivery-attendance photos.
-- The function is security definer and returns only the caller's own employee id.

grant execute on function app_private.delivery_crew_employee_id() to authenticated;

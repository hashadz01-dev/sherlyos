-- Storage RLS helpers must be executable by authenticated, same pattern as
-- can_store_damage_photo / can_store_verification_photo. Without this, any
-- storage.objects insert evaluates sibling proof policies and fails with
-- "permission denied for function can_store_receipt_receiving_proof".

grant execute on function app_private.can_store_dispatch_pod_asset(text) to authenticated;
grant execute on function app_private.can_read_dispatch_pod_asset(text) to authenticated;

-- Receiving-proof helpers were revoked after rename; restore so their storage
-- policies do not break unrelated bucket uploads (including dispatch POD).
grant execute on function app_private.can_store_receipt_receiving_proof(text) to authenticated;
grant execute on function app_private.can_read_receipt_receiving_proof(text) to authenticated;

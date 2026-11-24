-- Storage RLS for order-voice-notes calls order_id_from_voice_path as the
-- authenticated role. The original migration revoked EXECUTE from everyone,
-- which surfaces as: permission denied for function order_id_from_voice_path.
-- Match other storage helpers (e.g. can_store_damage_photo): grant to authenticated only.

revoke all on function app_private.order_id_from_voice_path(text)
  from public, anon, service_role;

grant execute on function app_private.order_id_from_voice_path(text)
  to authenticated;

comment on function app_private.order_id_from_voice_path(text) is
  'Parse {order_id}/… object names for order-voice-notes storage RLS. Executable by authenticated so policies can evaluate.';

-- Retain only punches from 1 Dec 2026 00:00 IST onward.
-- Sync Edge Function clamps pull windows to the same floor (see attendance-sync).

delete from public.attendance_punches
where punched_at < timestamptz '2026-11-30 18:30:00+00';

comment on table public.attendance_punches is
  'Raw device punches from 1 Dec 2026 IST onward. employee_id is null until the device user ID is mapped.';

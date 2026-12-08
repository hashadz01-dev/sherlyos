-- Per-day device user summary for the Punch attendance screen.
-- The earlier all-time summary took the first and last punch across every day, so the screen
-- showed clock times from different days. This groups by IST day: first punch of the day is
-- the in punch, last punch of the day is the out punch (only when there is more than one).
-- Replaces attendance_device_user_summary, which only this branch created.
-- Additive. Do NOT apply to the owner cloud project without explicit approval.

drop view if exists public.attendance_device_user_summary;

-- ---------------------------------------------------------------------------
-- One row per device, device user ID and IST day: punch count, first (in) and last (out)
-- punch, and the mapped employee. Mapping is keyed by device user ID, so every punch for an ID
-- shares one employee. security_invoker keeps punch RLS in force, so attendance.read is required.
-- ---------------------------------------------------------------------------
create or replace view public.attendance_device_user_daily
with (security_invoker = true)
as
select
  p.device_serial,
  p.device_user_id,
  (p.punched_at at time zone 'Asia/Kolkata')::date as work_date,
  count(*) as punch_count,
  min(p.punched_at) as first_punch_at,
  max(p.punched_at) as last_punch_at,
  max(p.employee_id::text)::uuid as employee_id
from public.attendance_punches p
group by p.device_serial, p.device_user_id, (p.punched_at at time zone 'Asia/Kolkata')::date;

comment on view public.attendance_device_user_daily is
  'Per device, device user ID and IST day: punch count, first (in) and last (out) punch, and the mapped employee (null if unmapped).';

revoke all on public.attendance_device_user_daily from anon;
grant select on public.attendance_device_user_daily to authenticated;

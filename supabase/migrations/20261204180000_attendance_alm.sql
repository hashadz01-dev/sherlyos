-- ALM punch screens: a permission check the sync function can call with the user's token,
-- and a per-device-user summary for the mapping screen.
-- Additive. Do NOT apply to the owner cloud project without explicit approval.

-- ---------------------------------------------------------------------------
-- Permission check for the manual "Sync now" path.
-- attendance-sync runs with verify_jwt off and calls this with the signed-in user's token,
-- so it only runs for users who hold attendance.manage. Returns false when not signed in.
-- ---------------------------------------------------------------------------
create or replace function public.attendance_manage_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and app_private.has_permission('attendance.manage');
$$;

comment on function public.attendance_manage_allowed() is
  'True when the signed-in user holds attendance.manage. Used by the attendance-sync manual path.';

revoke all on function public.attendance_manage_allowed() from public, anon;
grant execute on function public.attendance_manage_allowed() to authenticated;

-- ---------------------------------------------------------------------------
-- One row per device user ID per device: punch count, first and last punch, and the mapped
-- employee. Mapping is keyed by device user ID, so every punch for an ID shares one employee.
-- security_invoker keeps the punch RLS in force, so attendance.read is still required.
-- ---------------------------------------------------------------------------
create or replace view public.attendance_device_user_summary
with (security_invoker = true)
as
select
  p.device_serial,
  p.device_user_id,
  count(*) as punch_count,
  min(p.punched_at) as first_punch_at,
  max(p.punched_at) as last_punch_at,
  max(p.employee_id::text)::uuid as employee_id
from public.attendance_punches p
group by p.device_serial, p.device_user_id;

comment on view public.attendance_device_user_summary is
  'Per device and device user ID: punch count, first and last punch, and the mapped employee (null if unmapped).';

revoke all on public.attendance_device_user_summary from anon;
grant select on public.attendance_device_user_summary to authenticated;

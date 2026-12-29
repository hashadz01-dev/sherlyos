# SherlysOS agent notes

SherlysOS is an internal operations application: Vite, React, TypeScript, and Supabase. Do not add Next.js, Astro, or a second backend framework unless a later phase has a concrete integration that Supabase cannot host.

## Boundaries

- Phase 1 is the foundation only. Do not add stock mutations, approvals, or live dashboard figures.
- Unimplemented screens stay empty. Do not fill them with sample orders or sample counts.
- Authentication comes from Supabase Auth. Do not invent a signed-in session.
- The frontend may read `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` only.
- Inventory and approval changes, when they are built, go through PostgreSQL functions or Edge Functions protected by row level security.

## Layout

Feature screens live under `src/features`. Shared UI lives under `src/components`. Supabase access lives under `src/lib/supabase`. Schema changes live under `supabase/migrations`.

## ALM leave

Casual leave is 12 days/year (`leave_balances`). UI shows remaining/entitled. Driver, Helper, Sales Executive, and Store Keeper leave is approved by Rani Maijo; other designations are approved by Admin. Profiles show that leave approver. **Leave & Applications** is `/alm/leave` (tabs: approvals + apply). **Leave audit** is `/alm/leave-audit` from ALM Overview (read-only history of leave sent for approval and who decided it). Pending leave and other work queues show a rounded count on the sidebar module and on the matching tab. **Profile** is `/alm/profile` (today’s punch box and attendance calendar at the top, then own leave, shift, and **Edit profile**, which opens a centered modal, via `alm_get_my_profile` / `alm_update_my_profile`). Own Profile can add a profile picture. The sidebar links to Profile at the bottom, above Sign out, and Profile is not listed again under ALM. Profile shows punches from every device. Holiday calendar is `/alm/holidays` (month grid + year list). **ALM Dash** is `/alm/dash` (per-employee attendance and leave KPIs, calendar, selected-day punches, and punch-in graphs). Driver and Helper record **Delivery attendance** there with a geo-tagged selfie In and Out. Those selfies wait on **Attendance verification** (`/alm/attendance-verification`) until Accounts verifies them; only then do they count as punches. After verification the selfie leaves ALM Dash. Staff calendar is `/alm/staff-calendar`. Attendance config is `/alm/config` (mercy minutes, monthly mercy count, half-LOP window). **Owner** designation is leave-only (no punch KPIs); Admin can be linked to an Owner HR profile for Apply leave. See `docs/alm-leave.md`.

# ALM leave and holidays

## Casual leave

- Every active employee is seeded with **12** casual leave days for the current IST year (`leave_balances`).
- Until the approval chain ships, the UI always shows **entitled/entitled** (for example `12/12`). Pending applications do not reduce the chip.

## Leave & Applications (combined module)

- Path: `/alm/leave` — tabs for **Leave approvals** (Admin) and **Apply leave**.
- Permissions: `leave.apply` and/or `leave.approve` (`RequireAnyPermission`).
- Legacy `/alm/leave-approvals` redirects to `/alm/leave?tab=approvals`.
- Applications are stored as `pending`. Approve/reject UI is not built yet.

## Owner designation

- Canonical designation **Owner** (leave-only). Excluded from ALM punch KPIs (active staff / pending punch).
- Admin can be mapped to an Owner HR row via `employees.auth_user_id` so Apply leave works without requiring punch attendance.
- Suggested on the employee form datalist.

## Holiday calendar

- Path: `/alm/holidays` (read: `leave.read`, manage: `leave.manage`).
- Monthly grid (Sundays marked as weekly offs; company holidays highlighted) plus a year list. Admin can add, edit, and delete holidays by clicking a day or using **Add holiday**.
- ALM Overview **Attendance trend** is month-to-date (1st → selected IST day). **No punch** is not counted on Sundays (weekly off) or company holidays unless the holiday is marked `office_working`.

## Staff calendar

- Path: `/alm/staff-calendar` (needs `attendance.read`). Optional `?emp=<employee-id>`.
- Left: searchable active staff (Owner / punch-exempt designations excluded). Right: month grid coloured by present / LOP / leave / holiday / weekly off from punches, leave applications, and the holiday calendar.

## Attendance corrections

- Path: `/alm/corrections` (read: `attendance.read`). Date picker + Back to ALM.
- Edits happen from **Daily register** (`attendance.manage`): each row has **Edit**, which rewrites In/Out punches and appends `attendance_corrections`.

## Linking employee logins

1. Create the user under **Users & Role**.
2. Assign the **Employee** role (`leave.read` + `leave.apply`).
3. Link the Auth user to the HR employee with `link_employee_auth_user` (existing HR RPC / profile tooling).
4. Admin keeps Leave approvals (placeholder) and Holiday manage.

Do not mass-create Auth accounts for all employees without an agreed password/email process.

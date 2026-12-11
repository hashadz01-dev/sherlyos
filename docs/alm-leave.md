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
- Year selector + list; Admin can add, edit, and delete holidays.

## Linking employee logins

1. Create the user under **Users & Role**.
2. Assign the **Employee** role (`leave.read` + `leave.apply`).
3. Link the Auth user to the HR employee with `link_employee_auth_user` (existing HR RPC / profile tooling).
4. Admin keeps Leave approvals (placeholder) and Holiday manage.

Do not mass-create Auth accounts for all employees without an agreed password/email process.

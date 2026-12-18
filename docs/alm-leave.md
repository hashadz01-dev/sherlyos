# ALM leave and holidays

## Casual leave

- Every active employee is seeded with **12** casual leave days for the current IST year (`leave_balances`).
- Until the approval chain ships, the UI always shows **entitled/entitled** (for example `12/12`). Pending applications do not reduce the chip.

## Leave & Applications (combined module)

- Path: `/alm/leave` — tabs for **Leave approvals** (Admin) and **Apply leave**.
- Permissions: `leave.apply` and/or `leave.approve` (`RequireAnyPermission`).
- Legacy `/alm/leave-approvals` redirects to `/alm/leave?tab=approvals`.
- Applications are stored as `pending`. Approve/reject UI is not built yet.

## Sidebar profile card

- Shown in the ALM sidebar immediately above **Leave & Applications** for every login that can open ALM leave/attendance.
- Loads own data via `alm_get_my_sidebar_profile` (today In/Out, casual leave balance, pending applications, shift).
- Unlinked logins still showcase the sign-in name and role. Punch and leave figures appear after Admin links the login to an HR employee.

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

1. Only **active** employees can get a login. Inactive HR rows are skipped.
2. Admin can use **Create logins** on `/employees` for every active unlinked employee.
3. Sign-in email is the employee email when one is stored. If none is stored, the login uses `{employee-code}@sherlysgroup.com` and that address is saved on the employee.
4. Starter password is the first four letters of the name plus `123#` (`Jeffin Pappachan` → `jeff123#`).
5. The Auth role follows designation (Sales Executive → Salesperson, Driver → Driver, Helper → Employee, and so on). Staff job roles include leave apply. Employee is only the leave-only role for titles with no operational job role.
6. Deactivating a non-admin employee also turns off the linked sign-in. Admin keeps Leave approvals and Holiday manage.

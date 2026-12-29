# ALM leave and holidays

## Casual leave

- Every active employee is seeded with **12** casual leave days for the current IST year (`leave_balances`).
- The UI shows **remaining/entitled** (for example `12/12`, then `11/12` after one approved day). Pending applications do not reduce the chip.
- **Driver**, **Helper**, **Sales Executive**, and **Store Keeper** leave is approved by **Rani Maijo**. Every other designation is approved by the **Admin** role.
- Employee profile and own Profile show **Leave approver** as that person’s name, or Admin.

## Leave & Applications (combined module)

- Path: `/alm/leave` — tabs for **Leave approvals** and **Apply leave**.
- Admin reviews office leave. Rani Maijo reviews Driver, Helper, Sales Executive, and Store Keeper leave.
- Pending leave shows as a rounded count on **Leave & Applications** in the sidebar and on the matching tab. One waiting application shows `1`. The same pending-count badge is used on other modules that have a work queue.
- Permissions: `leave.apply` and/or reviewer access (`RequireAnyPermission` plus `leave_can_review`).
- Legacy `/alm/leave-approvals` redirects to `/alm/leave?tab=approvals`.
- Approve writes used days. Reject leaves the balance unchanged. A person cannot review their own leave.

## Leave audit

- Path: `/alm/leave-audit`, opened from **ALM Overview** Actions (**Leave audit**) and from **Leave & Applications**. Hidden from the sidebar.
- Read-only history of leave sent for approval: who applied, dates, reason, routed approver (Rani Maijo or Admin), and who approved or rejected it.
- Filters: search, From/To, department, person, and status chips (All / Pending / Approved / Rejected / Cancelled). Default range is the current IST month.
- Admin sees every application. Rani Maijo sees field-designation leave plus her own. Other staff see their own rows.
- Loaded by `leave_list_audit`.

## Profile

- **Profile** (`/alm/profile`) opens from the shortcut at the bottom of the sidebar, with the person’s photo or initials. It is not listed again under ALM.
- Own Profile uses a pencil on the photo. The menu offers **Change picture** or **Add picture**, and **Remove picture** when a photo is set. After a picture is chosen, it opens centered in a circle and can be dragged left, right, up, or down and zoomed before save. Photos are JPEG, PNG, or WebP, up to 5 MB, and show on Profile and the sidebar shortcut.
- The page uses the same banner and card layout as the HR employee profile, and loads own data via `alm_get_my_profile`: photo, contact/work details, shift, today’s In/Out, casual leave, month punch-in calendar, and punch-in record. Today’s punch box and the attendance calendar sit at the top of the page, under the profile banner. Statutory, bank, and salary stay on the admin employee page.
- Profile shows today’s punch, the month calendar, and the punch-in record across every punch-in device. Out on those views follows the same shift-end window as Daily register: a second morning punch is not treated as punch-out.
- Own profile details sit in one **Profile** card (contact, personal, work, shift, and address). Shift hours appear there as **8:30 AM – 5:30 PM** unless HR recorded a different shift. The Employment, Shift & schedule, and Address cards are not shown. Date of exit, Work location, and Notes stay off this page.
- **Edit profile** on the banner opens a centered modal with the editable fields: name, phone, email, date of birth, gender, emergency contact, and address. Save writes those values via `alm_update_my_profile`. Designation, department, shift, and leave stay HR-controlled.
- Unlinked logins still showcase the sign-in name. Punch and leave figures appear after Admin links the login to an HR employee.
- Owner designation is leave-only: punch tiles and the punch-in table stay hidden.

## Owner designation

- Canonical designation **Owner** (leave-only). Excluded from ALM punch KPIs (active staff / pending punch).
- Admin can be mapped to an Owner HR row via `employees.auth_user_id` so Apply leave works without requiring punch attendance.
- Suggested on the employee form datalist.

## Holiday calendar

- Path: `/alm/holidays` (read: `leave.read`, manage: `leave.manage`).
- Monthly grid (Sundays marked as weekly offs; company holidays highlighted) plus a year list. Admin can add, edit, and delete holidays by clicking a day or using **Add holiday**.
- ALM Overview **Attendance trend** is month-to-date (1st → selected IST day). **No punch** is not counted on Sundays (weekly off) or company holidays unless the holiday is marked `office_working`.

## ALM Dash

- Path: `/alm/dash`. Sidebar label **ALM Dash**, listed above **Leave & Applications**.
- Attendance readers (`attendance.read`) pick an employee login and see that person’s month KPIs (present, ½ LOP, LOP, leave days, casual leave remaining/entitled), attendance calendar, selected-day punch-in records, punch-in graph, and attendance mix.
- The employee list defaults to linked logins. Clear **Show linked logins only** to include active staff without a login.
- Staff without attendance access see their own dashboard from `alm_get_my_profile`.
- Owner designation stays leave-only: punch KPIs, punch records, and graphs stay hidden.
- **Delivery attendance** is on ALM Dash for **Driver** and **Helper**. They record In, then Out, with a front-camera selfie. The photo is stamped with location, date, and time. The selfie is sent to Accounts and does not count as a punch until it is verified. After verification the selfie leaves ALM Dash; pending and rejected photos stay. A verified delivery Out counts even before the office punch-out window. Attendance readers can still open pending or rejected selfies for the selected day.
- **Attendance verification** is `/alm/attendance-verification` for Accounts. The date filter lists that IST day, with pending selfies at the top. Verify writes the punch at the selfie time. Reject sends the selfie back so the Driver or Helper can record it again. The sidebar shows the pending count.

## Staff calendar

- Path: `/alm/staff-calendar` (needs `attendance.read`). Optional `?emp=<employee-id>`.
- Left: searchable active staff (Owner / punch-exempt designations excluded). Right: month grid coloured by present / ½ LOP / LOP / leave / holiday / weekly off from punches, leave applications, and the holiday calendar.
- Each IST day’s punches stay on that day. Calendar In is the first punch. Out is shown only when a later punch falls in the shift-end window; a repeated morning punch-in, or a missing evening punch-out, leaves Out blank. The next day’s punch-in appears on the next day.

## Attendance config

- Path: `/alm/config` (needs `attendance.read`; Admin with `attendance.manage` can save).
- Mercy minutes default to **15**. Each employee gets **2** mercies per month, shared by late punch-in and early punch-out. A day with both delays uses two mercies.
- After those mercies are used, another delay inside the mercy window is **½ LOP**.
- Extra minutes after the mercy window default to **15**. A delay in that extra window is **½ LOP**. A longer delay is **full LOP**.
- No morning punch-in is full LOP. No evening punch-out is half LOP.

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

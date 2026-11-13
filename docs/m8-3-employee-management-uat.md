# M8.3 Employee Directory & Statutory Profile — UAT

**Status:** IMPLEMENTED — MIGRATION APPROVAL REQUIRED  
Do not mark PASS against owner cloud until
`supabase/migrations/20261113120000_hr_employees_directory.sql` is applied to the chosen database.

| ID | Scenario | Expected | Result |
|----|----------|----------|--------|
| EMP-01 | Open `/employees` with `employees.read` | Card directory loads (empty OK if no rows) | |
| EMP-02 | Search by name / code | Cards filter client-side | |
| EMP-03 | Filter designation / department / godown / status / login-linked | Filters combine with search | |
| EMP-04 | Click card | Navigates to `/employees/:id` profile | |
| EMP-05 | Add employee (`employees.manage`) | `/employees/new` creates HR row; **no** Auth user created | |
| EMP-06 | Edit employee | `/employees/:id/edit` updates identity/contact/shift | |
| EMP-07 | Deactivate from directory overflow | Soft status → inactive; no hard delete | |
| EMP-08 | Overnight shift end &lt; start | Saved; profile shows overnight duration | |
| EMP-09 | Unique employee code | Duplicate code rejected | |
| EMP-10 | Statutory tab without `employees.statutory.read` | Tab hidden | |
| EMP-11 | Statutory read permission | PAN/UAN/bank visible via RPC only | |
| EMP-12 | Statutory manage | Upsert succeeds; activity event has **no** PAN/bank values | |
| EMP-13 | Documents tab | Metadata list (may be empty); no public file URLs invented | |
| EMP-14 | Link login | Links unused Auth profile; unique constraint enforced | |
| EMP-15 | Unlink login | Clears `auth_user_id`; HR row remains | |
| EMP-16 | Users & Role unchanged | Create login still via Edge Functions; no HR auto-row | |
| EMP-17 | Import preview | `.xlsx`/`.csv` shows normalized designation + errors/duplicates | |
| EMP-18 | Import commit | Only after confirm; fails cleanly if migration not applied | |
| EMP-19 | Godown Manager (if later granted `employees.read`) | Sees assigned-branch employees only (RLS) | |
| EMP-20 | GST `/statutory` | Unchanged; still invoice config, not PF/ESI | |

## Notes

- Architecture: `docs/m8-3-employee-management-architecture.md`
- Migration file is additive and **unapplied** until you approve.
- Unit tests: `tests/unit/employees-m8-3.test.ts`

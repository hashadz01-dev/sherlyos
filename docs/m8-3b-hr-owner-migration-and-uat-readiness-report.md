# M8.3B — Owner HR migration & UAT readiness report

**Date:** 2026-11-13  
**Branch:** `main`  
**Target:** `ypkfondrkhkydkgovwup` (`https://ypkfondrkhkydkgovwup.supabase.co`)  
**App:** `http://127.0.0.1:5173/` (Vite connected to owner URL)

---

## A. Migration execution

| Item | Value |
|------|-------|
| Authorized file | `supabase/migrations/20261113120000_hr_employees_directory.sql` |
| Pre-apply SHA256 (M8.3A validated) | `EC50C44941F562E933A52FAB45915996C581733BCEDA74D0C6FF1D27745A1233` |
| Post-harden SHA256 (grant revoke fix in file) | `2E248376D907C6209AA6723C5F85093B166927F808D52DD2543B5887030AF18C` |
| Unrelated file | `20261113130000_require_cancellation_notes.sql` **NOT applied** |
| Project verified | `get_project_url` → owner URL match |
| Pre-apply tip | `20261113062658` (`require_cancellation_notes`) |
| HR already applied? | No (`employees` absent) |

### Backup verification

| Backup | SHA256 | Notes |
|--------|--------|-------|
| `backups/ypkfondrkhkydkgovwup-pre-m83a-20261113-121427-schema.sql` | `7357FF32…5F0C` | Matches M8.3A report |
| `backups/ypkfondrkhkydkgovwup-pre-m83a-20261113-121427-data.sql` | `72B4A61C…02AD` | Matches M8.3A report |
| `backups/ypkfondrkhkydkgovwup-pre-m83b-20261113-122744-schema.sql` | `7357FF32…5F0C` | Fresh pre-apply schema (identical to prior — schema unchanged) |

**Restore limitations:** dumps are schema/data oriented; Auth/Storage platform completeness not guaranteed from public dumps alone. Dashboard PITR remains the catastrophic recovery path.

### Preflight (live owner) vs baseline

| Metric | Baseline | Preflight | Match |
|--------|----------|-----------|-------|
| Auth users | 7 | 7 | YES |
| Profiles | 7 | 7 | YES |
| Stock cases | 254 | 254 | YES |
| HR table | absent | absent | YES |
| damage.stock_hold_ready | true | true | YES |
| dual_write | true | true | YES |
| aggregate_only_blocked | true | true | YES |
| SHORT_SHIPMENT_OPERATIONAL | false | false (frontend) | YES |

### Apply procedure (controlled)

1. Confirmed FORCE RLS / `row_security=off` still present in migration.
2. Held aside unrelated `20261113130000_*` temporarily during prep (restored to disk afterwards; never executed).
3. MCP `apply_migration` name `hr_employees_directory` initially received a **truncated** payload (permissions only) → recorded as version `20261113070112`.
4. Immediately executed **full** approved SQL via:
   `npx supabase db query --remote --file supabase/migrations/20261113120000_hr_employees_directory.sql --yes`
   - Start: `2026-11-13T12:31:23+05:30`
   - End: `2026-11-13T12:31:27+05:30`
   - Duration: **~3.7s**
   - Exit: **0**
5. `npx supabase migration repair --status applied 20261113120000 --linked --yes` so history includes the repo version exactly once as `20261113120000`.
6. Post-apply ACL harden (owner SQL): revoke default DELETE/TRUNCATE on HR tables from `authenticated` to match intent (also reflected in migration file for greenfield → checksum changed).

### Migration history (post)

| Version | Name |
|---------|------|
| `20261113070112` | `hr_employees_directory` (MCP partial then superseded by full SQL) |
| `20261113120000` | `hr_employees_directory` (repo file marker via repair) |

**Note:** Two history rows share the same logical name. Schema objects exist once. No third apply of DDL required.

---

## B. Database integrity (pre → post)

| Area | Before | After | Result |
|------|-------:|------:|--------|
| Auth users | 7 | 7 | PASS |
| Profiles | 7 | 7 | PASS |
| User roles | 7 | 7 | PASS |
| Branch assignments | 10 | 10 | PASS |
| Permissions | 81 | 83 | PASS (+statutory) |
| Role permissions | 132 | 134 | PASS (+admin statutory) |
| Stock cases | 254 | 254 | PASS |
| Stock balance rows | 10 | 10 | PASS |
| Ledger rows / qty | 22 / 254 | 22 / 254 | PASS |
| Lot cases | 254 | 254 | PASS |
| Orders | 7 | 7 | PASS |
| Invoice notes | 4 | 4 | PASS |
| Credit adjustments | 0 | 0 | PASS |
| Damage reports | 8 | 8 | PASS |
| Flags (3) | true/true/true | true/true/true | PASS |
| HR employees rows | — | 0 | PASS (empty) |
| Tables employees/shifts/statutory/documents/events | — | present | PASS |
| RPCs (9 HR) | — | present | PASS |

Dashboard after apply still shows **Cartons on hand 254** (browser).

---

## C. Security

| Check | Result |
|-------|--------|
| `employees.statutory.*` admin-only | PASS |
| No PAN columns on `employees` | PASS |
| `authenticated` SELECT on `employee_statutory` | **false** PASS |
| RLS policies on employees/shifts/documents/events | PASS |
| No DELETE policy on employees (soft deactivate) | PASS |
| Default CREATE ACL left DELETE on employees | **Found** → owner grants tightened to SELECT/INSERT/UPDATE; migration file updated for future |
| FORCE RLS + `row_security=off` in statutory/event definers | Present in applied SQL |
| Owner test create of employees | **NOT RUN** (no authorization for owner test writes) |
| Disposable security suite (M8.3A) | Prior PASS (reference) |

---

## D. Frontend (owner project, admin session)

| ID | Result | Evidence |
|----|--------|----------|
| EMP-F01 Directory `/employees` | PASS | Empty state; filters; Import + Add; Auth users **not** listed as HR cards |
| EMP-F02 Create without login | **NOT RUN on owner** | Form `/employees/new` loads; create not submitted (await separate write approval) |
| EMP-F03 Cards | NOT RUN | No HR rows yet |
| EMP-F04 Profile | NOT RUN | No HR rows yet |
| EMP-F05 Shift UI | PASS (form) | Shift fields 09:00–17:00, overnight note, weekday toggles on Add form |
| EMP-F06 Statutory | PENDING manual UAT | Requires created employee + role matrix in browser |
| EMP-F07 Linkage | PENDING manual UAT | |
| EMP-F08 Import preview | UI entry present | Import button visible; **commit not executed** |

Users & Role still lists all 7 Auth users (Admin, Jeffin, test roles) — regression smoke PASS.

---

## E. Regression / tooling

| Command | Result |
|---------|--------|
| `vitest run tests/unit/employees-m8-3.test.ts` | **11/11 PASS** |
| `oxlint` M8.3 paths | PASS (quiet) |
| `npm run typecheck` / `npm run build` | **FAIL** — unrelated `tests/unit/invoice-note.test.ts` `cancellation_reason` typing (invoice WIP) |
| Playwright / stock writes on owner | NOT RUN (forbidden) |
| Dashboard stock figure | 254 unchanged |

---

## F. Manual UAT readiness (EMP-01…20)

Use `docs/m8-3-employee-management-uat.md`.

| Status | Guidance |
|--------|----------|
| Migration on owner | DONE |
| Directory empty | Expected until Add/Import |
| Create/edit/statutory/link tests | Require business tester with Admin (+ statutory for EMP statutory cases) |
| Import commit | Remains blocked without separate approval |
| Real PAN/bank | Do not enter production secrets without approval |

All EMP-01…20 remain **NOT RUN** for business sign-off (agent smoke ≠ UAT PASS).

---

## G. Commit preparation (do not execute)

### Eligible (M8.3)

```
docs/m8-3-employee-management-architecture.md
docs/m8-3-employee-management-uat.md
docs/m8-3-hr-migration-baseline.md
docs/m8-3a-hr-migration-validation-report.md
docs/m8-3b-hr-owner-migration-and-uat-readiness-report.md
supabase/migrations/20261113120000_hr_employees_directory.sql
src/lib/employees/
src/features/administration/employees/EmployeesPage.tsx
src/features/administration/employees/EmployeeFormPage.tsx
src/features/administration/employees/EmployeeProfilePage.tsx
src/app/lazy-pages.ts
src/app/router.tsx
tests/unit/employees-m8-3.test.ts
package.json
package-lock.json
```

Suggested staging:

```powershell
git add docs/m8-3-employee-management-architecture.md docs/m8-3-employee-management-uat.md docs/m8-3-hr-migration-baseline.md docs/m8-3a-hr-migration-validation-report.md docs/m8-3b-hr-owner-migration-and-uat-readiness-report.md
git add supabase/migrations/20261113120000_hr_employees_directory.sql
git add src/lib/employees src/features/administration/employees/EmployeesPage.tsx src/features/administration/employees/EmployeeFormPage.tsx src/features/administration/employees/EmployeeProfilePage.tsx
git add src/app/lazy-pages.ts src/app/router.tsx
git add tests/unit/employees-m8-3.test.ts package.json package-lock.json
```

Suggested message:

`Add employee directory, HR profiles and secure statutory records`

### Exclude

- `supabase/migrations/20261113130000_require_cancellation_notes.sql`
- All damage / invoice / order cancellation WIP
- `backups/**`, `.env*`, `dist/`, Playwright reports

**Commit readiness:** **conditional** — M8.3 file set is coherent; full-repo typecheck/build still blocked by unrelated invoice-note WIP.

---

## H. Risks and defects

| Severity | Item | Action |
|----------|------|--------|
| Medium | Dual migration history rows (`20261113070112` + `20261113120000`) | Document only; schema complete; do not re-apply DDL |
| Medium | CREATE TABLE default ACL granted DELETE to authenticated | Hotfixed on owner; migration file updated (new SHA) |
| Medium | Full typecheck/build fail on invoice cancellation WIP | Exclude from M8.3 commit; fix separately |
| Low | Empty-state copy referenced migration before apply | Copy updated |
| Info | Owner EMP create/statutory browser tests not executed | Await write/UAT authorization |

---

## I. Final verdict

**OWNER MIGRATION APPLIED — READY FOR MANUAL UAT**

Also: **READY FOR MANUAL COMMIT — BUSINESS UAT PENDING** (M8.3 paths only; full build conditional on unrelated WIP).

Agent did **not** commit, push, deploy, import employees, or apply `20261113130000_*`.
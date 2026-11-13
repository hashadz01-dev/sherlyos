# M8.3A — HR migration validation report

**Date:** 2026-11-13  
**Branch:** `main`  
**Owner project:** `ypkfondrkhkydkgovwup`  
**Migration:** `supabase/migrations/20261113120000_hr_employees_directory.sql`  
**SHA256:** `EC50C44941F562E933A52FAB45915996C581733BCEDA74D0C6FF1D27745A1233`

**Owner cloud migration:** NOT applied (awaiting explicit approval).

---

## 1. Implementation audit

### M8.3 files (eligible)

| Path | Change |
|------|--------|
| `docs/m8-3-employee-management-architecture.md` | added |
| `docs/m8-3-employee-management-uat.md` | added |
| `docs/m8-3-hr-migration-baseline.md` | added (this baseline) |
| `supabase/migrations/20261113120000_hr_employees_directory.sql` | added (+ FORCE-RLS hardening for statutory/events) |
| `src/lib/employees/{api,rules,import}.ts` | added |
| `src/features/administration/employees/EmployeesPage.tsx` | replaced (HR directory) |
| `src/features/administration/employees/EmployeeFormPage.tsx` | added |
| `src/features/administration/employees/EmployeeProfilePage.tsx` | added |
| `src/app/lazy-pages.ts` | routes |
| `src/app/router.tsx` | `/employees`, `/new`, `/:id`, `/:id/edit` |
| `tests/unit/employees-m8-3.test.ts` | added |
| `package.json` / `package-lock.json` | `xlsx` dependency |

### Separations confirmed

- HR `public.employees` ≠ Auth `profiles`
- Create employee does not create Auth user (validated EMP-F01 + REG-AUTH-USERS)
- Optional unique `auth_user_id` link
- Users & Role / Edge Functions untouched
- GST `/statutory` untouched
- Role/godown assignment removed from `/employees` UI

### Unrelated dirty tree (EXCLUDE from M8.3 commit)

Damage editor/e2e, invoice/order cancellation-reason WIP, `supabase/migrations/20261113130000_require_cancellation_notes.sql` (owner already has `20261113062658`), assorted test file edits.

### DB objects introduced (migration)

Tables: `employees`, `employee_shifts`, `employee_statutory`, `employee_documents`, `employee_events`  
Permissions: `employees.statutory.read/manage` → admin  
RPCs: create/update/set_hr_active, shift upsert, statutory get/upsert, link/unlink, import batch  
RLS: directory scoped; statutory no client grants; events insert via definer only

### Existing objects modified

- `permissions` / `role_permissions` inserts only (admin statutory grants)
- No stock/GST/flag mutations
- Preserves existing `set_employee_active` (profiles)

### Security implications

- Statutory secrets only via gated SECURITY DEFINER RPCs
- Hardening added: `set_config('row_security','off',true)` in event writer + statutory RPCs under FORCE RLS
- Audit/events forbid PAN/bank values (validated)

---

## 2. Owner database baseline

See `docs/m8-3-hr-migration-baseline.md`. Key: 7 auth users / 7 profiles; stock qty 254; flags damage hold + dual-write + aggregate-only blocked all `true`; HR table absent.

---

## 3. Backup and restore

| Item | Value |
|------|-------|
| Schema dump | `backups/ypkfondrkhkydkgovwup-pre-m83a-20261113-121427-schema.sql` (1,934,248 bytes) |
| Schema SHA256 | `7357FF32BE671DA52C9B85CE3F4B88F76971D146BF078763D5C74DA67ABD5F0C` |
| Data dump | `backups/ypkfondrkhkydkgovwup-pre-m83a-20261113-121427-data.sql` (756,815 bytes) |
| Data SHA256 | `72B4A61C5C156A24D065C40C708E2797625E66F27EFD69B4E0CA64A6B0F002AD` |
| Source | Owner linked project via `supabase db dump` |
| Disposable env | Docker `supabase_db_sherlyos_m82c` DB `cloud_pre_m83a_restore` |

### Restore limitations (documented)

1. Empty DB restore lacked `auth`/`extensions`/`storage` platform schemas → used TEMPLATE from prior m82 restore shell, then verified public counts matched owner.
2. Full Auth dump incompatible with stub `auth.users` DDL → seeded 7 `auth.users` rows from profiles (emails preserved) for FK/link tests.
3. Storage buckets/objects not restored (platform schema incomplete).
4. Auth passwords/sessions not used for HTTP login tests on disposable DB.
5. Migration history table absent on disposable clone.

**Representativeness for HR migration:** public operational counts and flags matched owner; Auth identity set for link tests; sufficient to validate additive HR DDL/RLS/RPC. Not a bit-identical platform clone.

---

## 4. Migration validation

### SQL safety review

| Check | Result |
|-------|--------|
| Additive CREATE TABLE / indexes | PASS |
| No DROP of users/profiles/stock | PASS |
| No ledger writers / inventory updates | PASS |
| No feature-flag writes | PASS |
| No GST issuance changes | PASS |
| Permissions additive (admin statutory only) | PASS |
| SECURITY DEFINER + revoke anon | PASS (hardened) |
| Idempotent-ish (`IF NOT EXISTS`, `drop policy if exists`) | PASS |
| Defect found | FORCE RLS on statutory/events with no policies → fixed with `row_security=off` in definers |

### Isolated apply

`psql -v ON_ERROR_STOP=1 -f 20261113120000_hr_employees_directory.sql` on `cloud_pre_m83a_restore` → **EXIT 0**.  
Tables, 4 employees.* permissions, RPCs present. Owner still `hr_on_owner=false`.

---

## 5. Security audit

| Test | Result | Evidence |
|------|--------|----------|
| Directory table has no PAN/bank columns | PASS | SEC-DIR-NO-STAT-COLS |
| Direct `employee_statutory` select denied | PASS | permission denied |
| Store Keeper cannot create | PASS | not authorized |
| Accounts cannot get statutory | PASS | not authorized |
| Admin can upsert/get statutory | PASS | EMP-F04-ADMIN |
| Events metadata has no PAN/bank | PASS | SEC-AUDIT-NO-PAN |
| Anon cannot create | PASS | SEC-ANON |
| Auth link uniqueness | PASS | SEC-LINK-UNIQUE |
| GM/Sales `employees.read` | false / 0 rows | NOTICE GM_VISIBLE=0 SALES_VISIBLE=0 |
| Statutory perms admin-only | PASS | role_permissions query |

---

## 6. Functional tests (disposable DB)

| ID | Result |
|----|--------|
| EMP-F01 Create without login | PASS (Auth users 7→7) |
| EMP-F02 Profile fields | PASS (via create+update designation) |
| EMP-F03 Overnight shift 22:00–06:00 | PASS |
| EMP-F04 Statutory authz | PASS |
| EMP-F05 Edit | PASS |
| EMP-F06 Link user | PASS |
| EMP-F07 Unlink preserves Auth | PASS |
| EMP-F08 Deactivate | PASS |
| EMP-F09 Duplicate code | PASS |
| EMP-F10/11 Import batch + dup handling | PASS (1 imported; dup failed inside batch) |
| EMP-F12 Navigation | PASS at code/router level (`/employees`, `/new`, `/:id`, `/:id/edit`) — UI UAT after owner apply |
| EMP-F13 Responsive | NOT RUN (deferred to manual UAT EMP-01…20) |

Unit: `tests/unit/employees-m8-3.test.ts` — **11/11 PASS**.

---

## 7. Regression

| Check | Result |
|-------|--------|
| Auth users unchanged by HR ops | PASS 7→7 |
| Profiles unchanged | PASS 7→7 |
| Stock qty unchanged | PASS 254→254 |
| Flags unchanged | PASS |
| Owner cloud untouched | PASS (`employees` absent) |
| Full `tsc -b` / `npm run build` | **FAIL** — unrelated `tests/unit/invoice-note.test.ts` `cancellation_reason` typing from WIP cancellation-notes changes (not M8.3) |
| oxlint M8.3 paths | PASS (quiet) |
| Playwright / DSV stock writes on owner | NOT RUN (forbidden on owner; no stock writes) |

---

## 8. Pre/post comparison (disposable)

| Area | Before | After | Result |
|------|-------:|------:|--------|
| Auth users | 7 | 7 | PASS |
| Profiles | 7 | 7 | PASS |
| User roles | 7 | 7 | PASS |
| Godown assignments | 10 | 10 | PASS |
| Stock balance qty | 254 | 254 | PASS |
| Ledger qty sum | 254 | 254 | PASS |
| Lot qty | 254 | 254 | PASS |
| Orders | 7 | 7 | PASS |
| Receipts | 7 | 7 | PASS |
| Invoice notes | 4 | 4 | PASS |
| Damage | 8 | 8 | PASS |
| damage.stock_hold_ready | true | true | PASS |
| dual_write_enabled | true | true | PASS |
| aggregate_only_blocked | true | true | PASS |
| HR employees | 0 | 3 (test) | PASS (expected) |
| Permissions | 81→83 | +2 statutory | PASS |
| Role permissions | 132→134 | +2 admin | PASS |

---

## 9. Issues found

| Severity | Issue | Fix | Retest |
|----------|-------|-----|--------|
| High | FORCE RLS on statutory/events blocked non-bypass definers in principle | Added `set_config('row_security','off',true)` after authz checks in writer + statutory RPCs | PASS EMP-F01/F04 + events |
| Medium | Working tree typecheck broken by unrelated cancellation_reason WIP | Exclude from M8.3 commit; fix separately | N/A to HR |
| Low | Disposable Auth dump not fully restorable into stub auth schema | Seeded auth.users from profiles; documented limitation | Link tests PASS |
| Info | Unrelated dirty files present | Do not stage | — |

---

## 10. Owner migration plan (DO NOT EXECUTE until approved)

**Target:** `ypkfondrkhkydkgovwup`  
**File:** `20261113120000_hr_employees_directory.sql`  
**Checksum:** `EC50C44941F562E933A52FAB45915996C581733BCEDA74D0C6FF1D27745A1233`

1. Confirm backups above (or Dashboard PITR) still available.
2. Re-read owner baseline counts (auth 7, stock 254, flags).
3. Re-verify checksum of migration file.
4. Apply **only** this migration (MCP `apply_migration` name `hr_employees_directory` **or** SQL Editor) — do **not** apply `20261113130000_*`.
5. Confirm `schema_migrations` contains `20261113120000`.
6. Validate: `to_regclass('public.employees')`, statutory permissions, RPC list.
7. Security smoke: admin create employee; accounts denied statutory; stock qty still 254; flags unchanged.
8. Open `http://127.0.0.1:5173/employees` for EMP-01…20.
9. **No** workbook auto-import; **no** real statutory secrets without authorization.

**Locks/downtime:** short DDL; additive; expect seconds, not inventory lock.

**Rollback:** DROP HR tables/functions/permissions (manual reverse SQL) or Dashboard PITR to pre-apply recovery point. Prefer forward-fix; HR tables empty initially.

**Remaining risks:** disposable Auth was stub-seeded (owner Auth is real); first cloud apply still needs post-check of `auth.uid()` JWT path for RPCs (same pattern as existing admin RPCs).

### Explicit approval checkpoint

Stop. Wait for owner text approving cloud apply of **only** `20261113120000_hr_employees_directory.sql`.

---

## 11. Git commit preparation (manual; agent did not commit)

### Stage these

```
docs/m8-3-employee-management-architecture.md
docs/m8-3-employee-management-uat.md
docs/m8-3-hr-migration-baseline.md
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

Suggested message: `Add HR employee directory and secure statutory profiles`

### Exclude

- `backups/**`
- `.env*`
- damage/invoice/order WIP
- `supabase/migrations/20261113130000_require_cancellation_notes.sql`
- `dist/`, Playwright reports

**Note:** Full-repo `tsc -b` currently fails on unrelated invoice-note test; M8.3 unit tests pass. Prefer committing M8.3 paths only, or fix cancellation_reason typing first for a green full build.

---

## 12. Final verdict

**READY FOR OWNER MIGRATION APPROVAL**

- Isolated migration apply + security/functional SQL suite: PASS  
- Owner cloud: untouched  
- Manual business UAT EMP-01…20: **pending** (after approve + apply)  
- Manual commit: prepared (M8.3 file set); not performed by agent  
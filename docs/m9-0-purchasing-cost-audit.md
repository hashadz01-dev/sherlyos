# M9.0 — Purchasing & Cost: audit and implementation-readiness report

Status: **read-only audit complete. Awaiting owner approval. No code, migration, or database change was made.**
Date of audit: 3 Dec 2026.

Legend: **[V]** verified in the repository today. **[P]** proposed, not built.

---

## 1. Current repository status [V]

| Item | Finding |
|---|---|
| Branch | `main`, in sync with `origin/main` |
| HEAD | `0b50ecb` "Email Inbox added" |
| Working tree | One modified file: `dev-dist/sw.js` (generated PWA output, not source). Nothing else is uncommitted. |
| Migrations | 164 files in `supabase/migrations`; applied-to-cloud copies mirrored in `docs/cloud-applied-migrations` |
| Edge Functions | `create-employee`, `delete-employee`, `update-employee`, `gmail-inbox`, `send-shop-document`, `_shared` |
| CI | One workflow only (`deploy-uat-netlify.yml`). **CI does not run tests.** |
| Scheduled jobs | **None** (no `pg_cron`, no scheduled function, no cron workflow) |
| Local database tooling | Docker CLI 29.8.2 is installed but the **Docker daemon is not running** (`dockerDesktopLinuxEngine` pipe missing). Local Supabase, SQL tests and concurrency tests cannot run until Docker Desktop is started. |
| Existing purchasing data | **Greenfield.** No migration mentions expense, petty cash, ticket, reimbursement or recurring. |

## 2. Existing architecture assessment [V]

- **Frontend:** Vite, React 19, strict TypeScript, React Router 8, TanStack Query 5, react-hook-form + zod, shadcn/Radix, Tailwind 4, recharts, jspdf + jspdf-autotable, xlsx, sonner, zustand. No drag-and-drop library is installed.
- **Module pattern (Refill is the closest model):** `src/features/<module>` for screens, `src/lib/<module>/{api,rules}.ts` for typed RPC wrappers (`callRpc` from `@/lib/masters/api`) and pure rules, `src/lib/rpc/user-error.ts` for error text.
- **Database pattern:** tables have RLS enabled; writes go through `security definer` functions (`set search_path = ''`) that call `app_private.assert_*` guards; each workflow has an append-only `*_events` table, an optimistic `version` column, an idempotency key (`app_private.clean_idempotency_key`), and a sequence-based reference such as `RF-…`. Audit goes through `app_private.write_audit` into `audit_logs`.
- **Storage:** private buckets with `storage.objects` policies (pattern: `stock-damage-evidence`, `employee photos`, dispatch POD, receipt proof).
- **Exports:** CSV is produced server-side by an RPC that enforces permissions (`src/lib/reports/api.ts`, `ExportButton.tsx`); PDFs are built client-side with jspdf from permission-checked data.
- **Tests:** Vitest unit (`tests/unit`), jsdom integration (`tests/integration`), Playwright e2e (`tests/e2e`), SQL scripts and Node concurrency scripts in `supabase/tests` (`phase_*.sql` / `.mjs`).
- **PWA:** `vite-plugin-pwa` with `navigateFallback: /index.html`.
- **Rules from `docs/database-migration-strategy.md`:** RLS in the same migration as the table; no broad table writes for financial actions; multi-row workflow steps through transactional functions; never edit an applied migration.

## 3. Roles and permission compatibility [V]

- Roles table codes: `admin`, `accounts`, `godown_manager`, `salesperson`, `delivery_person`, `store_keeper`, plus `office_manager` (added in `20261125180000`).
- Permission check: `app_private.has_permission(code)`; frontend mirror `useAccess().can(code)`; route guards `RequirePermission` / `RequireAnyPermission`.
- **"Godown" is the `branches` table.** Scope: `user_branch_assignments` plus `app_private.can_work_at_branch(branch)`, which is company-wide for `branches.access_all` (Admin), `accounts.godowns.all`, `office_manager.godowns.all`, and the Store Keeper and Delivery Person company-wide grants.
- Admin already holds `refill.approve`, `audit.read`, `operations.monitor`.
- Accounts grants are listed in `src/lib/access/navigation-visibility.ts` (no finance-specific permission exists yet).
- **Compatibility result:** fits without a parallel auth system. New `purchasing.*` permission codes and grants are needed. `can_work_at_branch` has been redefined by several migrations; **do not redefine it** — call it only.
- **Gap:** Accounts and Office Manager are company-wide across godowns today. The spec says Office Manager must not see unauthorized records, so Purchasing & Cost needs its own scope permission instead of reusing `office_manager.godowns.all` for visibility (see section 14 and decision D4).

## 4. Office Manager availability [V]

Exists. Current grants: `deliveries.assign`, `dispatch.view`, `office_manager.godowns.all`, `operations.monitor`, `shops.read`, `vehicles.view`. It has no finance, approval or stock-mutation permission, so adding ticket-raising permissions does not widen anything dangerous.

## 5. Reusable infrastructure

| Area | Reuse [V] | Missing [V] |
|---|---|---|
| DB access control | `roles`, `permissions`, `role_permissions`, `has_permission`, `can_work_at_branch`, `branches`, `profiles` (`full_name`, `employee_code`) | purchasing permissions |
| DB helpers | `set_updated_at`, `clean_idempotency_key`, `write_audit`, `audit_logs`, `app_configuration` | financial-year helper |
| Suppliers | `suppliers(id, name, phone, email, is_active)` | **no GSTIN column**; payee free-text must be stored on the transaction |
| Storage | private-bucket + `storage.objects` policy pattern | bucket for purchasing documents |
| UI | `ModulePage`, `PageHeader`, `RecordTable`, `DataTable`, `MetricCard`, `StatusBadge`, `FilterBar`, `SegmentedTabs`, `EmptyState`, `LoadingState`, `AppModal`, `PhotoAttachFields`, `RequirePermission` | Kanban board (no DnD library), sidebar count badges |
| Reports | server CSV RPC pattern, jspdf PDFs, recharts | none for this module |
| Notifications | `TopBar` bell exists but is a **static placeholder** ("No notifications right now.") with no data source | notification table, read state, delivery |
| Scheduling | none | scheduler for recurring occurrences |

## 6. Sidebar architecture (exactly five entries) [P]

`NavGroup` (in `src/types/navigation.ts`) is a closed union and `groupIcons` in `SidebarNav.tsx` is an exhaustive record, so a new group needs three small edits: the union, `navigationGroups`, and `groupIcons`. Group name: **Purchasing & Cost**.

| # | Label | Route | Visible when |
|---|---|---|---|
| 1 | Overview | `/purchasing` (`end: true`) | any `purchasing.*` access permission |
| 2 | Tickets | `/purchasing/tickets` | ticket create/read permission |
| 3 | Approvals | `/purchasing/approvals` | `purchasing.approve` (count badge) |
| 4 | Petty Cash | `/purchasing/petty-cash` | petty cash read/manage/request |
| 5 | Recurring Costs | `/purchasing/recurring` | `purchasing.recurring.read` or manage |

- `isKnownAppPath` derives valid prefixes from `navigationItems`, so no separate registration is needed.
- `end: true` on Overview prevents it from staying highlighted on child routes.
- Count badge needs a new optional field on `AppNavItem` and one small RPC; no other nav code changes.
- A unit test will assert the group contains exactly these five labels and that no Daily Expenses, Vendors, Budgets, Reports, Settings, Purchases or Procurement entry exists.
- Category management is an Admin-only inline dialog inside Tickets, not a route.

## 7. Ticket lifecycle and transition matrix [P]

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: requester submits
  draft --> cancelled: requester
  submitted --> under_review: Admin opens review
  submitted --> approved: Admin
  submitted --> rejected: Admin
  submitted --> on_hold: Admin (reason)
  under_review --> approved: Admin
  under_review --> rejected: Admin
  under_review --> on_hold: Admin (reason)
  on_hold --> submitted: requester resubmits
  approved --> in_progress: assignee starts
  approved --> cancelled: Admin
  in_progress --> expense_pending: assignee marks fulfilled (financial ticket)
  in_progress --> closed: Admin verifies (non-financial ticket)
  expense_pending --> financial_verification_pending: Accounts records expense
  financial_verification_pending --> closed: Admin verifies
  financial_verification_pending --> expense_pending: Admin returns for correction
  rejected --> [*]
  closed --> [*]
  cancelled --> [*]
```

| From | To | Who | Server checks |
|---|---|---|---|
| draft | submitted | requester | required fields, scope allowed for requester, version |
| draft | cancelled | requester | status = draft |
| submitted | under_review / approved / rejected / on_hold | Admin | not the requester; row locked; decision is an immutable approval revision |
| on_hold | submitted | requester | clarification comment present |
| approved | in_progress | assignee or Admin | assignee set |
| in_progress | expense_pending | assignee | financial ticket only |
| in_progress | closed | Admin | non-financial ticket only; no expense records exist |
| expense_pending | financial_verification_pending | Accounts | at least one expense; total ≤ approved maximum |
| financial_verification_pending | closed | Admin | not the recorder of the expenses; unpaid balance shown and recorded in the event |
| financial_verification_pending | expense_pending | Admin | reason |

Drag-and-drop is **not** proposed for M9.1 (no library, and the spec forbids bypassing approval). Cards carry explicit action buttons that call the same server functions. A reapproval for an over-limit expense does not change ticket state; it opens an approval request and blocks further recording.

## 8. Centralized Admin approval architecture [P]

- `pc_approvals` — one row per thing needing a decision: `approval_type` (ticket, quick_expense, expense_revision, reimbursement, petty_cash_allocation, petty_cash_topup, recurring_plan, recurring_revision, financial_correction), `subject_table`, `subject_id`, `requested_amount`, `requested_by`, `status`, `version`.
- `pc_approval_decisions` — **append-only** (update/delete blocked by trigger): revision, decision, approved amount, maximum authorized amount, validity from/to, decided_by, decided_at, remarks. Unique `(approval_id, revision)` prevents duplicate or concurrent decisions.
- One function `pc_decide_approval(...)` locks the approval row, rejects self-approval (`decided_by <> requested_by`), appends the decision, then calls the owning domain's transition function. Approval never posts money.
- The authoritative spending authorization is the latest approved decision for the subject.
- Pending count and pending amount come from one read RPC that also feeds the sidebar badge.

## 9. Accounts expense and payment architecture [P]

- `pc_expenses` — the single authoritative expense register. Columns include `voucher_no` (unique, sequence-based), `expense_date`, `source_type` (ticket, quick, petty_cash, recurring, reimbursement), `source_id`, category, branch scope, payee name and optional `supplier_id`, `payee_gstin`, `invoice_no`, `amount numeric(14,2)`, `tax_amount`, `paid_amount`, verification status, `reversal_of_id`, `retrospective` flag. Constraints: `amount >= 0`, `paid_amount between 0 and amount`; outstanding = amount − paid_amount.
- `pc_payments` — one row per payment: method (cash, petty_cash, upi, bank_transfer, card, cheque, employee_reimbursement), reference, paid_on, amount, `idempotency_key` unique, partial unique on `(method, reference)` where reference is present.
- `pc_payment_allocations` — maps a payment to expense rows so one payment can settle several expenses; sum of allocations must equal the payment amount.
- Posting functions lock the ticket or expense row, check the ticket's total recorded expense ≤ approved maximum, and reject payment against rejected or unauthorized spending.
- Verified rows are immutable (trigger). Corrections create reversal rows that link to the original.
- Quick Expense Entry creates a ticket with `kind = quick_expense`; an expense date earlier than submission marks it `retrospective`.
- No bank APIs, no GST credit logic: tax fields are stored as data only.

## 10. Petty cash ledger architecture [P]

- `pc_petty_cash_accounts` — reference, `branch_id` (godown or office scope), custodian, low-balance threshold, active flag, and a cached `ledger_balance` that only posting functions may change (`check >= 0`).
- `pc_petty_cash_ledger` — append-only: `entry_type` (opening, topup, expense, refund, reversal, adjustment), amount, running balance, `approval_id`, `expense_id`, transfer reference, `idempotency_key` unique, recorded_by. Unique `expense_id` for expense debits guarantees each petty cash expense links to exactly one register row. Unique `approval_id` for transfers prevents posting one approval twice.
- Allocation and top-up requests are approval requests; **approval does not change balance**. A separate `pc_record_petty_cash_transfer` function (Accounts) credits the ledger only against an approved, not-yet-transferred decision.
- Expense posting locks the account row (`select … for update`), requires balance ≥ amount, inserts the central expense and the ledger debit in one transaction.
- `pc_petty_cash_reconciliations` — expected balance (read from the ledger at count time), counted cash, difference, explanation, evidence, review status. Recording a difference **never** touches the ledger; a correction goes through a `financial_correction` approval and an `adjustment` ledger entry.
- Balance can always be re-derived from the ledger; a reconciliation test compares the cached value to the ledger sum.

## 11. Recurring cost architecture [P]

- `pc_recurring_plans` — reference, name, category, payee, scope, frequency (monthly, quarterly, half_yearly, yearly, custom_interval_months), expected amount, maximum approved amount, start date, next due, renewal date, approval validity, responsible employee, status (draft, pending_approval, active, on_hold, paused, expired, cancelled).
- `pc_recurring_occurrences` — unique `(plan_id, due_date)`, deterministic reference such as `RC-0007-2027-02`. An occurrence is a **payable draft**, not an expense and not paid.
- Due dates are computed from the **start date plus n intervals** (not from the previous due date) so 31 Jan → 28 Feb → 31 Mar does not drift; leap years and financial-year boundaries are covered by tests.
- `pc_generate_recurring_occurrences(as_of date)` is idempotent (`insert … on conflict do nothing`) and safe to re-run after a failure.
- Scheduler: Supabase Cron (`pg_cron`) calling that function daily is the proposed approach. It requires enabling the extension on the cloud project, which is an owner-approved production step. Until then Accounts gets a manual "Generate due occurrences" action that calls the same function.
- An occurrence becomes an expense only when Accounts records the actual amount; the amount is checked against the plan maximum and validity. Increases, scope changes or extension past validity create a `recurring_revision` approval and block recording until decided.
- Forecast (commitments) and actual expenditure are always shown separately.

## 12. Overview and reporting architecture [P]

- All numbers come from read RPCs over `pc_expenses`, `pc_payments`, tickets and recurring plans. The frontend does no money math.
- Definitions, each shown with its date basis: **Requested** (submitted tickets' estimate, by submission date), **Approved commitment** (approved maximum minus recorded, by approval date), **Recorded expenditure** (`pc_expenses`, by expense date), **Paid** (payments, by payment date), **Outstanding** (recorded − paid, as of now).
- Petty cash top-ups and allocations are fund transfers and never create expense rows; petty cash expenses appear once, through the central register.
- Financial year helper (SQL and TypeScript), April–March (decision D5).
- Internal tabs: Summary, Expense Register, Payment History, Godown-wise, Reports. Charts use recharts.
- CSV: server RPC (same permission and scope checks as on-screen). PDF: jspdf built from the same RPC result.
- Unavailable data renders as "unavailable", never as zero.

## 13. Proposed database relationship model [P]

```mermaid
erDiagram
  branches ||--o{ pc_tickets : scope
  profiles ||--o{ pc_tickets : requester
  pc_categories ||--o{ pc_tickets : category
  pc_tickets ||--o{ pc_ticket_items : has
  pc_tickets ||--o{ pc_ticket_comments : has
  pc_tickets ||--o{ pc_ticket_attachments : has
  pc_tickets ||--o{ pc_ticket_events : history
  pc_approvals ||--o{ pc_approval_decisions : revisions
  pc_tickets ||--o{ pc_expenses : "source ticket"
  pc_expenses ||--o{ pc_payment_allocations : settled_by
  pc_payments ||--o{ pc_payment_allocations : allocates
  branches ||--o{ pc_petty_cash_accounts : scope
  pc_petty_cash_accounts ||--o{ pc_petty_cash_ledger : entries
  pc_expenses ||--o| pc_petty_cash_ledger : "one debit"
  pc_petty_cash_accounts ||--o{ pc_petty_cash_reconciliations : counts
  pc_recurring_plans ||--o{ pc_recurring_occurrences : generates
  pc_recurring_occurrences ||--o| pc_expenses : "when recorded"
  suppliers ||--o{ pc_expenses : optional_payee
```

About 18 tables with the `pc_` prefix (categories, tickets, items, comments, attachments, events, approvals, decisions, expenses, payments, allocations, petty cash accounts, ledger, reconciliations, recurring plans, occurrences, notifications, plus request details for petty cash allocation). All money is `numeric(14,2)`. No foreign keys from existing tables to these.

## 14. RLS and permission matrix [P]

Rule: `authenticated` has **no insert/update/delete** on any `pc_*` table; every write is a `security definer` function guarded by `assert_*`. Select policies only.

| Capability | Godown Mgr | Office Mgr | Accounts | Admin |
|---|---|---|---|---|
| Raise ticket | own godown(s) | office scope | yes | no (see D2) |
| See tickets | own + assigned godown | own + office | all godowns | all |
| Comment, attach | on visible tickets | same | same | same |
| Approve / reject / hold | no | no | no | **yes** (not own) |
| Update fulfilment | if assigned | if assigned | if assigned | yes |
| Record expense, payment | no | no | **yes** | no |
| Verify expense / close | no | no | no | **yes** (not recorder) |
| Petty cash request | yes | yes | yes | no |
| Petty cash ledger post, reconcile | no | no | **yes** | review |
| Recurring plan create / record | no | no | **yes** | approve |
| Category manage | no | no | no | **yes** |
| Overview and exports | own-godown summary | office summary | all | all |

New permission codes (all `purchasing.*`): `access`, `ticket.create`, `ticket.read_all`, `ticket.fulfil`, `approve`, `expense.record`, `payment.record`, `expense.verify`, `pettycash.request`, `pettycash.manage`, `pettycash.review`, `recurring.manage`, `category.manage`, `report.read`, `report.godown`.

## 15. Integration boundaries [P]

- No write, trigger, foreign key or view change touches `stock_*`, lots, inventory ledger, receiving, refill, dispatch, delivery, damage, invoice or credit-adjustment tables. No existing RPC is edited.
- Read-only dependencies only: `branches`, `profiles`, `roles`/`permissions`, `suppliers`, `audit_logs` (write via `write_audit`).
- Stock Receiving and Stock Refill stay as they are. Procurement of saleable goods stays in Refill and Receiving; this module records operational spending only.
- Regression guard: a SQL test records stock-table row counts and balances before and after the full ticket-to-payment flow, and a static test fails if a Purchasing & Cost migration references a stock writer.

## 16. Proposed files and migrations [P]

Migrations (applied locally first, cloud only after owner approval):
- `…_m9_1_purchasing_foundation.sql` — permissions and grants, categories, tickets, items, comments, attachments, events, storage bucket and policies, ticket RPCs, scope helper.
- `…_m9_2_purchasing_approvals.sql`
- `…_m9_3_purchasing_expenses_payments.sql`
- `…_m9_4_purchasing_petty_cash.sql`
- `…_m9_5_purchasing_recurring.sql`
- `…_m9_6_purchasing_reporting.sql`
- `…_m9_7_purchasing_notifications.sql`

Frontend:
- `src/features/purchasing/{overview,tickets,approvals,petty-cash,recurring}/…`
- `src/lib/purchasing/{api.ts,rules.ts,money.ts,financial-year.ts,labels.ts}`
- Edits to `src/app/navigation.ts`, `src/types/navigation.ts`, `src/components/layout/SidebarNav.tsx`, `src/app/router.tsx`, `src/lib/access/navigation-visibility.ts`.

Tests: `tests/unit/purchasing-*.test.ts(x)`, `supabase/tests/m9_*.sql` and `m9_*_concurrency.mjs`, `tests/e2e/purchasing-*.spec.ts`.

## 17. Milestone dependencies

M9.0 audit → M9.1 foundation → M9.2 approvals → M9.3 expenses and payments → M9.4 petty cash (needs M9.2 approvals and M9.3 expense register) → M9.5 recurring (needs M9.2 and M9.3) → M9.6 overview and reports (needs M9.3–M9.5 data) → M9.7 notifications (needs all event sources) → M9.8 security, regression and UAT. Notification infrastructure (a minimal table and bell data source) is the one new platform piece and is scheduled in M9.7, with sidebar pending-count badge handled in M9.2.

## 18. Risks and unresolved business decisions

Risks:
- **R1** Docker daemon not running blocks local SQL, RLS and concurrency testing. Must be started before M9.1 database work.
- **R2** CI runs no tests, so regressions are caught only by local runs.
- **R3** Several unit and integration tests already fail for unrelated reasons (dispatch, refill, damage, lot-reconciliation, delivery-note handover). A baseline run must be recorded before M9.1 so new failures are distinguishable.
- **R4** `can_work_at_branch` is company-wide for Accounts and Office Manager, which conflicts with the spec's Office Manager restriction unless a separate purchasing scope is used.
- **R5** Existing notification bell has no backend; M9.7 needs a small platform addition.
- **R6** No scheduler exists; recurring generation needs `pg_cron` (production setup) or a manual fallback.
- **R7** `suppliers` has no GSTIN, so GSTIN is stored per transaction, not on the supplier.

Decisions needed from the owner:
- **D1** Petty cash small expenses: is an approved petty cash account a **standing authorization up to a per-expense limit**, or does every expense need a ticket? (Recommended: standing authorization with a limit; above it needs a ticket; anything unapproved is flagged retrospective.)
- **D2** Admin's own spending: Admin is not a ticket creator. Confirm Admin raises nothing, or define a rule.
- **D3** Who does "financial verification" and closes tickets? (Recommended: Admin, never the person who recorded the expense.)
- **D4** Office scope: is there an "Office" row in `branches`, or do office tickets use a null-branch scope? Should Office Manager see all godown tickets or only own and office?
- **D5** Financial year April–March? (Assumed.)
- **D6** Closing a ticket with an unpaid balance: allowed with a visible "closed, payable open" flag, or blocked?
- **D7** Fulfilment assignee: limited to Godown Manager, Office Manager, Accounts (Store Keepers have no module access). Confirm.
- **D8** Kanban without drag-and-drop in M9.1 (no new dependency). Confirm.
- **D9** Cloud migrations: allowed only after your explicit approval each time. Confirm.
- **D10** Scheduler: approve `pg_cron` on the cloud project for M9.5, or keep manual generation only?
- **D11** Minimal notification table and bell in M9.7, or defer alerts?

## 19. Exact M9.1 scope [P]

In scope:
1. Sidebar group **Purchasing & Cost** with exactly five entries, permission-gated; routes and guards.
2. Migration `m9_1`: permissions and role grants; `pc_categories` with seeded categories from the spec; `pc_tickets`, `pc_ticket_items`, `pc_ticket_comments`, `pc_ticket_attachments`, `pc_ticket_events`; private bucket `purchasing-cost-documents` and storage policies; scope helper; RLS select policies.
3. RPCs: create/update draft, submit, cancel draft, add comment, register attachment, list, get detail, category upsert/deactivate (Admin).
4. Tickets screens: list, Kanban (no drag-and-drop), detail page, create/edit form with items, My Tickets and filters, comments, attachments, activity timeline.
5. Overview, Approvals, Petty Cash and Recurring Costs routes exist and show an honest empty state ("available in a later milestone"); **no figures, no sample data, no non-functional actions**.

Out of scope for M9.1: Admin decisions and assignment (M9.2), expenses and payments (M9.3), petty cash, recurring, reports, exports, notifications.

## 20. M9.1 acceptance criteria and test scenarios

Acceptance:
- Sidebar group lists exactly Overview, Tickets, Approvals, Petty Cash, Recurring Costs for a user with all permissions, and hides entries per permission.
- Godown Manager creates a ticket only for an assigned godown; an unassigned godown is rejected by the server.
- Office Manager creates an office-scope ticket; Accounts creates an expense-related ticket.
- Salesperson, Store Keeper, Delivery Person cannot see the group, open the routes, or call the RPCs.
- Draft can be saved, edited and submitted; submit validates required fields; resubmitting an already submitted ticket is rejected.
- Items store exact decimals; estimated total equals the sum of items where items exist; a non-financial ticket needs no amount.
- Comments and attachments are visible only to users who can see the ticket; storage objects are private and path-scoped.
- Every change writes a `pc_ticket_events` row and an audit entry.
- Authenticated users cannot insert, update or delete `pc_*` tables directly.
- Existing stock tables are unchanged by the full M9.1 flow.

Tests to run: TypeScript, lint, production build, Vitest (money and rules helpers, navigation exactly-five test, form validation), SQL tests (RLS, scope, lifecycle, constraints), authenticated HTTP tests, concurrency test for double-submit, Playwright for create → submit → view, and the full existing suite with a recorded baseline. Anything not executed will be reported as not executed.

---

**Stop point:** M9.0 ends here. M9.1 will not begin until you approve this report and answer D1–D11.

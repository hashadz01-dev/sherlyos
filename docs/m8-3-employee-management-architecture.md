# M8.3 — Employee Management architecture & gap note

## Current state

| Area | Reality |
|------|---------|
| `/employees` | Lists Auth `profiles` + roles + godown assignments; modal assigns roles/godowns |
| Users & Role | Creates/edits login accounts via Edge Functions (`create-employee`, etc.) |
| Permissions | `employees.read` / `employees.manage` (Admin) |
| `/statutory` | GST invoice configuration only — not HR PF/ESI |
| HR employee table | Does not exist; `profiles.employee_code` is optional Auth metadata |
| Ops assignees | Dispatch/packing use Auth profile ids, not HR rows |

## Gap

SherlysOS needs first-class **business employees** (Helper, Driver, Store Keeper, …) who may never log in. That identity must be separate from Auth profiles, with optional 1:1 linkage.

## Target

- Table `public.employees` (+ shifts, statutory, documents, events)
- `/employees` card directory + profile + add/edit (no Auth auto-create)
- Role/godown admin stays on **Users & Role**
- Sensitive statutory fields only via gated RPCs (`employees.statutory.*`)
- GST `/statutory` unchanged
- Additive migrations only; **owner cloud apply requires explicit approval**

## Non-goals (this milestone)

Attendance engine, payroll filing, leave balances, recreating test Auth accounts, stock ledger changes.

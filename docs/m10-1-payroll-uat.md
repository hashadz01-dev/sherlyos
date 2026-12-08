# M10.1 — Core Payroll UAT checklist

**Prerequisite:** `supabase/migrations/20261208180000_m10_1_payroll_core.sql` applied to the target database (owner approval for cloud). Admin (or Accounts) signed in with refreshed permissions.

| ID | Scenario | Expected | Result |
|----|----------|----------|--------|
| PAY-01 | Open `/payroll` with `payroll.access` | Owner oversight loads; empty runs OK | |
| PAY-02 | Sidebar shows **Payroll** group | Overview, Runs, Pay packages, Queries, Audit | |
| PAY-03 | Without `payroll.access` | Payroll routes redirect / blocked | |
| PAY-04 | `/payroll/employees` | Active HR employees listed; Basic shows 0 until package saved | |
| PAY-05 | Save pay package (`payroll.employees.manage`) | New `payroll_employee_pay` row; HR `basic_salary_ref` updated | |
| PAY-06 | Record advance | Open advance with outstanding = amount | |
| PAY-07 | Open company run for YYYY-MM | Period created/reused; lines snapshot active employees | |
| PAY-08 | Edit manual amounts while open | Sales commission / LOP / etc. save | |
| PAY-09 | Edit after lock | Rejected | |
| PAY-10 | Lock run | Status `locked`; period may lock | |
| PAY-11 | Compute | Line items + `run_hash`; queries for flags (e.g. missing bank) | |
| PAY-12 | Recompute from computed | Hash refreshed; open queries recreated | |
| PAY-13 | HR OK | Status `hr_ok` with `payroll.hr_review` | |
| PAY-14 | Review | Status `reviewed` | |
| PAY-15 | Approve by same actor as last HR OK/review | Four-eyes refusal | |
| PAY-16 | Approve by different actor | Status `approved` | |
| PAY-17 | Disburse without reference | Rejected | |
| PAY-18 | Disburse with reference | Status `disbursed`; advance outstanding reduced | |
| PAY-19 | Statement print | Browser print shows totals and lines | |
| PAY-20 | Queries acknowledge/close | Status updates with `payroll.review` | |
| PAY-21 | Audit filters | Events filtered by action / date | |
| PAY-22 | Activate draft policy (`payroll.policy.manage`) | Policy becomes active; prior active retired | |
| PAY-23 | Golden math | Unit tests in `tests/unit/payroll-compute.test.ts` pass | |

## Notes

- Contract: `docs/m10-1-payroll-core.md`
- OT, loading commission, sales incentive engine, batta masters, and petty cash remain out of scope.
- Seeded statutory policy starts as **draft** — activate only after Accounts legal review.

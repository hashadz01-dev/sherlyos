# M10.1 — Core Payroll UAT checklist

**Prerequisite:** `supabase/migrations/20261208180000_m10_1_payroll_core.sql` applied to the target database (owner approval for cloud). Admin (or Accounts) signed in with refreshed permissions.

| ID | Scenario | Expected | Result |
|----|----------|----------|--------|
| PAY-01 | Open `/payroll` with `payroll.access` | Owner oversight loads; empty runs OK | |
| PAY-02 | Sidebar shows **Payroll** group | Overview, Payroll approval, and Pay packages | |
| PAY-03 | Without `payroll.access` | Payroll routes redirect / blocked | |
| PAY-04 | `/payroll/employees` | Active HR employees listed; Basic shows 0 until package saved | |
| PAY-05 | Save pay package (`payroll.employees.manage`) | New `payroll_employee_pay` row; HR `basic_salary_ref` updated | |
| PAY-06 | Record advance | Open advance with outstanding = amount | |
| PAY-07 | Open company run for YYYY-MM | Period created/reused; lines snapshot active employees | |
| PAY-08 | Edit manual amounts while open | LOP, cleaning, batta, and unloading save. Sales commission and OT follow Commission & Batta | |
| PAY-09 | Edit after lock | Rejected | |
| PAY-10 | Lock run | Status `locked`; period may lock | |
| PAY-11 | Compute | Line items + `run_hash`; queries for flags (e.g. missing bank) | |
| PAY-12 | Recompute from computed | Hash refreshed; open queries recreated | |
| PAY-13 | Assigned verifier verifies | Status `reviewed` (Sent to admin) | |
| PAY-14 | Unassigned user verifies | Rejected | |
| PAY-15 | Approve by same actor as last HR OK/review | Four-eyes refusal | |
| PAY-16 | Approve by different actor | Status `approved` | |
| PAY-17 | Disburse without reference | Rejected | |
| PAY-18 | Disburse with reference | Status `disbursed`; advance outstanding reduced | |
| PAY-19 | Statement print | Browser print shows totals and lines | |
| PAY-20 | Queries acknowledge/close | Status updates with `payroll.review` | |
| PAY-21 | Audit filters | Events filtered by action / date | |
| PAY-22 | Activate draft policy (`payroll.policy.manage`) | Policy becomes active; prior active retired | |
| PAY-23 | Golden math | Unit tests in `tests/unit/payroll-compute.test.ts` pass | |
| PAY-24 | Employee pay statement cubes | `/payroll/employees/:id` shows Tra. Exp, Sales Commission, food, LOP, T Salary, ESI CAL, ESI, PF CAL, PF Contribution, P. Tax, Welfare, Advance, Net Amount | |
| PAY-25 | Temporary employee | PF, ESI, P. Tax, and welfare stay 0 | |
| PAY-26 | Save month amounts on employee pay page | LOP, Cleaning, Batta, and MILK UNLOADING persist. Sales Commission and OT stay read-only and match Commission & Batta | |
| PAY-35 | Change commission then open payroll | Sales, collection, delivery, and overtime on payroll match Commission & Batta without an Apply step | |
| PAY-27 | Admin assigns payroll accountants on Overview | Verifier and cash accountant dropdowns list active Accountant and Accounts Assistant profiles and save for the selected month | |
| PAY-34 | Accounts user opens Overview | Month accountants assignment is hidden | |
| PAY-28 | Admin opens Overview | Calculate payroll is not shown | |
| PAY-29 | Payroll verifier accountant sends for approval | Overview shows every employee on a payroll sheet; Send for approval sits below the sheet; month appears on Payroll approval as Pending | |
| PAY-30 | Admin approves | Status becomes Approved; the same card shows Send | |
| PAY-31 | Payroll Cash accountant sends | Status becomes Sent with a send reference | |
| PAY-32 | Admin opens Payroll approval before verification | Empty list: no payroll sent for approval | |
| PAY-33 | Admin rejects with remarks | Month returns to calculated and leaves the approval list | |

## Notes

- Contract: `docs/m10-1-payroll-core.md`
- OT, loading commission, sales incentive engine, batta masters, and petty cash remain out of scope.
- Seeded statutory policy starts as **draft** — activate only after Accounts legal review.

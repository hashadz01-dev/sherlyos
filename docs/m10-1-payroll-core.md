# M10.1 — Core Payroll contract

**Status:** IMPLEMENTATION  
**Scope:** Core payroll only inside SherlysOS.  
**Cloud apply:** Requires explicit owner approval.

## Decisions

- Lives under a new **Payroll** sidebar group in the existing AppShell (not a separate ALM shell).
- Company-wide monthly runs by default; optional godown (`branch_id`) scope using `employees.branch_id`.
- Statutory rates are effective-dated policy rows. Seeded client rates start as **draft** until Accounts activates them.
- LOP and variable earnings (sales commission, batta, unloading, incentive, cleaning) are **manual** on the open run. No OT, loading engine, sales slabs, long-route masters, or petty cash in M10.1.

## Lifecycle

`open → locked → computed → reviewed → approved → disbursed`

Admin assigns accountants on `/payroll`. Admin does not calculate. The assigned verifier sends the month for approval; that send prepares the month, then lists it on `/payroll/approval`. Admin approves or rejects on the card. After approval, the same card shows Send for the cash accountant.

| Status | Who moves it | Notes |
|--------|--------------|-------|
| open | `payroll.employees.manage` / `payroll.compute` | Edit package snapshot inputs and manual line amounts |
| locked | `payroll.compute` | Freezes membership and manual inputs; no further amount edits |
| computed | `payroll.compute` | Writes line items + `run_hash` |
| reviewed | assigned Payroll verifier accountant | Verifies calculated amounts and sends the month to Admin |
| approved | Admin | Four-eyes: approver ≠ last verifier |
| disbursed | assigned Payroll Cash accountant | Stores send reference; settles advances used on the run |

Recompute is allowed only from `locked` or `computed` (and clears prior hash / downstream statuses back to `computed`).

## Excel column map

Source: `Salary statement 1.4.2026 onwards.xlsx` monthly sheets.

| Excel | Component code | Kind | Mode |
|-------|----------------|------|------|
| BASIC | `basic` | earning | fixed package |
| DA | `da` | earning | fixed package |
| HRA | `hra` | earning | fixed package |
| Tra. Exp | `travel` | earning | fixed package |
| food allowance | `food` | earning | fixed package |
| Sales Commission | `sales_commission` | earning | from Commission & Batta |
| cleaning | `cleaning` | earning | manual on run |
| incentive | `incentive` | earning | manual on run |
| Batta | `batta` | earning | manual on run |
| MILK/AVT UNLOADING | `milk_unloading` | earning | manual on run |
| LOP | `lop` | deduction | manual on run |
| ESI | `esi` | deduction | statutory |
| PF Contribution | `pf` | deduction | statutory |
| P. Tax | `pt` | deduction | statutory |
| Welfare | `welfare` | deduction | statutory / fixed policy |
| Advance | `advance` | deduction | from `payroll_advances` |
| T Salary | — | derived | sum of earnings before LOP |
| ESI CAL. Amount / PF CAL. Amount | — | derived | bases stored on line items `calc_note` |
| NET PAYABLE | — | derived | T Salary − LOP − ESI − PF − P. Tax − welfare − advance − other |

Compute follows the November 2026 workbook: PF CAL is Basic + DA − LOP capped at 25000; ESI CAL excludes food and uses ROUNDUP; ESI still applies above 21000. Temporary employees skip PF, ESI, P. Tax, and welfare. Each employee pay page shows these salary-statement cubes. Manual month amounts save onto the open company payroll run for the current month. Sales, collection, delivery, and overtime write onto payroll from Commission & Batta automatically.

## Permissions

| Code | Purpose |
|------|---------|
| `payroll.access` | Open Payroll module |
| `payroll.employees.manage` | Maintain pay packages and advances |
| `payroll.compute` | Lock period/run and compute |
| `payroll.hr_review` | Mark HR OK |
| `payroll.review` | Mark reviewed |
| `payroll.approve` | Approve run |
| `payroll.disburse` | Mark disbursed |
| `payroll.audit` | Read payroll audit / events |
| `payroll.policy.manage` | Activate statutory policies |

Admin receives all. Accounts receives access, employees.manage, compute, review, approve, disburse, audit. Owner/admin also gets policy.manage and hr_review.

Roles for the overview chain:

| Role | Code | Purpose |
|------|------|---------|
| Payroll verifier accountant | `payroll_verifier` | `payroll.access` + `payroll.review`. Assigned on Overview; verifies calculated payroll and sends it to Admin. |
| Payroll Cash accountant | `payroll_cash_accountant` | `payroll.access` + `payroll.disburse`. Assigned on Overview; sends the approved month amount. |

Admin assigns the month verifier and cash accountant on Payroll Overview from active Accountant, Senior Accountant, and Accounts Assistant profiles that have a login.

## Tables

`payroll_pay_components`, `payroll_employee_pay`, `payroll_statutory_policies`, `payroll_periods`, `payroll_runs`, `payroll_run_lines`, `payroll_run_line_items`, `payroll_run_events`, `payroll_advances`, `payroll_queries`.

Client has SELECT only where RLS allows; all writes go through RPCs.

## Non-goals

OT/attendance linkage, loading/unloading engines, sales/collection slabs, long-route batta masters, petty cash, Tally export, WhatsApp alerts, gratuity register, separate ALM shell, bank file generation.

## Frontend routes

Visible Payroll screens: `/payroll`, `/payroll/approval`, `/payroll/employees`, `/payroll/employees/:employeeId`. Run, query, and audit URLs remain for deep links.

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

`open → locked → computed → hr_ok → reviewed → approved → disbursed`

| Status | Who moves it | Notes |
|--------|--------------|-------|
| open | `payroll.employees.manage` / `payroll.compute` | Edit package snapshot inputs and manual line amounts |
| locked | `payroll.compute` | Freezes membership and manual inputs; no further amount edits |
| computed | `payroll.compute` | Writes line items + `run_hash` |
| hr_ok | `payroll.hr_review` | HR confirms statutory and headcount |
| reviewed | `payroll.review` | Accounts/head review |
| approved | `payroll.approve` | Four-eyes: approver ≠ last hr_ok/review actor |
| disbursed | `payroll.disburse` | Stores disbursed reference; settles advances used on the run |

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
| Sales Commission | `sales_commission` | earning | manual on run |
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
| T Salary | — | derived | sum earnings − lop |
| ESI CAL. Amount / PF CAL. Amount | — | derived | bases stored on line items `calc_note` |
| NET PAYABLE | — | derived | gross − statutory − advance − other |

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

## Tables

`payroll_pay_components`, `payroll_employee_pay`, `payroll_statutory_policies`, `payroll_periods`, `payroll_runs`, `payroll_run_lines`, `payroll_run_line_items`, `payroll_run_events`, `payroll_advances`, `payroll_queries`.

Client has SELECT only where RLS allows; all writes go through RPCs.

## Non-goals

OT/attendance linkage, loading/unloading engines, sales/collection slabs, long-route batta masters, petty cash, Tally export, WhatsApp alerts, gratuity register, separate ALM shell, bank file generation.

## Frontend routes

`/payroll`, `/payroll/employees`, `/payroll/employees/:employeeId`, `/payroll/runs`, `/payroll/runs/:runId`, `/payroll/queries`, `/payroll/audit`.

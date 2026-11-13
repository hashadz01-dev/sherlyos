# M8.3A — Owner database baseline (read-only)

Captured: 2026-11-13 (IST)  
Source: `ypkfondrkhkydkgovwup` (`https://ypkfondrkhkydkgovwup.supabase.co`)  
Method: Supabase MCP `execute_sql` (read-only). **No writes.**

## Auth / users

| Metric | Count |
|--------|------:|
| Auth users | 7 |
| Profiles | 7 |
| Active profiles | 7 |
| User roles | 7 |
| Branch assignments | 10 |
| Roles | 8 |
| Permissions | 81 |
| Role permissions | 132 |

### Accounts present

| Name | Email | Role | Godowns |
|------|-------|------|---------|
| Admin | admin@sherlysgroup.com | admin | (none) |
| Jeffin Pappachan | jeffinpappachan110@gmail.com | admin | (none) |
| Test Accounts | testaccounts@gmail.com | accounts | (none) |
| Test Deliveryperson | testdeliveryperson@gmail.com | delivery_person | gd_1 |
| Test Godownmanager | testgodownmanager@gmail.com | godown_manager | gd_1 |
| Test Salesperson | testsalesperson@gmail.com | salesperson | gd_1…gd_7 |
| Test Storekeeper | teststorekeeper@gmail.com | store_keeper | gd_1 |

### Employee-related permissions (pre-HR migration)

| Permission | Roles |
|------------|-------|
| employees.read | admin only |
| employees.manage | admin only |
| employees.statutory.* | **absent** (added by M8.3 migration) |

`profiles.employee_code`: all null on test accounts. **No `public.employees` table on owner.**

## Operational counts

| Area | Count / qty |
|------|------------:|
| Products | 108 |
| Suppliers | 6 |
| Shops | 565 |
| Godowns (branches) | 7 |
| Zones | 37 |
| Crates | 142 |
| Stock balances (rows) | 10 |
| Stock balance qty (sum) | 254 |
| Stock ledger (rows) | 22 |
| Ledger qty sum | 254 |
| Stock lots | 10 |
| Lot balances (rows) | 13 |
| Lot balance qty | 254 |
| Stock transactions | 19 |
| Receipts | 7 |
| Verifications | 6 |
| Adjustments | 0 |
| Orders | 7 |
| Packing requests | 5 |
| Dispatches | 5 |
| Shipments | 1 |
| Invoice notes | 4 |
| Credit adjustments | 0 |
| Damage reports | 8 |
| Refill requests | 0 |
| Invoice financial years | 0 |
| Invoice number series | 0 |

## Feature flags (`public.app_configuration`)

| Key | Value |
|-----|-------|
| damage.stock_hold_ready | `true` |
| stock.lots.dual_write_enabled | `true` |
| stock.lots.aggregate_only_blocked | `true` |
| company.legal_name | "Sherly's Distributors & Agents" |
| company.tax_id | present (GSTIN stored) |
| company.registered_address | present |

## Frontend / GST controls

| Control | Value |
|---------|-------|
| `SHORT_SHIPMENT_OPERATIONAL` (`src/lib/picking/rules.ts`) | `false` |
| Invoice FY legal allocation | no FY rows (`any_legal_fy` null) |
| Legal invoice series | 0 rows |

## Migration history tip (owner)

Latest applied: `20261113062658` (`require_cancellation_notes`).  
**Not applied:** `20261113120000_hr_employees_directory`.

## Notes

- MCP `list_tables` row estimates are unreliable; counts above are from explicit `count(*)` / `sum()`.
- Stock balance qty equals ledger and lot sums (254) at capture time.
# M8.2C Scenario A readiness — 18 Dec 2026

Live checks against development cloud `ypkfondrkhkydkgovwup` (port **5173**). No stock writers, flag flips, Auth users, or password attempts were performed by the agent.

Companion guide (updated for Delivery plan run-sheet ack): [m8-2c-manual-uat-guide.md](./m8-2c-manual-uat-guide.md).

---

## 1. Prerequisite matrix

| # | Check | Result | Evidence |
|---|---|---|---|
| P1 | App open | **PASS** | `GET http://127.0.0.1:5173/login` → 200 |
| P2 | Dual-write | **PASS** | `stock.lots.dual_write_enabled = true` |
| P3 | Aggregate blocked | **PASS** | `stock.lots.aggregate_only_blocked = true` |
| P4 | Short-shipment UI | **PASS** (correctly off) | `SHORT_SHIPMENT_OPERATIONAL = false` in `src/lib/picking/rules.ts` |
| P5 | Roles exist | **PASS** with note | `testsalesperson`, `testaccounts`, `testgodownmanager`, `teststorekeeper` present. No `testdeliveryperson@gmail.com`. Drivers exist (e.g. `testdriver@gmail.com`) |
| P6 | Shop assignment | **PASS** | `testsalesperson@gmail.com` has **565** active shop assignments |
| P7 | Godown assignment | **PASS** | GM + Store Keeper assigned to **Godown-1** (`gd_1`) |
| P8 | Stock | **PASS** | Godown-1 lot balances include priced SKUs (e.g. `AVT-CATER-BLEND-1KG` 27 cases, `GOODLIFE-MILK-500ML` 18 cases) |
| P9 | Selling price | **PASS** | Those two SKUs have active `product_selling_prices` rows |
| P10 | Vehicle | **PASS** with note | **11** active vehicles; all have `branch_id` null. `list_assignable_vehicles` returns all active vehicles (no branch filter) |
| P11 | Delivery person | **PARTIAL** | Use **`testdriver@gmail.com`** (driver). Guide previously named a missing email |
| P12 | Passwords | **BLOCKED for agent** | Not stored in repo; browser session on 5173 is signed out (login screen). Human must run role switches |

`damage.stock_hold_ready` is currently **true** on cloud (informational; not a Scenario A gate).

---

## 2. Scenario A walk status

| Stage | Dry-run (routes + RPCs) | Interactive UI walk |
|---|---|---|
| A1 Order entry | Routes `/orders`, `/orders/new` exist; RPCs `create_order` / `set_order` / `submit_order` exist | **Not run** — no salesperson password |
| A2 Verify | `/orders/verification`; `verify_order` / `hold_order` exist | **Not run** |
| A3 DN + plan | `create_delivery_note`, `generate_delivery_note`, `send_delivery_note`, `schedule_delivery_note`, `send_delivery_run` exist | **Not run** |
| A4 Accept run + pick | `acknowledge_delivery_run` exists; **no** `acknowledge_delivery_note`. `reserve_order_allocation` requires DN status `acknowledged`. `/picking/*` routed; Packing **not** in sidebar | **Not run** |
| A5 Dispatch | `confirm_dispatch`, `assign_dispatch_delivery`, `list_assignable_vehicles` exist | **Not run** |
| A6 Invoice note | `prepare_invoice_note`, `review_invoice_note` exist | **Not run** |
| A7 POD | `start_dispatch_delivery`, `acknowledge_dispatch_delivery` exist; `/delivery-runs` routed | **Not run** |

**Suggested first happy-path order (when a human continues):** Godown-1, **1 case** of `AVT-CATER-BLEND-1KG` or `GOODLIFE-MILK-500ML`, salesperson shop e.g. **A M STORE**.

---

## 3. Hard stops / blockers

| ID | Severity | Blocker | Next action |
|---|---|---|---|
| B1 | **Stops agent UAT** | P12 — test passwords unavailable to the agent; app is on login | Owner or operator runs Scenario A with known passwords |
| B2 | **Guide mismatch (fixed in guide)** | Per-note DN “Acknowledge” no longer exists; ack is **Accept run sheet** on Delivery plan | Follow updated A3–A4 in the manual UAT guide |
| B3 | **Guide mismatch (fixed in guide)** | Packing removed from sidebar; `/picking` still works | Open `/picking` by URL or from order/DN links |
| B4 | **Guide mismatch (fixed in guide)** | `testdeliveryperson@gmail.com` missing; use `testdriver@gmail.com` | Prefer driver-role user for A5/A7 |
| B5 | **Non-blocking** | All vehicles have `branch_id` null | Assign still works via current RPC; optional later data cleanup |
| B6 | **Out of scope** | Credit at verify, short-shipment UI, GST issue | Do not invent; see alignment doc |

**No application code patch was required for B2–B4** — behaviour matches Delivery plan design; documentation was the happy-path mismatch.

---

## 4. Recommended next human step

1. Sign in as `testsalesperson@gmail.com` on `http://127.0.0.1:5173` (or the connected Netlify domain after deploy of doc-only changes).
2. Execute Scenario A from the **updated** [m8-2c-manual-uat-guide.md](./m8-2c-manual-uat-guide.md) with 1 case of a priced Godown-1 SKU.
3. If a step fails, capture order number, RPC error text, and role — then open a coding task for that single blocker only.

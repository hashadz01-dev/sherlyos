# Order-to-Delivery — Comprehensive UAT Test Cases

**Target:** development cloud via `http://127.0.0.1:5173` (or connected UAT domain)  
**Module:** Order → Verify → Delivery note / plan → Pick → Dispatch → Invoice note → POD  
**Quantity rule:** After submit, ordered cases must never be rewritten.

Suggested happy-path data: **Godown-1**, **1 case** of a priced SKU with stock (e.g. `AVT-CATER-BLEND-1KG` or `GOODLIFE-MILK-500ML`).

---

## How to use this pack

1. Complete **Section 0** prerequisites once.
2. Run **TC-A** (happy path) in role order below — finish one role’s block, sign out, then the next role.
3. Optionally run **TC-D** (hold), **TC-C** (partial return), **TC-R** (role isolation).
4. Mark each case **Pass / Fail / Blocked** and note evidence (order number, screenshot, error text).

| Field | Value for this run |
|---|---|
| Tester | |
| Date | |
| Environment URL | |
| Order number | |
| Shop | |
| Godown | |
| SKU / cases | |
| Delivery note | |
| Run sheet | |
| Picking request | |
| Dispatch | |
| Invoice note | |
| Vehicle / driver | |

### Logins (sign out between roles)

| User role | Test email |
|---|---|
| Salesperson | `testsalesperson@gmail.com` |
| Accounts | `testaccounts@gmail.com` |
| Office Manager / scheduler | same Accounts user **or** Office Manager if your UAT has one with `delivery_notes.schedule` |
| Godown Manager | `testgodownmanager@gmail.com` |
| Store Keeper | `teststorekeeper@gmail.com` |
| Delivery Person (driver) | `testdriver@gmail.com` |
| Admin (monitor only) | not used as a workflow actor |

---

## Section 0 — Prerequisites

| TC ID | Check | Expected | Pass/Fail | Notes |
|---|---|---|---|---|
| TC-P01 | App loads at login URL | Login page opens | | |
| TC-P02 | Dual-write flag | `stock.lots.dual_write_enabled = true` | | |
| TC-P03 | Aggregate blocked | `stock.lots.aggregate_only_blocked = true` | | |
| TC-P04 | Short-shipment UI | Left **off** for normal UAT | | |
| TC-P05 | Salesperson has ≥1 assigned shop | Can pick shop on new order | | |
| TC-P06 | GM + Store Keeper assigned to Godown-1 | Can see Godown-1 work | | |
| TC-P07 | Chosen SKU has lot stock in Godown-1 | ATP can pass | | |
| TC-P08 | Chosen SKU has active selling price | Invoice review can price | | |
| TC-P09 | ≥1 active vehicle | Assignable on dispatch | | |
| TC-P10 | Driver user can sign in | `testdriver@gmail.com` works | | |

If TC-P02 / TC-P03 fail → **stop**; warehouse steps will fail closed.

---

# TC-A — Happy path (ordered = billed = delivered)

Run top to bottom. Each heading is one user role; do only that role’s steps while signed in as them.

---

## Role 1 — Salesperson

**Login:** `testsalesperson@gmail.com`  
**Screens:** Orders  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-SP-01 | Open new order | Orders → **New order** (`/orders/new`) | New order form loads | | |
| TC-A-SP-02 | Fill header | Select an **assigned** shop + fulfilling **Godown-1** | Shop/godown accepted | | |
| TC-A-SP-03 | Add line | Add **one** SKU with stock + price; enter **1** (or 2) whole case(s); save draft if needed | Draft order exists | | |
| TC-A-SP-04 | Submit | Open order detail → **Submit order** | Status = **submitted**; ordered cases frozen | | |
| TC-A-SP-05 | Negative | Confirm salesperson **cannot** Verify | No Verify control / denied | | |

**Salesperson done.** Sign out. Hand off: submitted order number → Accounts.

---

## Role 2 — Accounts (verify + delivery note)

**Login:** `testaccounts@gmail.com`  
**Screens:** Order verification, Delivery notes (issue)  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-AC-01 | Open queue | **Order verification** `/orders/verification` | Submitted order visible | | |
| TC-A-AC-02 | Open order | Open verification detail for that order | ATP / availability panel loads | | |
| TC-A-AC-03 | Check ATP | Confirm shortfall **0** for every line | Enough eligible cases | | |
| TC-A-AC-04 | Known gap | Confirm **no** credit / outstanding / overdue fields | Expected — not a defect for this pack | | |
| TC-A-AC-05 | Verify | Click **Verify order** | Status = **verified**; stock still **not** reserved | | |
| TC-A-AC-06 | Create DN | From verified order → **Create delivery note** | DN draft; lines copy ordered qty | | |
| TC-A-AC-07 | Generate | DN detail → **Generate** | Status = **generated** | | |
| TC-A-AC-08 | Send | **Send** (to Delivery plan) | Status = **sent** | | |

**Accounts (issue) done for DN.** If the same Accounts user can schedule, continue Role 3 without sign-out; otherwise sign out and use the scheduler role.

---

## Role 3 — Accounts / Office Manager (Delivery plan)

**Login:** Accounts (if permitted) or Office Manager with schedule rights  
**Screens:** Delivery plan `/delivery-plan`  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-PL-01 | Open plan | Open **Delivery plan** | Plan / pool loads | | |
| TC-A-PL-02 | Place on run | Put the **sent** DN on a run for a delivery date (route/day as UI requires) | Note attached to a run | | |
| TC-A-PL-03 | Send run | **Send** run sheet to the godown | Run status = **sent**; DN still **sent** until GM accepts | | |

**Planner done.** Sign out. Hand off: run sheet → Godown Manager.

---

## Role 4 — Godown Manager (accept run + allocate)

**Login:** `testgodownmanager@gmail.com`  
**Screens:** Delivery plan, `/picking/allocate/:orderId`  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-GM-01 | See run | Delivery plan → sent run for Godown-1 | Run visible | | |
| TC-A-GM-02 | Accept | Open run → **Accept run sheet** | Run = **acknowledged**; DN(s) on it = **acknowledged** | | |
| TC-A-GM-03 | Gate check | Before accept, allocate must fail / be blocked | “acknowledge the delivery note” (or equivalent) | | |
| TC-A-GM-04 | Allocate | Open `/picking/allocate/:orderId` | FEFO/FIFO preview eligible | | |
| TC-A-GM-05 | Reserve | **Confirm reservation** | Picking request created (allocated) | | |
| TC-A-GM-06 | Assign packer | Assign Store Keeper if prompted | Store Keeper can open the request | | |

**GM allocate done.** Sign out. Hand off: picking request → Store Keeper.

---

## Role 5 — Store Keeper (pick)

**Login:** `teststorekeeper@gmail.com`  
**Screens:** `/picking` (not in sidebar — open URL or link from order)  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-SK-01 | Open packing | Go to `/picking` | Queue / request list loads | | |
| TC-A-SK-02 | Open request | Open `/picking/:requestId` | Reserved cases shown per line | | |
| TC-A-SK-03 | Start | **Start** picking if required | Status allows confirm | | |
| TC-A-SK-04 | Confirm qty | Confirm pick = full reserved qty for each line | Picked = reserved | | |
| TC-A-SK-05 | Ready | **Ready for dispatch** / handoff complete | Ready for dispatch | | |
| TC-A-SK-06 | Quantity rule | Confirm ordered cases on order still original | Ordered unchanged | | |
| TC-A-SK-07 | Negative | Confirm Store Keeper **cannot** Verify / Confirm dispatch / Prepare invoice | Denied / no controls | | |

**Store Keeper done.** Sign out. Hand off: ready handoff → Godown Manager.

---

## Role 6 — Godown Manager (dispatch + invoice draft)

**Login:** `testgodownmanager@gmail.com`  
**Screens:** Dispatch, Invoice notes  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-GM-07 | Open dispatch | **Dispatch** `/dispatch` → open ready handoff | Dispatch detail opens | | |
| TC-A-GM-08 | Use plan crew | Open dispatch and confirm the route-day **driver**, **helpers**, and **vehicle** are already filled | Planned crew stored on the dispatch | | |
| TC-A-GM-09 | Confirm dispatch | Confirm (accept stock consume) | Stock deducted **once**; status dispatched | | |
| TC-A-GM-10 | Prepare invoice | **Invoices** → **Prepare draft** for this dispatch | Invoice note **draft**; billable = dispatched cases | | |
| TC-A-GM-11 | Send to driver | Open note → **Send to driver** | Driver copy sent; cancel blocked after send | | |
| TC-A-GM-12 | Submit review | Open note → **Submit for review** | Status = **submitted** | | |
| TC-A-GM-13 | Negative | Confirm GM **cannot** Verify order | Denied / no Verify | | |

**GM dispatch/invoice done.** Sign out. Hand off: invoice note → Accounts; dispatch → Driver.

---

## Role 7 — Accounts (invoice review)

**Login:** `testaccounts@gmail.com`  
**Screens:** Invoice notes  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-AC-09 | Open note | Open `/invoices/:noteId` | Submitted draft visible | | |
| TC-A-AC-10 | Review | **Review draft** | Status = **reviewed** | | |
| TC-A-AC-11 | Not tax invoice | Confirm draft / watermark — **not** a statutory GST tax invoice | Tax amount stays 0; issue blocked | | |
| TC-A-AC-12 | Optional PDF | Open preview / handover PDF | Prices resolve | | |
| TC-A-AC-13 | Negative | Confirm Accounts **cannot** Confirm dispatch / Reserve picking | Denied | | |

**Accounts billing done.** Sign out.

---

## Role 8 — Delivery Person / Driver (POD)

**Login:** `testdriver@gmail.com`  
**Screens:** Delivery runs  

| TC ID | Step | Action | Expected result | Pass/Fail | Notes |
|---|---|---|---|---|---|
| TC-A-DR-01 | Open runs | **Delivery runs** `/delivery-runs` | Assigned dispatch visible | | |
| TC-A-DR-02 | Open dispatch | Open assigned dispatch | Detail for this driver; driver copy shows cases only | | |
| TC-A-DR-03 | Acknowledge copy | **Acknowledge invoice copy** | Copy acknowledged | | |
| TC-A-DR-04 | Onboard | **Stock onboarded into the vehicle** | Onboarded; stock is not moved again | | |
| TC-A-DR-05 | Start | **Start delivery** | In transit | | |
| TC-A-DR-06 | Full POD | Geo-tagged store photo + shop signature → **Acknowledge delivery** | Full delivery; delivered = dispatched | | |
| TC-A-DR-07 | Quantity rule | Ordered cases still original; short = 0 | Happy path complete | | |
| TC-A-DR-08 | Negative | Confirm driver **cannot** Prepare / Review invoice or create orders | Denied | | |

**TC-A Pass criteria:** one order went submitted → verified → DN sent → run accepted → picked → dispatched → invoice reviewed → delivered, without rewriting ordered qty.

---

# TC-D — Hold blocks warehouse

| User role | TC ID | Action | Expected | Pass/Fail | Notes |
|---|---|---|---|---|---|
| Salesperson | TC-D-SP-01 | Create + submit a new small order | `submitted` | | |
| Accounts | TC-D-AC-01 | Hold with reason | Status = **held** | | |
| Godown Manager | TC-D-GM-01 | Try allocate / pick | Blocked | | |
| Accounts | TC-D-AC-02 | DN create while held | Not available / blocked | | |
| Salesperson | TC-D-SP-02 | Correct + resubmit if allowed | Back to `submitted` | | |
| Accounts | TC-D-AC-03 | Verify again | `verified` — warehouse may continue from DN steps | | |

**Pass:** Held order never reserves, picks, or dispatches stock.

---

# TC-C — Partial delivery + return (optional)

Run only after a dispatch like TC-A through GM assign (stock already consumed).

| User role | TC ID | Action | Expected | Pass/Fail | Notes |
|---|---|---|---|---|---|
| Driver | TC-C-DR-01 | Start delivery | In transit | | |
| Driver | TC-C-DR-02 | Partial POD (delivered &lt; dispatched) | Partial recorded; stock **not** auto-restocked | | |
| Godown Manager | TC-C-GM-01 | Post delivery return for undelivered/refused | Return recorded; ordered qty unchanged | | |
| Accounts | TC-C-AC-01 | Credit-adjustment preview if offered | Internal **preview** only — not GST credit note | | |

**Pass:** Ordered stays original; billable stays dispatch snapshot; delivered + returned reconcile the van load.

---

# TC-B — Short load (ordered 12 / load 11) — SKIP

| TC ID | Status | Reason |
|---|---|---|
| TC-B-01 | **Skip** | Short-shipment UI is off; do not rewrite ordered cases to 11 |

---

# TC-R — Role isolation smoke

| User role | TC ID | Attempt | Expected | Pass/Fail | Notes |
|---|---|---|---|---|---|
| Salesperson | TC-R-SP-01 | Open `/orders/verification` | Denied | | |
| Store Keeper | TC-R-SK-01 | Verify / Confirm dispatch / Prepare invoice | Denied | | |
| Accounts | TC-R-AC-01 | Confirm reservation / Confirm dispatch | Denied | | |
| Driver | TC-R-DR-01 | Prepare or review invoice | Denied | | |
| Godown Manager | TC-R-GM-01 | Verify order | Denied | | |

---

## Sign-off

| Suite | Pass/Fail | Notes |
|---|---|---|
| TC-P Prerequisites | | |
| TC-A Happy path | | |
| TC-D Hold | | |
| TC-C Partial + return | | |
| TC-R Role isolation | | |
| Ordered qty never rewritten | | |
| No GST tax invoice issued | | |

| Role | Name | Date | Result |
|---|---|---|---|
| Tester | | | |
| Reviewer | | | |

---

## Related docs

- [m8-2c-manual-uat-guide.md](./m8-2c-manual-uat-guide.md) — narrative walkthrough  
- [m8-2c-scenario-a-readiness-2026-12-18.md](./m8-2c-scenario-a-readiness-2026-12-18.md) — live prereq snapshot  
- [m8-2c-order-to-delivery-workflow-alignment.md](./m8-2c-order-to-delivery-workflow-alignment.md) — implemented vs blueprint  

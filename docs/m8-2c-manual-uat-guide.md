# M8.2C — Order-to-Delivery manual UAT guide

Manual checking procedure for Branch-1 Order-to-Delivery on development cloud (`npm run dev` → `http://127.0.0.1:5173`).

**Blueprint sources:** Branch-1 `Order_to_Delivery_User_Manual.docx` and `Order_to_Delivery_System_UI Layout.xlsx` (six tabs).

**Implemented truth:** [m8-2c-order-to-delivery-workflow-alignment.md](./m8-2c-order-to-delivery-workflow-alignment.md). Do not expect a 1:1 six-tab Excel replica.

**This guide does not:** enable short-shipment, issue GST tax invoices, flip feature flags, or invent credit balances.

---

## 1. Completeness vs blueprint

### Verdict

**Not complete as a literal six-tab clone.** Core order → warehouse → dispatch → draft invoice note → POD path exists. Credit approval, Store Keeper invoice-note ownership, and legal GST invoice issuance do not match the Excel/manual.

| Blueprint tab | Primary user (manual) | App status | App screen |
|---|---|---|---|
| 1 Order Entry | Salesman | **Done** | `/orders/new` → Submit |
| 2 Accounts Approval | Accounts | **Partial** — ATP Verify / Hold / Cancel; **no** credit / outstanding / overdue | `/orders/verification/:orderId` |
| 3 Loading Preparation | Store Keeper | **Done but split** — GM allocates; SK picks; **extra** Delivery Note gate | `/deliveries` → `/picking` |
| 4 Invoice Note | Store Keeper → Accounts | **Partial** — GM prepares **after** dispatch consume | `/invoices` |
| 5 Billing / Invoice | Accounts | **Partial** — Review draft + PDF/GST preview; **no** statutory tax invoice | `/invoices/:noteId` |
| 6 Delivery Confirmation | Delivery Rep | **Done** — POD / partial / fail + returns | `/delivery-runs`, `/dispatch/:id` |

### Implemented sequence (UAT must follow this)

1. Salesperson (or Accounts) create + submit order  
2. Accounts verify or hold  
3. Accounts create → generate → send Delivery Note (onto Delivery plan)  
4. Schedule note onto a run sheet → send run → Godown Manager **Accept run sheet** (notes become acknowledged)  
5. Godown Manager allocate picking (FEFO/FIFO reserve)  
6. Store Keeper start pick → confirm quantities → ready for dispatch (`/picking`, not a sidebar item)  
7. Office Manager assigns driver, helpers, and vehicle on the delivery-plan route day; dispatch uses that crew  
8. Godown Manager confirm dispatch (**stock consume**)  
9. Godown Manager prepare invoice note  
10. Godown Manager **Send to driver**  
11. Driver acknowledge the invoice copy → **Stock onboarded into the vehicle** → start run → POD / partial / fail  
12. Accounts submit-for-review path / review draft (GST issue stays blocked)  

Admin monitors; Admin is not the capture/verify actor for this script.

### Quantity authority (must never rewrite ordered cases after submit)

| Quantity | Meaning | Source |
|---|---|---|
| Ordered | Customer request | `order_lines.requested_cases` |
| DN | Paper copy of ordered | Delivery note lines |
| Reserved / picked | Warehouse hold then confirm | Picking reservations |
| Billable | What left the godown | DISPATCH consume → invoice note snapshot |
| Delivered / returned / short | Shop handover | POD / partial / return |

---

## 2. Prerequisites (check before Scenario A)

Run against development cloud used by port **5173**. Tick each box.

| # | Check | Pass when |
|---|---|---|
| P1 | App open | `http://127.0.0.1:5173/login` loads |
| P2 | Dual-write | `stock.lots.dual_write_enabled = true` (picking/dispatch fail closed if false) |
| P3 | Aggregate blocked | `stock.lots.aggregate_only_blocked = true` when dual-write is on |
| P4 | Short-shipment UI | `SHORT_SHIPMENT_OPERATIONAL = false` in `src/lib/picking/rules.ts` — Scenario B skipped |
| P5 | Roles exist | See login matrix below |
| P6 | Shop assignment | Salesperson has ≥1 shop on `shop_salesperson_assignments` |
| P7 | Godown assignment | GM and Store Keeper assigned to the fulfilling godown (e.g. Godown-1) |
| P8 | Stock | Chosen SKU has positive lot balance in that godown (classified product, eligible crate) |
| P9 | Selling price | Chosen SKU has an active `product_selling_prices` row (invoice note review needs it) |
| P10 | Vehicle | ≥1 **active** vehicle (assignable list is all active vehicles; `branch_id` may be null) |
| P11 | Delivery person | A user with the **driver** role can sign in and is assignable (cloud: `testdriver@gmail.com`; the older `testdeliveryperson@gmail.com` address is not present) |
| P12 | Passwords | Use the known test passwords for each account (not stored in this repo) |

If P2–P3 fail, stop: warehouse steps cannot complete. If P8–P9 fail, Accounts can still verify ATP only when stock exists; invoice review needs prices.

**Suggested happy-path quantity:** order **1 or 2 whole cases** of one SKU that already has stock and price (keeps ATP and invoice simple).

---

## 3. Role login matrix

| Role | Email | Sidebar areas used in this guide |
|---|---|---|
| Salesperson | `testsalesperson@gmail.com` | Orders |
| Accounts | `testaccounts@gmail.com` | Orders, Order verification, Delivery notes, Invoices |
| Godown Manager | `testgodownmanager@gmail.com` | Delivery notes (inbox), Packing/Picking, Dispatch, Invoices |
| Store Keeper | `teststorekeeper@gmail.com` | Packing/Picking |
| Delivery Person | `testdriver@gmail.com` (driver role) | Delivery runs, assigned Dispatch |
| Admin (monitor only) | `jeffinpappachan110@gmail.com` or `admin@sherlysgroup.com` | Overview / reports — not used as a workflow actor here |

**Sign-in pattern (every role change):**

1. Open `http://127.0.0.1:5173/login`  
2. Enter email + password  
3. Confirm the top-right profile shows the expected name/role  
4. Sign out before switching users  

Hidden nav is not authorization. If a button is missing, do not invent a URL workaround unless this guide names that URL.

---

## 4. Scenario A — Full happy path (ordered = billed = delivered)

Goal: one order moves through every implemented stage with no hold, no shortage, no partial delivery.

Record as you go:

| Field | Your value |
|---|---|
| Order number | |
| Shop | |
| Godown | |
| SKU / cases ordered | |
| Delivery note id/number | |
| Picking request | |
| Dispatch id | |
| Invoice note id | |
| Vehicle / driver | |

### A1 — Order Entry (blueprint Tab 1)

| Step | Actor | Action | Expected |
|---|---|---|---|
| A1.1 | Salesperson | Login | Lands in Operations workspace |
| A1.2 | Salesperson | Open **Orders** → **New order** → `/orders/new` | Order form: shop, godown, lines |
| A1.3 | Salesperson | Select an **assigned** shop, fulfilling **Godown-1** (or the godown that has stock), add **one SKU**, enter whole **cases** (≥1), save draft if needed | Draft order exists |
| A1.4 | Salesperson | Open order detail `/orders/:orderId` → **Submit order** | Status **submitted**. Ordered cases frozen for this script |

**Pass:** Order number visible; status `submitted`; salesperson cannot Verify.

### A2 — Accounts Approval (blueprint Tab 2)

| Step | Actor | Action | Expected |
|---|---|---|---|
| A2.1 | Accounts | Login → **Order verification** `/orders/verification` | Submitted queue shows the order |
| A2.2 | Accounts | Open `/orders/verification/:orderId` | ATP / availability panel loads (packing-eligible). **No** credit/outstanding/overdue fields — that is expected |
| A2.3 | Accounts | Confirm ATP shows enough eligible cases for every line | Shortfall 0 |
| A2.4 | Accounts | Click **Verify order** | Status **verified**. Stock not reserved yet |

**Pass:** Status `verified`. Fail if verify blocked by dual-write off or ATP shortfall — fix prerequisites, do not force.

### A3 — Delivery Note + Delivery plan (required before packing)

There is **no** per-note `acknowledge_delivery_note` RPC. Notes become **acknowledged** when the Godown Manager accepts the **run sheet** they sit on (`acknowledge_delivery_run`).

| Step | Actor | Action | Expected |
|---|---|---|---|
| A3.1 | Accounts | On verified order, **Create delivery note** (or open existing open DN) | DN draft with ordered quantities copied |
| A3.2 | Accounts | On DN detail: **Generate** | Status **generated** |
| A3.3 | Accounts | **Send** (to delivery plan) | Status **sent** |
| A3.4 | Office Manager / Accounts with schedule rights | **Delivery plan** `/delivery-plan` — place the sent note on a run for a delivery date, then **Send** the run sheet to the godown | Run status **sent**; note still **sent** until accepted |

**Pass:** DN is on a sent run sheet. Ordered qty on DN matches order lines.

### A4 — Godown accept run sheet + Loading Preparation (blueprint Tab 3)

| Step | Actor | Action | Expected |
|---|---|---|---|
| A4.1 | Godown Manager | Login → **Delivery plan** (or run detail linked from the plan) | Sent run sheet for Godown-1 visible |
| A4.2 | GM | Open run → **Accept run sheet** | Run **acknowledged**; each note on it becomes **acknowledged** |
| A4.3 | GM | Open order or go to `/picking/allocate/:orderId` | Allocation preview (FEFO/FIFO). Allocate stays blocked until DN is acknowledged |
| A4.4 | GM | **Confirm reservation** | Picking request: allocated / pending packer |
| A4.5 | GM | Assign packer to Store Keeper if prompted (`Assign`) | Store Keeper can open the request |
| A4.6 | Store Keeper | Login → open `/picking` directly (Packing is not a sidebar item) → request `/picking/:requestId` | Lines show reserved cases |
| A4.7 | Store Keeper | **Start** picking if required → for each line **Confirm pick** for full reserved qty → **Confirm picked quantities** | Picked = reserved |
| A4.8 | Store Keeper | **Ready for dispatch** | Status ready for dispatch / handoff complete |

**Pass:** Full cases prepared. Ordered cases unchanged. No short-shipment document.

### A5 — Dispatch consume + assignment (bridge to Tabs 4–6)

| Step | Actor | Action | Expected |
|---|---|---|---|
| A5.1 | Godown Manager | Login → **Dispatch** `/dispatch` → open ready handoff | Dispatch detail |
| A5.2 | GM | Assign **vehicle** + **Delivery Person** (`testdriver@…` or another driver-role user) | Assignee and vehicle stored before consume |
| A5.3 | GM | Confirm dispatch (modal: deducts reserved cases) | Stock consumed once; status dispatched |

**Pass:** Lot balances reduced by dispatched cases. Driver assigned before confirm.

### A6 — Invoice Note + Accounts billing draft (blueprint Tabs 4–5)

| Step | Actor | Action | Expected |
|---|---|---|---|
| A6.1 | Godown Manager | **Invoices** `/invoices` → **Prepare draft** for the posted dispatch | Invoice note **draft**; billable cases = dispatched cases |
| A6.2 | GM | Open note → **Send to driver** | Driver copy sent; cancel is blocked after send |
| A6.3 | GM | Open note → **Submit for review** | Status **submitted** |
| A6.4 | Accounts | Login → open `/invoices/:noteId` → **Review draft** | Status **reviewed**; watermark / copy indicates **draft / not a tax invoice** |
| A6.5 | Accounts | Optional: open preview / handover PDF | Prices resolve; tax amount stays 0; GST issue not available |

**Pass:** Billable = loaded/dispatched. Ordered still original. Driver copy sent. No statutory GST invoice issued.

### A7 — Delivery Confirmation (blueprint Tab 6)

| Step | Actor | Action | Expected |
|---|---|---|---|
| A7.1 | Delivery Person | Login → **Delivery runs** `/delivery-runs` → open assigned dispatch | Dispatch detail for assignee; driver copy shows cases only |
| A7.2 | Driver | **Acknowledge invoice copy** | Copy acknowledged |
| A7.3 | Driver | **Stock onboarded into the vehicle** | Onboarded timestamp stored; stock is not moved again |
| A7.4 | Driver | **Start delivery** | Status in transit |
| A7.5 | Driver | **Record proof of delivery** → geo-tagged store photo + shop signature → **Acknowledge delivery** | Full POD; delivered = dispatched |

**Pass:** Final status delivered. Short = 0. Ordered still original. Scenario A complete.

---

## 5. Scenario D — Accounts hold blocks warehouse

Goal: hold prevents packing until corrected and re-verified.

| Step | Actor | Action | Expected |
|---|---|---|---|
| D1 | Salesperson | Create + submit a new small order (or reuse a fresh submitted order) | `submitted` |
| D2 | Accounts | `/orders/verification/:id` → enter **Hold reason** → **Hold for correction** | Status **held** |
| D3 | Godown Manager | Try allocate `/picking/allocate/:orderId` or packing actions | **Blocked** / no successful reservation |
| D4 | Accounts | Must not Create DN while held (or DN path unavailable) | Warehouse cannot proceed |
| D5 | Salesperson | Edit if allowed while held → resubmit | Back to `submitted` |
| D6 | Accounts | **Verify order** | `verified` — then continue from A3 if desired |

**Pass:** Held order never reaches reserved/picked/dispatched stock.

---

## 6. Scenario C — Partial delivery + return

Run only after a full dispatch path like Scenario A through A5 (stock already consumed; invoice note may be prepared/reviewed).

| Step | Actor | Action | Expected |
|---|---|---|---|
| C1 | Delivery Person | Start delivery on assigned dispatch | In transit |
| C2 | Delivery Person | Record **partial** delivery: delivered cases **less than** dispatched (e.g. billed/dispatched 2, deliver 1) | Partial outcome; inventory **not** auto-restocked |
| C3 | Godown Manager / authorized return path | Open dispatch → use **Delivery return** panel → `post_delivery_return` for undelivered/refused cases | Return recorded; ordered qty **still unchanged** |
| C4 | Accounts | If credit adjustment preview offered on reviewed invoice note | Internal credit-adjustment **preview** only — not a GST credit note |

**Pass:** Ordered stays original; billable stays dispatched snapshot; delivered + returned (+ short if any) reconcile the van load.

---

## 7. Scenario B — Loading shortage (12 ordered → 11 loaded) — skip for normal UAT

Blueprint sample SO-20260922-002 expects ordered 12, prepared/loaded 11, bill 11.

**In SherlysOS today:** that is the **short-shipment** document path. UI constant `SHORT_SHIPMENT_OPERATIONAL` is **false**. Do **not** silently edit ordered cases to 11.

| Guidance | Detail |
|---|---|
| Normal UAT | **Skip** Scenario B |
| If owner later enables short-shipment | Ordered stays 12; approved shipped lots = 11; billable = 11; then optional Scenario C (deliver 10, return 1) |
| Fail closed | Dispatch of a shortage without an approved short-shipment must fail |

---

## 8. Role isolation smoke (optional, 5 minutes)

After Scenario A or on a separate order, confirm denials:

| Actor | Attempt | Expected |
|---|---|---|
| Salesperson | Open `/orders/verification` | Access denied |
| Store Keeper | Verify order / Confirm dispatch / Prepare invoice | No action / denied |
| Accounts | Confirm reservation / Confirm dispatch | Denied |
| Delivery Person | Prepare or review invoice note | Denied |
| Godown Manager | Verify order | Denied |

---

## 9. Pass / fail sign-off

| ID | Check | Pass / Fail | Notes |
|---|---|---|---|
| CMP | Team accepts “implemented sequence ≠ six Excel tabs” for Branch-1 UAT | | |
| A | Scenario A end-to-end | | |
| D | Hold blocks warehouse | | |
| C | Partial + return (if run) | | |
| B | Short-shipment skipped or owner-approved | | |
| QTY | Ordered cases never rewritten after submit | | |
| GST | No legal tax invoice issued (draft only) | | |
| CREDIT | No credit/outstanding UI at verify (known gap) | | |

**Sign-off**

| Role | Name | Date | Result |
|---|---|---|---|
| Tester | | | |
| Owner / reviewer | | | |

---

## 10. Known blueprint mismatches (do not “fix” during UAT)

1. **Credit / overdue** at Accounts approval — missing until payments exist.  
2. **Delivery Note** stage — required in app; omitted from six-tab Excel.  
3. **GM allocates; SK picks** — Excel gives loading preparation to Store Keeper alone.  
4. **Invoice note after dispatch by GM** — Excel wants SK loaded-cases confirm before Accounts billing.  
5. **GST tax invoice** — disabled by design; draft invoice note only.  
6. **Invoice-in-hand before leaving** — not enforced; driver can POD without Accounts review.  
7. **POD proof** — text reference, not photo upload.

---

## 11. Related docs

- [m8-2c-order-to-delivery-workflow-alignment.md](./m8-2c-order-to-delivery-workflow-alignment.md)  
- [m8-2c-isolated-uat-preparation.md](./m8-2c-isolated-uat-preparation.md)  
- [m8-2e-godown1-uat-stock-cutover.md](./m8-2e-godown1-uat-stock-cutover.md)  
- [m8-2e-accounts-order-module-hardening.md](./m8-2e-accounts-order-module-hardening.md)  
- [m7-1-order-to-delivery-gap-audit.md](./m7-1-order-to-delivery-gap-audit.md)  

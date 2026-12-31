# SherlysOS functionality report

This report describes SherlysOS as it exists on this computer, including uncommitted work. It is written so the admin Overview page can be redesigned into an owner's dashboard. Where a fact was not found in source or in a read-only database query, the text says **Not found**.

Status labels used below:

- **Working**: the screen and the live data path exist and the module is in use or ready to use.
- **Partial**: the screen exists, but a gate, quantity rule, or issuance step is incomplete, hidden, or disabled.
- **Placeholder**: the route exists only as an empty or future shell.

No passwords, API keys, environment values, customer or staff names, phone numbers, bank details, or individual salaries are included.

---

## 1. Summary

### Tech stack

| Item | What is in the project |
|---|---|
| App | Internal operations app named SherlysOS (`package.json` name `sherlyos`, version `0.0.0`) |
| Frontend | Vite 8, React 19, TypeScript ~6.0, React Router 8 |
| Backend | Supabase (Auth, Postgres, Edge Functions). Frontend may read only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` |
| Data fetching | TanStack Query, Supabase JS client |
| Tables | TanStack Table |
| Charts | Recharts `^3.10.1` (`package.json`) |
| UI | Tailwind CSS 4, shadcn, Radix UI, Lucide icons, Sonner toasts, class-variance-authority |
| Other libraries | Zustand, Zod, React Hook Form, jsPDF, xlsx, Tesseract.js, GSAP, qrcode-generator, Hairline, vite-plugin-pwa |
| Font | Plus Jakarta Sans (`@fontsource/plus-jakarta-sans`, `src/index.css`) |
| Tests | Vitest, Playwright |

Chart library on Overview: Recharts is used by `src/features/dashboard/InventoryDistributionChart.tsx`. The historical activity panel shows counts, not a Recharts series (`src/features/dashboard/PeriodActivityPanel.tsx`).

### Git

| Item | Value |
|---|---|
| Branch | `main` |
| Last commit | `59b594b2186771df04bedf4f68400f793989882c` — 2026-12-30 13:38:43 +0530 — `build error fix` |
| Remote | `origin/main` is the same commit. No unpushed commits |
| Uncommitted modified files | `src/app/navigation.ts`, `src/app/router.tsx`, `src/lib/access/navigation-visibility.ts`, `tests/unit/accounts-verification.test.ts`, `tests/unit/navigation.test.ts` |
| Untracked files | `supabase/migrations/20261230141000_godowns_visible_to_all_roles.sql`, and this report |

The uncommitted change removes the permission gate from the Godowns sidebar item and from `/godowns` routes, so every signed-in role can open the warehouse map. Create and activate stay on `branches.manage`. This report describes that working-tree behaviour.

Recorded remote migration history ends at `20261228184000`. A live `supabase_migrations.schema_migrations` query for later local versions returned no rows, including `20261227090000`, `20261227120000`, `20261227150000`, `20261227153000`, `20261229090000`, `20261229191000`, `20261229200000`, `20261230013000`, `20261230014500`, `20261230020000`, and `20261230141000`. Live tables `helpdesk_requests` and `delivery_attendance_marks` exist even though those version rows are absent. Live `public.tally_invoice_references` and live functions named like `%tally%` were **Not found**. `products.hsn_sac_code` is present live.

### Roles

Live roles and grants were read from `public.roles` and `public.role_permissions`. Sidebar visibility uses `canSeeNavigationItem` in `src/lib/access/navigation-visibility.ts`: an item with no permission is visible to every signed-in user; otherwise the user needs the listed permission or any of `anyPermissions`.

Live catalog has 13 roles. Hidden from the Users & role picker (`src/lib/access/assignable-roles.ts`): `damage_verifier` and `statutory_verifier` still exist in the database. `leave_field_approver`, `godown_manager`, and `employee` are also hidden in that list, and a live `public.roles` query did not return them.

Sidebar visibility is permission-based (`src/lib/access/use-access.ts`, `canSeeNavigationItem`). Items with no permission are visible to every signed-in user: `/`, `/godowns`, `/help`, `/settings`, and `/guide`. Items marked `hideInSidebar` stay off the sidebar. While access is loading, the sidebar shows only the items with no permission.

**Owner** is an HR designation, not a login role (`docs/alm-leave.md`, `src/lib/attendance/overview.ts`). Owner is leave-only: punch KPIs stay hidden. Admin can be linked to an Owner HR profile so Apply leave works.

| Role | Can see and do |
|---|---|
| Accounts | Orders capture and verify; collections read and record; invoice issue and review; email inbox and PO review; receiving verify; inbound damage verify; attendance verify; commission and batta read/manage; payroll access through disburse; purchasing, petty cash, recurring costs; refill request; reports; sales intelligence; shops and statements; prices; stock read; statutory prepare/read; products and suppliers. Live grants do not include delivery-note issue, dispatch confirm, or stock verify. |
| Admin | Broad operational, stock, attendance, leave approve, payroll, purchasing approve, reports, roles, vehicles, locations, employees, commission, sales commission, statutory. Admin does not have `orders.capture` or `orders.verify` in the live grant list. |
| Developer | Same live grants as Admin, plus `helpdesk.manage`. Developer sees the Help inbox. |
| Store Keeper | Packing, dispatch confirm, invoice-note prepare, receiving execute, daily count, stock read/adjust/transfer, damage record and disposition, delivery-run receive and returns, vehicles, locations, products, purchasing tickets for the godown, petty-cash request, sales intelligence, leave. Live Store Keeper still holds `damage.verify`, but verify, return, and reject require `damage.inbound.verify` (`src/lib/damage/rules.ts`). |
| Office Manager | Delivery notes issue and schedule, delivery runs manage, dispatch view, deliveries assign, email inbox, operations monitor, shops read all, products read, vehicles view, leave. |
| Salesperson | Capture orders, read products, shops develop/manage/read and statements, collections read and record, shop-return damage, sales commission read, leave. |
| Driver | Execute assigned deliveries, return handback and view, leave. No operations-report grant. |
| Helper | Leave apply and read only. Delivery attendance selfies are recorded from ALM Dash for Driver and Helper designations. |
| Office staff | Leave apply and read only. |
| Payroll verifier accountant | `payroll.access`, `payroll.review`. |
| Payroll Cash accountant | `payroll.access`, `payroll.disburse`. |
| Damage Verifier | Hidden picker role. Live grants: `damage.read`, `damage.verify`. Current verify, return, and reject require `damage.inbound.verify`, which this role does not hold. |
| Statutory verifier | Hidden picker role. Statutory config read and verify. |

Overview (`/`) has no permission, so every signed-in role can open it. Users without an operational reporting permission see: "Signed in, but this account has no operational reporting permission." (`src/pages/dashboard/DashboardPage.tsx`).

`reports.read` is limited to Accounts and Admin (`src/lib/reports/access.ts`). Live Developer also has `reports.read`.

---

## 2. Modules

Every sidebar item from `src/app/navigation.ts` and every route from `src/app/router.tsx` is listed. Hidden sidebar items are marked.

### Public and shell routes

| Name | Route | Files | Access | What the user can do | Status |
|---|---|---|---|---|---|
| Sign in | `/login` | `src/pages/auth/LoginPage.tsx` | Public | Sign in with Supabase Auth | Working |
| Login figures | `/dev/login-figures` | `src/pages/dev/LoginFiguresPage.tsx` | Development build only | Development login figures | Partial (dev only) |
| Terms | `/terms` | `src/pages/legal/TermsPage.tsx` | Public | Read terms | Working |
| Privacy | `/privacy` | `src/pages/legal/PrivacyPage.tsx` | Public | Read privacy | Working |
| Not found | `*` | `src/pages/errors/NotFoundPage.tsx` | Signed in | 404 | Working |
| Branches redirect | `/branches` | `src/app/router.tsx` | Signed in | Redirects to `/godowns` | Working |

### Operations

#### Overview — `/`

- Files: `src/pages/dashboard/DashboardPage.tsx`, `src/features/dashboard/*`, `src/lib/reports/api.ts`
- Access: signed in. Snapshot loads only with an `operationsReportPermissions` grant (`src/lib/reports/access.ts`). That list does not include `reports.read`. Damage queues load with `damage.read` or `damage.inbound.verify`. Historical activity also loads when only the damage gate is true.
- User actions: see section 5.
- Status: **Working** as an operations snapshot. It is not an owner's money dashboard.

#### Email inbox — `/emails`, `/emails/:emailId`

- Sidebar: Email inbox. Permission: `emails.inbox.read`.
- Files: `src/features/emails/EmailInboxPage.tsx`, `src/lib/emails/api.ts`, `src/lib/emails/rules.ts`
- API: Edge Function `gmail-inbox` via `supabase.functions.invoke`. The inbox comment says messages load live and are not copied into the database (`src/features/emails/EmailInboxPage.tsx`). The frontend does not query `inbound_emails`. That table still exists, with review status `new`, `reviewed`, `ignored`.
- Steps: open the inbox; use Show for Order, Restock, Send, All inbox, or Purchase orders; open one message; compose or send. Order view keeps classified mail since 1 Dec 2026.
- Live row count for `inbound_emails`: 1. Earliest and latest `received_at` are in section 7.
- Status: **Working** for the wired inbox. Mailbox address and credentials are not described here.

#### Purchase orders — `/po-intake`, `/po-intake/:documentId` (hidden from sidebar)

- Route permission: `emails.inbox.read` (`src/lib/po-intake/rules.ts`). Sidebar highlight stays on Email inbox. `/po-intake` redirects to `/emails?view=po` (`src/features/po-intake/PoQueuePage.tsx`). Review and convert also check `po_intake.review` on the review page.
- Files: `src/features/po-intake/PoQueuePage.tsx`, `PoReviewPage.tsx`, `docs/po-intake.md`
- Statuses: `extracting`, `extracted`, `failed`, `not_po`, `unreadable`, `converted`, `rejected`. Queue filters: open, rejected, converted, all.
- Steps: open a document, review extracted lines, match shop and products, convert to a draft shop order or reject.
- Tables: `po_documents`, `po_lines`, `po_flags`, `po_email_links`, `po_buyer_aliases`, `po_item_aliases`
- Status: **Working**. Live `po_documents` count: 1.

#### Orders — `/orders`, `/orders/new`, `/orders/:orderId`, `/orders/:orderId/edit`

- Permissions: `orders.capture`, `orders.verify`, or `operations.monitor`
- Files: `src/features/orders/OrdersPage.tsx`, `OrderDetailPage.tsx`, `OrderForm.tsx`, `src/lib/orders/api.ts`
- RPCs used by the client: `create_order`, `set_order`, `submit_order`, `hold_order`, `verify_order`, `cancel_order`, `check_order_availability` (and load-weight helpers)
- Steps:
  1. Open Orders and create a new order.
  2. Choose shop and godown.
  3. Add products and whole cases. Lines store `requested_cases` only. The order itself has no money column.
  4. Save draft or submit.
  5. If Accounts holds the order, the creator edits and submits again.
  6. Cancel when the request should stop.
- Order status: `draft` → `submitted` → `verified` or `held`. `held` returns to edit and resubmit. `cancelled` from open states. Fulfilment: `open`, `partially_fulfilled`, `fulfilled`. Live source values: `salesperson`, `accounts`, `telecalling`, `enquiry`, `backorder`. An optional voice note is stored in bucket `order-voice-notes` (`src/lib/orders/api.ts`).
- Tables: `orders`, `order_lines`, `order_events`
- Verify checks packing-eligible stock. A credit or overdue gate at verify was **Not found** in the current verify path. Help text says verify does not change stock (`src/features/help/content.ts`).
- Status: **Working**

#### Order verification — `/orders/verification`, `/orders/verification/:orderId`

- Permission: `orders.verify`
- Files: order verification pages, `src/lib/orders/verification.ts`
- Steps: open submitted queue; read shop, godown, cases, and packing-eligible availability; Verify, Hold with a reason, or Cancel. Submitted rows are labelled `Submitted / Awaiting Verification` (`src/lib/orders/verification.ts`).
- Status: **Working**

#### Collection — `/collections`, `/collections/:shopId`

- Permissions: `collections.read`, `collections.record` (`src/lib/collections/rules.ts`)
- Files: `src/features/collections/CollectionsPage.tsx`, `CollectionShopPage.tsx`
- RPCs: `list_shop_collections` and shop collection detail/record RPCs. Snapshot: `app_private.shop_collection_snapshot` in `supabase/migrations/20261222142000_collection_fully_delivered_orders_only.sql`
- Steps: open Collection; filter all / due / collected / cleared; open a shop; record cash, bank, or UPI; read delivered amounts, collected amount, and yet to collect.
- Collectible only when the dispatch is `delivered`, outcome `delivered`, and the order fulfilment is `fulfilled`.
- Receipts have no workflow status. Payment method: `cash`, `bank`, `upi`.
- Tables: `shop_payment_receipts`, `shop_financial_events`, `shop_ledger_accounts`, `invoice_notes`, `stock_dispatch_requests`
- Status: **Working**

#### Packing — `/picking`, `/picking/exceptions`, `/picking/allocate/:orderId`, `/picking/:requestId`

- Not in the sidebar. Comment in `src/app/navigation.ts`: packing queue was removed from navigation; routes stay for delivery-plan run sheets and order detail.
- Route gates (`src/app/router.tsx`): `/picking` and `/picking/:requestId` allow `picking.allocate`, `picking.manage`, or `picking.execute`. `/picking/exceptions` allows `picking.manage` or `picking.allocate`. `/picking/allocate/:orderId` requires `picking.allocate`. `operations.monitor` is not on these packing routes.
- Files: picking pages under `src/features`, `src/lib/picking/rules.ts`
- Stored request statuses from the live check: `allocated`, `picking`, `picked`, `ready_for_dispatch`, `blocked`, `cancelled`. The packing board also shows `pending_allocation` for verified orders that do not yet have a packing request (`src/lib/picking/rules.ts`, `src/features/picking/PickingPage.tsx`). That label is not a stored `stock_picking_requests.status`. Order status stays `verified` until cancel (`src/lib/picking/rules.ts`).
- Current allocate screen: preview, then `reserve_order_allocation`, then `release_order_pick_for_dispatch`. The page comment says reserved cases go straight to dispatch and packing counts are not used (`src/features/picking/PickingAllocatePage.tsx`). The packing board still has start, count, complete, and handoff for remaining packing records. The help manual still describes the older count path.
- Reservation status live check: `active`, `released`, `consumed`.
- `SHORT_SHIPMENT_OPERATIONAL` is `false` (`src/lib/picking/rules.ts`). Short-shipment RPCs exist; the UI constant keeps that path off.
- Tables: `stock_picking_requests`, `stock_reservations`, `stock_picking_exceptions`, `stock_picking_events`, `order_shipments`
- Status: **Partial** (routes live; sidebar hidden; short shipment UI off)

#### Dispatch — `/dispatch`, `/dispatch/prepare/:orderId`, `/dispatch/:dispatchId`

- Permissions: `dispatch.view`, `dispatch.confirm`, `deliveries.assign`, `operations.monitor`
- Files: `src/features/dispatch/DispatchPage.tsx`, `DispatchDetailPage.tsx`
- Statuses: `preparing` → `dispatched` → `in_transit` → `delivered` or `exception`. Also `cancelled`. `stock_consumed` becomes true at confirm.
- Steps: open Dispatch after packing is ready; check packed cases and the crew already saved on the delivery plan; confirm dispatch. Help text: this permanently deducts dispatched cases.
- Tables: `stock_dispatch_requests`, `stock_dispatch_assignments`, `stock_transactions`, `stock_ledger`
- Status: **Working**

#### Delivery runs — `/delivery-runs`

- Permissions: `deliveries.execute`, `deliveries.assign`, `deliveries.return_view`, `dispatch.view`, `operations.monitor`
- Files: delivery-run pages, dispatch detail
- Steps: driver acknowledges the invoice copy; confirms stock onboarded; starts the run; records full delivery, partial delivery, or failure with geo-tagged photo and shop signature. Stock does not return until the godown posts the return.
- Delivery outcome: `delivered`, `failed`, `partial`. Physical return on the dispatch: `pending_verification`, `handed_back`, `counted`, `approved`, `posted`, `closed_missing`, `cancelled`.
- Return document status (`stock_delivery_returns`): `awaiting_handback`, `handed_back`, `counted`, `approved`, `posted`, `closed_missing`, `cancelled`
- Status: **Working**

#### Invoice notes — `/invoices`, `/invoices/day`, `/invoices/:noteId`, `/invoices/:noteId/preview`

- Permissions: `invoice_notes.prepare`, `invoices.review`, `operations.monitor`
- Files: `src/features/invoices/*`, `src/lib/invoices/rules.ts`
- Statuses: `draft` → `submitted` → `reviewed`. Also `cancelled`.
- Steps: prepare from a confirmed dispatch; check prices; send the driver copy; driver acknowledges; Accounts reviews, records the Tally number, and prints.
- Line amount: `round(billed_quantity * unit_amount, 2)` (`supabase/migrations/20261219040000_invoice_missing_selling_price.sql`). `grand_total` is stored on `invoice_notes`.
- `src/lib/invoices/rules.ts` says the printed bill is the tax invoice and the official number comes from Tally. The same file still lists hard blockers `finalize_rpc_disabled`, `statutory_issuance_disabled`, `legal_numbering_allocation_disabled`, and `tax_preview_is_not_a_tax_invoice`. The client calls `get_tally_invoice_reference` and `record_tally_invoice_reference` (`src/lib/invoices/tally-invoice.ts`). The client treats a missing Tally RPC as null. Live Tally table and functions were **Not found**.
- Tables: `invoice_notes`, `invoice_note_lines`, `invoice_note_events`, `product_selling_prices`
- Status: **Partial** (invoice-note workflow works; live Tally reference storage was not found; statutory issuance stays blocked)

#### Credit adjustments — `/credit-adjustments`, `/credit-adjustments/:adjustmentId`

- Permission: `invoices.review`
- Files: credit adjustment pages, `src/lib/invoices`
- Statuses: `preview`, `blocked`, `approved`, `rejected`
- Purpose in navigation: Accounts previews of internal credit adjustments from verified customer returns. These are not GST credit notes.
- Live rows: 0
- Status: **Partial**. The internal preview and review screen works and has no live rows. GST credit-note issuance is **Not found** as enabled.

#### Debit notes — `/debit-notes`, `/debit-notes/:debitNoteId`

- Permission: `invoices.review`
- Statuses: `draft`, `issued`, `cancelled`
- Steps: Accounts issues a debit note for a verified shop return and gives the copy to the shop.
- Money: `grand_total`, line `line_amount`
- Live rows: 0
- Cancel status is in the schema. A cancel RPC or screen was **Not found**.
- Status: **Partial** (create, issue, and print work; cancel path not found; no live rows)

#### Delivery notes — `/deliveries`, `/deliveries/day`, `/deliveries/new`, `/deliveries/:noteId`, `/deliveries/:noteId/print`

- Permissions: `delivery_notes.issue`, `delivery_notes.schedule`, `delivery_runs.receive`, `operations.monitor`
- Files: `src/features/delivery-notes/*`
- Statuses: `draft` → `generated` → `sent` → `acknowledged`. Also `voided`.
- Steps: create from a verified order; generate; send; godown acknowledges. Day sheet prints shops due that day. Create jumps to generated. Acknowledgement happens when the run sheet is accepted.
- `voidDeliveryNote` exists in `src/lib/delivery-notes/api.ts`. A screen that calls it was **Not found**.
- Quantities: `delivery_note_lines.requested_cases`. Prices stay on the invoice.
- Status: **Working**

#### Delivery plan — `/delivery-plan`, `/delivery-plan/runs/:runId`

- Permissions: `delivery_notes.issue`, `delivery_notes.schedule`, `delivery_runs.manage`, `delivery_runs.receive`, `operations.monitor`
- Files: `src/features/delivery-schedule/*`
- Run statuses: `draft` → `sent` → `acknowledged`. Also `cancelled`. Run-note allocation: `pending`, `allocated`, `blocked`.
- Pipeline labels include `planned`, `note_created`, `sent_to_godown`, `vehicle_assigned`, `picking`, `loaded`, and `dispatched`. `deriveRouteDayStatuses` sets the first five. It does not assign `loaded` or `dispatched` (`src/lib/delivery-schedule/plan-status.ts`).
- Steps: place verified orders on a route day; create notes; save vehicle, driver, and at least one helper; send to Store Keeper; Store Keeper accepts the run sheet before packing.
- Tables: `delivery_runs`, `delivery_run_notes`, `route_day_crew`, `route_day_crew_helpers`
- Status: **Working**

#### Damage Management — `/damage`, `/damage/reports`, `/damage/quarantine`, `/damage/verification`, `/damage/exceptional`, `/damage/new`, `/damage/:reportId`, `/damage/:reportId/edit`

- Permissions: damage nav permissions in `src/lib/damage/rules.ts` (read, record, verify, inbound verify, shop-return record, dispose, and related)
- Files: `src/features/damage/*`
- Scenarios: `refill_supply`, `unloading`, `storage`, `loading`, `transit`, `shop_return`
- Report status: `draft` → `submitted` → `verified`, or `returned`, `rejected`, `cancelled`
- Hold status: `active`, `released`, `transferred`, `written_off`, `returned_supplier`. Hold kind: `on_hand_deduction`, `reservation_conversion`, `quarantine_intake` (`src/lib/damage/rules.ts`).
- Exceptional request: `requested`, `approved`, `rejected`, `posted`
- Steps: choose scenario and source; enter cases and photos; submit (isolation starts on submit when ready); Accounts verifies, returns, or rejects with `damage.inbound.verify`; Store Keeper then records disposition, write-off, or exceptional return/destroy.
- Quantity: `damage_report_lines.quantity_cases`, `damage_stock_holds.quantity_cases`
- Live flag `damage.stock_hold_ready` is true.
- `cancel_damage_report` exists in SQL. A frontend caller was **Not found**. Cancelled reports still appear in the closed list.
- Status: **Working**

#### Receiving — `/receiving`, `/receiving/new`, `/receiving/:receiptId`

- Redirects: `/receiving/box` and `/receiving/verification` go to `/receiving?panel=verification`. `/receiving/verification/:receiptId` redirects to `/receiving/:receiptId`.
- Permissions: `receiving.execute`, `receiving.verify`, `operations.monitor`. New receipt requires `receiving.execute`.
- Files: receiving pages, `src/features/help/content.ts`
- Statuses: `draft` → `submitted` → `posted`. Also `held`, `cancelled`. Help text also uses Rejected for a held/sent-back receipt.
- Steps: new receipt; godown, supplier, document, date; document/counted/damaged cases; destination crate; buying and selling prices when the form asks; save draft; attach proof; save lot cases equal to accepted cases; submit; Accounts Verify and post, or Reject. The Reject button calls `hold_stock_receipt`. A held receipt can be returned for correction with `release_stock_receipt` (`src/features/receiving/ReceiptDetailPage.tsx`). Accepted cases = counted − damaged. The person who entered the receipt cannot verify it.
- Money/cost: `stock_receipt_lines.price_per_case`, `buying_price_per_piece`, `selling_price_per_piece`
- Quantity: `document_cases`, `counted_cases`, `damaged_cases`, `accepted_cases`
- Live flags: `stock.lots.dual_write_enabled` true, `stock.lots.aggregate_only_blocked` true
- Status: **Working**

#### Daily count — `/stock-verification`, `/stock-verification/new`, `/stock-verification/:verificationId`

- Sidebar permissions: `stock.verify`, `stock.count_assist`, `stock.count.start`, `stock.count.submit`, `operations.monitor`. List and detail routes allow `stock.verify`, `stock.count_assist`, or `operations.monitor`. Start allows `stock.verify` or `stock.count.start` (`src/app/router.tsx`).
- Statuses: `draft` → `counting` → `submitted` → `recount` or `review` → `closed`
- Line discrepancy: `uncounted`, `counted`, `recount_required`, `reviewed`
- Steps: start and freeze a full godown scope (`daily_scope_kind: "full"`); count selected crates; recount mismatches; attach geo-tagged photo; submit; reviewer returns or closes. Variance reason: `counting_error`, `unrecorded_damage`, `loading_difference`, `delivery_return_pending`, `stock_in_not_posted`, `godown_transfer_pending`, `wrong_crate_allocation`, `other`. Closure result: `matched`, `variance_recorded`, or `correction_requested` (`src/lib/verification/rules.ts`). Closing does not change inventory. A correction, if needed, is a separate adjustment.
- Quantity: `expected_cases`, `counted_cases`, `recount_cases`, `final_variance_cases`
- Reporting date: `business_date`
- Status: **Working**

#### Stock adjustments — `/stock-adjustments`, `/stock-adjustments/new`, `/stock-adjustments/:requestId` (hidden)

- Permissions: adjustment request/post/exceptional approve, operations monitor, stock read
- Statuses: `draft`, `submitted`, `returned`, `approved`, `rejected`, `posted`
- Reason: `shortage`, `surplus`, `mixed`
- A line whose absolute quantity is greater than 10 makes the request exceptional. Live config `stock.adjustment.exceptional_absolute_units` is 10 (`src/lib/adjustment/rules.ts`).
- Live rows: 0
- Status: **Partial** (routes exist; sidebar hidden)

#### Refill — `/refill`, `/refill/new`, `/refill/:requestId`, `/refill/:requestId/edit` (hidden)

- Permissions: `refill.request`, `refill.approve`
- Statuses: `draft`, `submitted`, `held`, `approved`, `rejected`. Admin approval is not a stock receipt.
- Supplier communication: `not_sent`, `sent`. Acknowledgement: `none`, `pending`, `acknowledged`, `declined`. Supplier dispatch: `not_recorded`, `recorded`. Receiving completion: `not_started`, `pending_verification`, `partially_received`, `fully_received`, `excess_requires_review` (`src/lib/refill/rules.ts`).
- Status: **Partial** (routes exist; sidebar hidden)

#### Lot reconciliation — `/stock-lot-reconciliation`, `/new`, `/:sessionId`

- Not a sidebar item. Linked from stock/verification flows.
- Statuses: `draft`, `submitted`, `approved`, `rejected`, `cancelled`, `applied`
- Status: **Working** as a deep-link screen. Sidebar: not listed.

### ALM

Help text and AGENTS notes: attendance is IST. Punch dates use Asia/Kolkata.

| Name | Route | Sidebar | Access | What the user can do | Status |
|---|---|---|---|---|---|
| ALM overview | `/alm` | Yes | `attendance.read` | Pick an IST date, optional device filter, KPIs, attention list, punches, and month trend. Links to register, staff calendar, corrections, mapping, leave, leave audit, and holidays. Present, half LOP, LOP, and pending punch-in are live. `On leave` stays `0`. The trend keeps `leave` and `lop` at `0` (`src/lib/attendance/overview.ts`). | Partial |
| Attendance mapping | `/alm/punch-attendance` | Yes | `attendance.read`; sync/map needs `attendance.manage` inside the page | Sync eTimeTrack punches and map device user IDs | Working |
| Daily register | `/alm/daily-register` | Hidden | `attendance.read` | In and out punches for one IST day | Working |
| Profile | `/alm/profile` | Hidden; sidebar shortcut | `leave.read`, `leave.apply`, `leave.approve`, or `attendance.read` | Own punches, leave, shift, edit profile, profile picture | Working |
| ALM Dash | `/alm/dash` | Yes | attendance or leave permissions | Per-employee KPIs, calendar, punches, graphs. Driver and Helper record geo-tagged selfie In and Out | Working |
| Attendance verification | `/alm/attendance-verification` | Yes | `attendance.verify` | Accounts verifies Driver and Helper selfies. Status: `pending`, `verified`, `rejected`. Verified marks become punches | Working |
| Leave & Applications | `/alm/leave` | Yes | `leave.apply` or `leave.approve` | Apply; reviewers approve or reject | Working |
| Leave approvals | `/alm/leave-approvals` | Hidden | same as leave | Redirect into Leave & Applications | Working |
| Leave audit | `/alm/leave-audit` | Hidden | attendance or leave permissions | Read-only leave decision history | Working |
| Staff calendar | `/alm/staff-calendar` | Yes | `attendance.read` | Month view of punches, leave, offs, holidays | Working |
| Holiday calendar | `/alm/holidays` | Yes | `leave.read` | Mark and monitor holidays | Working |
| Attendance corrections | `/alm/corrections` | Yes | `attendance.read` | Audit of manual punch changes | Working |
| Attendance config | `/alm/config` | Yes | `attendance.read` | Mercy minutes, monthly mercy count, half-LOP window | Working |

Leave statuses: `pending`, `approved`, `rejected`, `cancelled`. Casual leave entitlement is 12 days per year in `leave_balances`. Field designations are approved by the designated field approver; other designations by Admin (`docs/alm-leave.md`). Reviewers approve or reject through `leave_decide` (`src/lib/leave/api.ts`). A cancel action on the leave screens was **Not found**.

`AlmPlaceholderPage` exists in `src/features/alm/AlmPlaceholderPages.tsx` and is not referenced by the router. Current ALM routes use real pages.

### Purchasing & Cost

| Name | Route | Access | Steps and statuses | Status |
|---|---|---|---|---|
| Purchasing overview | `/purchasing` | `purchasing.access` | Links to procurement and petty cash. The page shows `No spending figures yet` and no totals (`src/features/purchasing/PurchasingOverviewPage.tsx`). | Partial |
| Procurement | `/purchasing/tickets`, `/new`, `/:ticketId`, `/:ticketId/edit` | `purchasing.access` | Raise a request. Statuses: `draft`, `submitted`, `under_review`, `on_hold`, `approved`, `rejected`, `in_progress`, `expense_pending`, `financial_verification_pending`, `closed`, `cancelled`. Priority: `low`, `medium`, `high`, `critical`. Scope: `godown` or `office`. The rules comment says the client moves tickets through draft, submitted, and cancelled; approve, reject, hold, and unhold are on the detail screen. Estimated cost on `pc_ticket_items.estimated_unit_cost` and `estimated_total`. A screen that records or verifies the ticket expense was **Not found**. | Partial |
| Approvals | `/purchasing/approvals` | `purchasing.approve` | Admin approve, reject, hold, or unhold. Hold must be cleared before approve or reject (`src/features/purchasing/TicketDetailPage.tsx`). After approve, in-app fulfil and expense close were **Not found**. | Working |
| Petty cash | `/purchasing/petty-cash` | petty-cash request/manage/review | Record expense, top-up, or opening. Balance uses signed amounts. Payment mode: `cash`, `upi`, `cheque`, `bank_transfer`, `other`. The page warns when the balance is below a coded float target of 25000 (`src/features/purchasing/PettyCashPage.tsx`). That target is a warning, not the balance formula. | Working |
| Recurring costs | `/purchasing/recurring` | recurring read/manage | Hidden from sidebar. Status: `active`, `paused`, `cancelled`. Frequency: monthly, quarterly, half_yearly, yearly, custom | Partial (implemented, hidden) |

Petty cash `entry_kind`: `expense`, `top_up`, `opening` (`supabase/migrations/20261212140000_m9_4_petty_cash_ledger.sql`). There is no separate Expenses sidebar module. Day-to-day spend is petty cash, procurement tickets, and recurring costs.

### Payroll

| Name | Route | Access | Notes | Status |
|---|---|---|---|---|
| Payroll overview | `/payroll` | `payroll.access` | Owner oversight copy on the nav item | Working |
| Payroll approval | `/payroll/approval` | `payroll.access` | Review payrolls sent for approval | Working |
| Pay packages | `/payroll/employees`, `/:employeeId` | `payroll.access` | Basic, DA, HRA, travel, food packages. Individual amounts are not listed in this report | Working |
| Runs, queries, audit | `/payroll/runs`, `/payroll/runs/:runId`, `/payroll/queries`, `/payroll/audit` | Runs and queries: `payroll.access`. Audit: `payroll.audit` (`src/app/router.tsx`). | Reachable by URL after tabs were removed. Listed in `EXTRA_APP_PREFIXES`. Audit filters omit `verify_payroll_run` and `reject_payroll_run` (`src/features/payroll/PayrollAuditPage.tsx`). | Partial |

Run status: `open` → `locked` → `computed` → `hr_ok` → `reviewed` → `approved` → `disbursed`. Period status: `open`, `locked`. Advance: `open`, `settled`, `cancelled`. Query: `open`, `acknowledged`, `closed`.

### Commission and batta

| Name | Route | Access | Status |
|---|---|---|---|
| Commission & Batta | `/commission-batta` | `commission_batta.read` or `manage` | Working |
| Config | `/commission-batta/config` | same | Working |

Entry types: `sales`, `collection`, `delivery`, `overtime`, `batta`, `negative`. Month key is IST `YYYY-MM`. Live settings rates: collection 0.60%, delivery full 0.31%, delivery supported 0.09%, overtime grace 30 minutes. Batta and overtime hourly amounts are configuration values and are not repeated here.

Loading a month calls live `commission_batta_month`, which calls `commission_batta_write_payroll`. That writer copies sales, collection, delivery, and overtime onto payroll and does not write batta. `listExtraBatta`, `recordExtraBatta`, and `applyCommissionPayroll` exist in `src/lib/commission-batta/api.ts`. A screen that calls them was **Not found**.

### Stock and master data

| Name | Route | Access | Status |
|---|---|---|---|
| Inventory | `/inventory` | `stock.read` | Working |
| Lot stock | `/inventory/lots` | `stock.read` | Partial. The page reads lot balances, and its description still says operational cutover is inactive. Live flags `stock.lots.dual_write_enabled` and `stock.lots.aggregate_only_blocked` are both true. |
| Opening stock | `/inventory/opening` | `stock.opening.post` | Working |
| Transfers | `/inventory/transfers` | `stock.transfer.post` | Working |
| History | `/inventory/history` | `stock.read` | Working |
| Products | `/masters/products` | `products.read` | Working |
| Categories | `/masters/categories` | `products.read` | Working |
| Suppliers | `/masters/suppliers` | `suppliers.read` | Working |
| Shops | `/masters/shops`, `/masters/shops/:shopId` | `shops.read` | Working |
| Routes | `/masters/routes` | `shops.read` | Working |
| Locations | `/masters/locations` | `locations.read` | Working |
| Prices | `/masters/prices` | price read or manage | Working |
| Vehicles | `/masters/vehicles` | `vehicles.view` | Working |
| Masters overview | `/masters` | any master read permission; hidden from sidebar | Working |

Vehicles: `is_active`; capacity status `provisional` or `verified`. Quantity capacity: `capacity_cases`.

### Reports and administration

| Name | Route | Access | Status |
|---|---|---|---|
| Reports | `/reports` and `/reports/inventory`, `/lots`, `/movements`, `/orders-picking`, `/dispatch`, `/exceptions`, `/refill` | `reports.read` | Working. List pages request `page_size: 50`. |
| Sales Intelligence | `/sales-intelligence` and salesperson, sku, routes, shops, shop-sku | `sales.intelligence.read`, `operations.monitor`, or `orders.verify` | Working. Date filters are labelled UTC. The page says figures are delivered carton cases after proof of delivery, not invoice amounts (`src/features/sales-intelligence/SalesIntelligencePage.tsx`). |
| Sales Commission | `/sales-commission` | sales commission read/manage; hidden from sidebar | Partial (route live; ledger row count 0) |
| Statutory | `/statutory` | statutory permissions | Partial (config screens; tax invoice issuance disabled) |
| Employees | `/employees`, `/new`, `/:employeeId`, `/:employeeId/edit` | `employees.read` | Working |
| Godowns | `/godowns` and nested zone/crate/preview routes | Signed in, no permission on the current working tree | Working. Planned capacity is a visual target of 1,200 cases and is not enforced. Renaming a godown is not available (`src/features/administration/godowns/GodownsPage.tsx`). |
| Users & role | `/users-roles` | `employees.manage` | Working |
| Audit | `/audit` | `audit.read` | Working |
| Settings | `/settings` | Signed in | Working |
| Help | `/help` | Signed in | Working. Every role except Developer can send a change or recommendation. Developer reviews the inbox (`src/features/helpdesk/HelpDeskPage.tsx`). Status: `open`, `in_progress`, `done`. |
| Help manual | `/guide`, `/guide/:topicId` | Signed in; hidden from sidebar; footer link | Partial. Sections are Getting started, Order to Delivery, Damage Management, Stock Receiving, Daily Stock Verification, and Stock (`src/features/help/content.ts`). ALM, payroll, and purchasing chapters were **Not found**. |

Help manual still uses the label Godown Manager in several steps (`src/features/help/content.ts`). The assignable role catalog hides `godown_manager` and uses Store Keeper. Product search default limit is 50 (`src/lib/masters/product-search.ts`).

### Module detail for screens listed above as tables

These screens were summarized in the tables. File paths, steps, statuses, and data calls are listed here.

#### ALM overview — `/alm`

- Files: `src/features/alm/AlmHubPage.tsx`, `src/lib/attendance/overview.ts`, `src/lib/attendance/api.ts`, `src/lib/attendance/mercy-api.ts`
- Steps: pick an IST date; optionally filter by device; read present, half LOP, LOP, and pending punch-in; open register, staff calendar, corrections, mapping, leave, leave audit, or holidays.
- Status: day labels from attendance rules. `On leave` stays `0`.
- Tables: `attendance_punches`, `attendance_daily_summary`, `employees`, `holidays`, `alm_attendance_rules`, `leave_applications`
- Status: **Partial**

#### Attendance mapping — `/alm/punch-attendance`

- Files: `src/features/alm/PunchAttendancePage.tsx`
- Steps: open mapped and unmapped device users; sync punches when `attendance.manage` is held; map a device user id to an employee.
- Tables: `attendance_devices`, `attendance_device_users`, `attendance_punches`, `attendance_device_user_daily`
- Status: **Working**

#### Daily register — `/alm/daily-register`

- Files: `src/features/alm/DailyRegisterPage.tsx`
- Steps: pick one IST day; read in and out punches for mapped employees.
- Status: **Working**

#### Profile — `/alm/profile`

- Files: `src/features/alm/MyProfilePage.tsx`, `ProfileEditDialog.tsx`, `ProfilePhotoCropDialog.tsx`
- RPCs: `alm_get_my_profile`, `alm_update_my_profile`
- Steps: read today's punches and the month calendar; read own leave and shift; edit profile; add a profile picture. Punches from every device are shown.
- Status: **Working**

#### ALM Dash — `/alm/dash`

- Files: `src/features/alm/AlmDashPage.tsx`, `DeliveryAttendancePanel.tsx`, `src/lib/attendance/delivery-attendance.ts`
- RPCs: `list_delivery_attendance` for Driver and Helper selfie marks
- Steps: pick a staff member; read KPIs, calendar, selected-day punches, and punch-in graphs; Driver and Helper record geo-tagged selfie In and Out.
- Mark status: `pending`, `verified`, `rejected`. Kind: `in`, `out` is stored in `delivery_attendance_marks.kind`.
- Tables: `delivery_attendance_marks`, punches, leave
- Status: **Working**

#### Attendance verification — `/alm/attendance-verification`

- Files: `src/features/alm/DeliveryAttendanceReviewPage.tsx`
- RPCs: `list_delivery_attendance_reviews`, `verify_delivery_attendance`
- Steps: open pending marks first; filter by date; verify or reject. A verified mark becomes a punch. A rejected mark does not.
- Status: **Working**. Live mark count at query time: 0.

#### Leave & Applications — `/alm/leave`

- Files: `src/features/alm/LeaveApplicationsPage.tsx`, `ApplyLeavePage.tsx`, `src/lib/leave/api.ts`
- Steps: apply for casual leave; reviewers approve or reject. Remaining and entitled days come from `leave_balances`.
- Leave status: `pending` → `approved` or `rejected`. `cancelled` is allowed by the check. Cancel UI was **Not found**.
- RPCs: `leave_apply`, `leave_get_balance`, `leave_list_my_applications`, `leave_list_review_queue`, `leave_decide`, `leave_get_employee_approver` (`src/lib/leave/api.ts`).
- Status: **Working**

#### Leave approvals — `/alm/leave-approvals`

- Hidden redirect into `/alm/leave`. `LeaveApprovalsPage.tsx` exists.
- Status: **Working** as a redirect

#### Leave audit — `/alm/leave-audit`

- Files: `src/features/alm/LeaveAuditPage.tsx`
- Steps: read leave sent for approval and who decided it. No edit.
- Status: **Working**

#### Staff calendar — `/alm/staff-calendar`

- Files: `src/features/alm/StaffCalendarPage.tsx`, `src/lib/attendance/staff-calendar.ts`
- Steps: pick a staff member and month; read punches, leave, offs, and holidays.
- Status: **Working**

#### Holiday calendar — `/alm/holidays`

- Files: `src/features/alm/HolidayCalendarPage.tsx`
- Steps: read the month grid and year list; mark a holiday. `office_working` true keeps office attendance required.
- Tables: `holidays`
- Status: **Working**

#### Attendance corrections — `/alm/corrections`

- Files: `src/features/alm/AttendanceCorrectionsPage.tsx`, `AttendanceCorrectionDialog.tsx`
- Steps: read manual punch changes; correct first or last punch with a reason when the screen allows it.
- Tables: `attendance_corrections`
- Status: **Working**

#### Attendance config — `/alm/config`

- Files: `src/features/alm/AlmAttendanceConfigPage.tsx`
- Steps: read or save mercy minutes, monthly mercy count, and half-LOP extra minutes.
- Tables: `alm_attendance_rules`
- Status: **Working**

#### Purchasing overview — `/purchasing`

- Files: `src/features/purchasing/PurchasingOverviewPage.tsx`
- Steps: open procurement or petty cash. The page prints `No spending figures yet`.
- Status: **Partial**

#### Procurement — `/purchasing/tickets`

- Files: ticket pages under `src/features/purchasing`, `src/lib/purchasing/rules.ts`
- Steps: create a draft; add lines with quantity and estimated cost; submit; cancel a draft or submitted ticket. Approvals happen on the approvals screen.
- Status movement found in the client: `draft` → `submitted` → `cancelled`. Approve, reject, hold, and unhold are on the ticket detail screen. Movement into `in_progress`, `expense_pending`, `financial_verification_pending`, or `closed` was **Not found**.
- Tables: `pc_tickets`, `pc_ticket_items`, `pc_ticket_comments`, `pc_ticket_events`, `pc_ticket_attachments`, `pc_categories`
- Money: `estimated_amount`, `approved_amount`, `estimated_unit_cost`, `estimated_total`. Quantity on ticket lines is `pc_ticket_items.quantity` with `unit`, not cases.
- Status: **Partial**

#### Approvals — `/purchasing/approvals`

- Steps: open submitted tickets; approve, reject, hold, or unhold. A held ticket must be unheld before approve or reject.
- Status: **Working**

#### Petty cash — `/purchasing/petty-cash`

- Files: `src/features/purchasing/PettyCashPage.tsx`, `src/lib/purchasing/petty-cash-api.ts`
- Steps: record expense, top-up, or opening; choose payment mode; read the signed balance. Warning when balance is below 25000.
- Entry kind: `expense`, `top_up`, `opening`. No workflow status.
- Tables: `petty_cash_accounts`, `petty_cash_categories`, `petty_cash_entries`, `petty_cash_events`
- Money: `petty_cash_entries.amount`
- Status: **Working**

#### Recurring costs — `/purchasing/recurring`

- Hidden. Status: `active`, `paused`, `cancelled`. Payments store `amount`, `due_date`, `paid_on`.
- Tables: `recurring_costs`, `recurring_cost_payments`, `recurring_cost_categories`
- Status: **Partial**

#### Payroll overview — `/payroll`

- Files: `src/features/payroll/PayrollHomePage.tsx`, `PayrollSendSheet.tsx`, `src/lib/payroll/api.ts`
- Steps: read employee count and month payout; Admin assigns verifier and cash accountant; calculate the month; the assigned verifier sends for approval.
- RPCs include `payroll_home_summary`, `payroll_month_chain`, `payroll_assign_month_accountants`, `payroll_calculate_month`, `payroll_sync_commission_month`.
- Tables: `payroll_runs`, `payroll_periods`, `payroll_run_lines`
- Status: **Working**. `Payroll is not available yet` is the query-error empty state.

#### Payroll approval — `/payroll/approval`

- Files: `src/features/payroll/PayrollApprovalPage.tsx`
- Steps: review a run sent for approval; approve or reject.
- Status: **Working**

#### Pay packages — `/payroll/employees`

- Files: `src/features/payroll/PayrollEmployeesPage.tsx`, `PayrollEmployeePayPage.tsx`
- Steps: open an employee; save basic, DA, HRA, travel, and food with an effective date. Individual amounts are not listed here.
- RPC: `payroll_upsert_employee_pay`. Table: `payroll_employee_pay`
- Status: **Working**

#### Payroll runs, queries, audit

- Files: `PayrollRunsPage.tsx`, `PayrollRunDetailPage.tsx`, `PayrollQueriesPage.tsx`, `PayrollAuditPage.tsx`
- Run status: `open` → `locked` → `computed` → `hr_ok` → `reviewed` → `approved` → `disbursed`
- Query status: `open`, `acknowledged`, `closed`. Advance: `open`, `settled`, `cancelled`.
- Audit route requires `payroll.audit`.
- Status: **Partial** because these routes are off the tab list and the audit filter omits verify and reject.

#### Commission & Batta — `/commission-batta`

- Files: `src/features/commission-batta/CommissionBattaPage.tsx`, `src/lib/commission-batta/api.ts`
- Steps: pick an IST month and a staff member; load the month; open sales, collection, delivery, overtime, batta, or negative totals.
- RPC: `commission_batta_month`, which writes payroll amounts except batta.
- Tables: `commission_batta_entries`. RLS is on and no SELECT policy was found, so the screen reads through the RPC.
- Status: **Working**

#### Commission config — `/commission-batta/config`

- Files: `CommissionBattaConfigPage.tsx`
- RPCs: `commission_batta_get_settings`, `commission_batta_save_settings`, `commission_batta_list_shops`, `commission_batta_save_shop_rule`
- Steps: save rates; set shop unloading mode, route band, and overtime exemption.
- Status: **Working**

#### Inventory — `/inventory`

- Files: `src/features/inventory/InventoryPage.tsx`, `src/lib/inventory/api.ts`
- RPC: `list_stock_balances`
- Steps: search products; filter godown; read cases on hand by crate. Cases and pieces use `formatCasesAndPieces`.
- Status: **Working**

#### Lot stock — `/inventory/lots`

- Files: `LotStockPage.tsx`. RPC: `list_stock_lot_balances`, `get_stock_lot_cutover_state`
- Steps: filter godown, crate, or product; read lot quantity, expiry, and lot status.
- Status: **Partial** because the page copy still says cutover is inactive.

#### Opening stock — `/inventory/opening`

- Files: `OpeningStockPage.tsx`. Permission: `stock.opening.post`
- Steps: choose godown, zone, crate, and product; post opening cases.
- Status: **Working**

#### Transfers — `/inventory/transfers`

- Files: `TransfersPage.tsx`. Permission: `stock.transfer.post`
- Steps: choose source crate, destination crate, product, and cases; post the transfer.
- Status: **Working**

#### History — `/inventory/history`

- Files: `HistoryPage.tsx`. RPC: `list_stock_transactions`
- Steps: read posted stock movements.
- Status: **Working**

#### Products, categories, suppliers, shops, routes, locations, prices, vehicles

- Files: master pages under `src/features`, `src/features/masters/MastersPage.tsx`
- Steps: search and open a master record; create or edit when the manage permission is held. Shop detail is `/masters/shops/:shopId`. Vehicle capacity status: `provisional` or `verified`.
- Status: **Working**

#### Reports — `/reports`

- Files: `src/features/reports/*`, `src/lib/reports/api.ts`
- Steps: open a report; filter; page through 50 rows; export when the export control is shown.
- Reports: inventory, lots, movements, orders and packing, dispatch, exceptions, refill.
- Status: **Working**. Permission `reports.read`.

#### Sales Intelligence — `/sales-intelligence`

- Files: `src/features/sales-intelligence/SalesIntelligencePage.tsx`
- Steps: pick a UTC date range; open salesperson, SKU, route, shop, or shop-SKU views. Figures are delivered carton cases after proof of delivery.
- Status: **Working**

#### Sales Commission — `/sales-commission`

- Hidden. Plans, ledger, clawbacks, and clearings. Live ledger rows: 0.
- Status: **Partial**

#### Statutory — `/statutory`

- Config for seller, shop tax identity, HSN, rates, and policies. Issuance blockers remain in `src/lib/invoices/rules.ts`.
- Status: **Partial**

#### Employees — `/employees`

- Steps: search; open; create or edit when manage is held. Status: `active`, `inactive`.
- Status: **Working**

#### Godowns — `/godowns`

- Working tree: any signed-in user can open the map. Create and activate stay on `branches.manage`. Nested zone and crate routes exist.
- Status: **Working**

#### Users & role — `/users-roles`

- Permission: `employees.manage`. Assign roles and godowns. Hidden roles stay out of the picker.
- Status: **Working**

#### Audit — `/audit`

- Permission: `audit.read`. Read `audit_logs`.
- Status: **Working**

#### Settings — `/settings`

- Signed in. Account and app settings. No operational status.
- Status: **Working**

#### Help — `/help`

- Files: `src/features/helpdesk/HelpDeskPage.tsx`
- Steps: send a change or recommendation, except Developer; Developer reviews and sets `open`, `in_progress`, or `done`.
- Tables: `helpdesk_requests`. RLS is on and no SELECT policy was found.
- Status: **Working**

#### Help manual — `/guide`

- Files: `src/features/help/content.ts`
- Steps: open a topic from the footer link.
- Status: **Partial**

---

## 3. Database

Live public schema was listed from `information_schema`. The live column catalog at the end of this section lists every public table and view with column types. Status values are from live check constraints. Read rules are the live SELECT policies. Tables with row security and no SELECT policy are listed separately; those screens use RPCs.

Reporting dates are the columns an owner report should use. Money, case quantities, and cost price are marked.

Reporting dates are the columns an owner report should use. Money, case quantities, and cost price are marked.

### Access control and configuration

| Table | Purpose | Columns | Status | Links | Reporting date | Readers |
|---|---|---|---|---|---|---|
| `roles` | Role catalog | id uuid, code text, name text, description text, created_at timestamptz | none | role_permissions, user_roles | created_at | SELECT `true` for authenticated |
| `permissions` | Permission catalog | id uuid, code text, description text, created_at timestamptz | none | role_permissions | created_at | SELECT `true` for authenticated |
| `role_permissions` | Grants | role_id uuid, permission_id uuid, created_at timestamptz | none | roles, permissions | created_at | `employees.read`, or the caller's own role |
| `user_roles` | User role assignment | id uuid, user_id uuid, role_id uuid, assigned_by uuid, created_at timestamptz | none | roles | created_at | Own user id, or `employees.read` |
| `profiles` | Login profile | id uuid, full_name text, employee_code text, is_active boolean, created_at, updated_at, phone_number text, email text | none | auth user id | created_at | Own profile, or `employees.read` |
| `user_branch_assignments` | Godown assignment | id uuid, user_id uuid, branch_id uuid, assigned_by uuid, created_at timestamptz | none | branches | created_at | Own user id, `employees.read`, or `branches.access_all` |
| `app_configuration` | Feature flags | key text, value jsonb, description text, updated_at timestamptz | none | none | updated_at | `stock.adjustment.post`, `stock.adjustment.approve_exceptional`, or `operations.monitor` |
| `audit_logs` | Security audit | id uuid, occurred_at timestamptz, actor_id uuid, action text, entity_table text, entity_id uuid, metadata jsonb | none | actor | occurred_at | `audit.read` screen |

### Masters and locations

| Table | Purpose | Columns | Links | Reporting date | Notes |
|---|---|---|---|---|---|
| `branches` | Godowns | id, code, name, is_active, created_at, updated_at | zones | created_at | |
| `zones` | Zones in a godown | id, branch_id, code, name, description, is_active, created_at, updated_at, location_role | branches | created_at | |
| `crates` | Crates | id, zone_id, code, name, description, is_active, created_at, updated_at, location_role, capacity_cases | zones | created_at | Quantity: capacity_cases |
| `products` | Product master | id, sku, name, supplier_id, category_id, is_active, created_at, updated_at, expiry_policy, billing_unit, billed_units_per_case, image_url, piece_weight_grams, hsn_sac_code | suppliers, categories | created_at | No cost-price column |
| `product_categories` | Categories | id, name, description, is_active, created_at, updated_at | products | created_at | |
| `suppliers` | Suppliers | id, name, phone, email, is_active, created_at, updated_at | products | created_at | Phone omitted from narrative use |
| `shops` | Customer shops | id, name, phone, address, is_active, created_at, updated_at, email, preferred_channel, whatsapp_phone | routes, assignments | created_at | SELECT requires shops.read and shop visibility |
| `sales_routes` | Sales routes | id, code, name, weekday, sort_order, is_active, created_at, updated_at, route_list | memberships | created_at | |
| `shop_sales_route_memberships` | Shop on a route | id, shop_id, route_id, visit_sequence, created_at, updated_at | shops, sales_routes | created_at | |
| `shop_salesperson_assignments` | Shop salesperson | id, shop_id, salesperson_id, is_active, assigned_at, assigned_by, revoked_at, revoked_by | shops | assigned_at | |
| `product_selling_prices` | Selling prices | id, product_id, shop_id, currency_code, unit_amount, effective_from, effective_to, is_active, created_at, created_by, updated_at, updated_by | products, shops | effective_from | Money: unit_amount |
| `product_selling_price_events` | Price history | id, price_id, event_type, payload, created_at, created_by | prices | created_at | |
| `vehicles` | Delivery vehicles | id, branch_id, registration_number, registration_normalized, vehicle_type, display_name, capacity_cases, notes, is_active, created_by, created_at, updated_by, updated_at, deactivated_at, deactivated_by, capacity_kg, capacity_status, capacity_verification_basis, capacity_verified_at, capacity_verified_by, capacity_init_key | branches | created_at | Quantity: capacity_cases. Status: provisional, verified. SELECT: vehicles.view |
| `vehicle_capacity_events` | Capacity history | id, vehicle_id, previous/new capacity kg and cases, previous/new status, verification_basis, actor_id, created_at | vehicles | created_at | Quantity: case capacities |

### Orders and delivery paperwork

| Table | Purpose | Status | Quantity / money | Reporting date | Links |
|---|---|---|---|---|---|
| `orders` | Shop orders | draft, submitted, held, verified, cancelled; fulfilment open, partially_fulfilled, fulfilled; source salesperson, accounts, telecalling, enquiry, backorder | none. Optional voice note path | created_at, submitted_at, verified_at | shop_id, branch_id. SELECT: can_view_order |
| `order_lines` | Order lines | none | requested_cases | created_at | order_id, product_id |
| `order_events` | Order history | from/to order statuses | none | created_at | order_id |
| `order_shipments` | Short-shipment records | draft, gm_confirmed, approved, dispatched, cancelled | none | created_at | order, picking, delivery note, dispatch |
| `order_shipment_lines` | Shipment quantities | none | ordered, reserved, picked, proposed, approved cases | none | shipment |
| `order_shipment_lots` | Lot quantities | none | reserved, picked, proposed, approved, shipped, released cases | none | lot, crate |
| `order_shipment_events` | Shipment history | shipment statuses | none | created_at | shipment |
| `delivery_notes` | Delivery notes | draft, generated, sent, acknowledged, voided | none | delivery_date, created_at | order, shop, branch, route |
| `delivery_note_lines` | Note lines | none | requested_cases | created_at | note, product |
| `delivery_note_events` | Note history | note statuses | none | created_at | note |
| `delivery_runs` | Run sheets | draft, sent, acknowledged, cancelled | none | delivery_date | branch, delivery person |
| `delivery_run_notes` | Notes on a run | allocation pending, allocated, blocked | none | created_at | run, note, order |
| `delivery_run_events` | Run history | run statuses | none | created_at | run |
| `route_day_crew` | Vehicle and driver for a route day | none | none | delivery_date | route, vehicle, driver |
| `route_day_crew_helpers` | Helpers for a route day | none | none | delivery_date | route, helper employee |
| `route_list_delivery_persons` | Default delivery person by route list | none | none | updated_at | delivery person |

### Packing, dispatch, stock

| Table | Purpose | Status | Quantity / money / cost | Reporting date | Readers / links |
|---|---|---|---|---|---|
| `stock_picking_requests` | Packing requests | allocated, picking, picked, ready_for_dispatch, cancelled, blocked. Queue label `pending_allocation` is not stored here | none | created_at, handed_off_at | order, branch |
| `stock_picking_events` | Packing history | picking statuses | none | created_at | request |
| `stock_picking_exceptions` | Packing exceptions | none | quantity | created_at | request, reservation |
| `stock_reservations` | Reserved cases | active, released, consumed | reserved_cases, picked_cases | created_at | picking, order line, crate, lot |
| `stock_dispatch_requests` | Dispatch and POD | preparing, dispatched, in_transit, delivered, exception, cancelled | none on header | dispatched_at, delivered_at, created_at | order, picking, delivery note, vehicle. SELECT: dispatch_can_view |
| `stock_dispatch_outcome_lines` | Delivered vs undelivered | none | dispatched_cases, delivered_cases, undelivered_cases | created_at | dispatch |
| `stock_dispatch_assignments` | Driver assignment | none | none | assigned_at | dispatch, vehicle |
| `stock_dispatch_delivery_attempts` | Delivery attempts | outcome text | none | attempted_at | dispatch |
| `stock_dispatch_pod_assets` | POD files | none | none | uploaded_at | dispatch |
| `stock_dispatch_events` | Dispatch history | dispatch statuses | none | created_at | dispatch |
| `stock_delivery_returns` | Failed/partial returns | awaiting_handback, handed_back, counted, approved, posted, closed_missing, cancelled | declared_returned_cases | created_at, posted_at | dispatch |
| `stock_delivery_return_lots` | Return lot quantities | none | dispatched, delivered, saleable, damaged, uncertain, missing cases | none | return, lot |
| `stock_delivery_return_events` | Return history | return statuses | none | created_at | return |
| `stock_balances` | On-hand cases by crate and product | none | quantity (cases) | none (current snapshot) | crate, product. SELECT: stock.read and crate visibility |
| `stock_lot_balances` | Lot cases by crate | none | quantity | updated_at | lot, crate |
| `stock_lots` | Lot identity and expiry | available, quarantined, expired_blocked, legacy_unattributed | none | expiry_date, received_on | product, supplier, branch |
| `stock_ledger` | Posted stock movements | none | quantity (signed cases) | posted_at | transaction, product, crate, lot |
| `stock_transactions` | Posted stock documents | transaction_type text | quantity | posted_at | receipt, adjustment, dispatch, damage, return |
| `stock_receipts` | Supplier receipts | draft, submitted, held, posted, cancelled | none on header | received_date, posted_at | godown, supplier |
| `stock_receipt_lines` | Receipt lines | none | document/counted/damaged/accepted cases; price_per_case, buying_price_per_piece, selling_price_per_piece | created_at | receipt, product, crate. **Cost price lives here** |
| `stock_receipt_line_lot_attributions` | Receipt lots | none | carton_quantity | created_at | receipt line; expiry_date |
| `stock_receipt_receiving_proofs` | Receipt photos | none | none | uploaded_at | receipt |
| `stock_verifications` | Daily counts | draft, counting, submitted, recount, review, closed | none | business_date | godown |
| `stock_verification_lines` | Count lines | discrepancy uncounted, counted, recount_required, reviewed | expected, counted, recount, variance cases | created_at | verification, crate, product |
| `stock_verification_counts` | Count entries | count_kind | counted_cases | counted_at | line |
| `stock_verification_scopes` | Crates in a count | none | none | selected_at | verification |
| `stock_verification_snapshot_entries` | Frozen ledger ids | none | none | none | verification, ledger |
| `stock_verification_evidence` | Count photos | none | none | uploaded_at | verification |
| `stock_adjustment_requests` | Stock adjustments | draft, submitted, returned, approved, rejected, posted | none on header | created_at, posted_at | godown, verification |
| `stock_adjustment_lines` | Adjustment lines | none | variance_cases, requested_cases | created_at | request |
| `stock_adjustment_line_lot_allocations` | Adjustment lots | none | quantity | none | line, lot |
| `stock_adjustment_events` | Adjustment history | adjustment statuses | none | created_at | request |
| `stock_lot_reconciliations` | Lot reconciliation sessions | draft, submitted, approved, rejected, cancelled, applied | none | created_at | godown |
| `stock_lot_reconciliation_lines` | Reconciliation counts | none | expected_quantity, counted_quantity | created_at | session |
| `stock_lot_reconciliation_lot_entries` | Counted lots | none | quantity | created_at; expiry_date | line |
| `stock_lot_reconciliation_scope_crates` | Session crates | none | none | selected_at | session |
| `stock_lot_reconciliation_attributions` | Applied attribution | none | remaining_unattributed, attributed_quantity, unknown_quantity | applied_at | session |
| `stock_lot_reconciliation_events` | Session history | session statuses | none | created_at | session |
| `stock_legacy_lot_seeds` | Legacy lot seed | none | quantity | seeded_at | crate, product, lot |
| `stock_lot_attribution_baselines` | Attribution baseline | none | quantity | created_at | lot, crate |
| `stock_lot_aware_applications` | Lot-aware posting marker | none | none | applied_at | transaction |
| `stock_refill_requests` | Supplier refill requests | draft, submitted, held, approved, rejected | none | created_at | supplier, godown |
| `stock_refill_request_lines` | Refill lines | none | requested_cases | created_at | request, product |
| `stock_refill_request_events` | Refill history | refill statuses | none | created_at | request |
| `stock_refill_supplier_communications` | Supplier messages | acknowledgement pending, acknowledged, declined | none | communicated_at | request |
| `stock_refill_supplier_dispatches` | Supplier dispatch notice | none | none | dispatched_on | request |

### Damage

| Table | Purpose | Status | Quantity | Reporting date |
|---|---|---|---|---|
| `damage_reports` | Damage reports | draft, submitted, returned, verified, cancelled, rejected | none on header | created_at, submitted_at, verified_at. SELECT: can_view_damage_report |
| `damage_report_lines` | Damaged products | none | quantity_cases | created_at |
| `damage_evidence` | Photos | none | none | uploaded_at |
| `damage_report_events` | History | previous/next status | none | created_at |
| `damage_stock_holds` | Isolated cases | active, released, transferred, written_off, returned_supplier | quantity_cases | created_at |
| `damage_exceptional_requests` | Exceptional disposition | requested, approved, rejected, posted | none | requested_at, posted_at |

### Invoices, collections, commission plans

| Table | Purpose | Status | Money / quantity | Reporting date | Readers |
|---|---|---|---|---|---|
| `invoice_notes` | Invoice notes | draft, submitted, reviewed, cancelled | billed_cases, billed_quantity, subtotal_amount, tax_amount, grand_total | as_of_date, dispatch_confirmed_at, reviewed_at | can_view_invoice_note and branch |
| `invoice_note_lines` | Invoice lines | none | shipped_cases, billed_quantity, unit_amount, line_amount | none | invoice |
| `invoice_note_events` | Invoice history | from/to status | none | created_at | invoice |
| `invoice_tax_previews` | GST preview | none | taxable and tax amounts, invoice_total | calculated_at | invoice |
| `invoice_tax_preview_lines` | Preview lines | none | line and tax amounts | none | preview |
| `invoice_credit_adjustments` | Internal credit adjustments | preview, blocked, approved, rejected | credited cases/quantity, tax amounts, adjustment_total | created_at, approved_at | review permission screens |
| `invoice_credit_adjustment_lines` | Credit lines | none | credited_cases, unit_amount, line totals | none | adjustment |
| `invoice_credit_adjustment_events` | Credit history | none | none | created_at | adjustment |
| `shop_return_debit_notes` | Shop-return debit notes | draft, issued, cancelled | returned_cases, tax amounts, grand_total | created_at, issued_at | invoices.review screens |
| `shop_return_debit_note_lines` | Debit lines | none | quantity_cases, unit_amount, line_amount | none | debit note |
| `shop_payment_receipts` | Collections | none | amount | received_on, posted_at | shops.statement.read and can_view_shop |
| `shop_financial_events` | Shop ledger | none | signed_amount | transaction_date, posted_at | shop ledger screens |
| `shop_ledger_accounts` | Shop ledger account | none | none | created_at | shop |
| `shop_document_dispatches` | Document send log | status text | none | sent_at, created_at | shop |
| `sales_commission_plans` | Sales commission plans | active, closed | target_amount, base_rate_pct, revised_rate_pct | period_start, period_end | sales commission screens |
| `sales_commission_plan_products` | Plan products | none | target_amount, rates | created_at | plan |
| `sales_commission_ledger` | Credited sales commission | none | invoice_amount, rate_pct_applied, commission_amount | delivered_at, credited_at | |
| `sales_commission_ledger_lines` | Commission lines | none | line_amount, commission_amount | created_at | ledger |
| `sales_commission_clawbacks` | Return clawbacks | none | returned_value, clawback_amount | created_at | plan, damage |
| `sales_commission_clawback_lines` | Clawback lines | none | quantity_cases, amounts | created_at | clawback |
| `sales_commission_clearings` | Clawback clearings | none | amount | created_at | plan |
| `commission_batta_settings` | Monthly commission rates | none | rate and batta/OT amounts | updated_at | config screen |
| `commission_shop_rules` | Shop unloading and route band | unloading_mode, route_band | none | updated_at | shop |
| `commission_batta_entries` | Calculated monthly lines | entry_type | amount, payable_amount, source_amount | occurred_on, created_at | |
| `commission_extra_batta` | Extra batta vouchers | none | amount | paid_on | employee |

Invoice number series and financial-year tables exist for numbering. Statutory invoice tables exist. Navigation says tax invoice issuance stays disabled.

### Purchasing and expenses

| Table | Purpose | Status | Money / quantity | Reporting date | Readers |
|---|---|---|---|---|---|
| `pc_tickets` | Procurement tickets | see module list | estimated_amount, approved_amount | created_at, required_by, decided_at | purchasing access |
| `pc_ticket_items` | Ticket lines | none | quantity, estimated_unit_cost, estimated_total | none | ticket. **Estimated cost** |
| `pc_categories` | Ticket categories | is_active | none | created_at | |
| `pc_ticket_comments` | Comments | none | none | created_at | |
| `pc_ticket_events` | Ticket history | previous/next status | none | created_at | |
| `pc_ticket_attachments` | Files | none | none | created_at | |
| `petty_cash_accounts` | Cash accounts | is_active | none | created_at | |
| `petty_cash_categories` | Expense categories | is_active | none | created_at | |
| `petty_cash_entries` | Cash book | entry_kind expense, top_up, opening | amount | entry_date, created_at | petty_cash_can_read |
| `petty_cash_events` | Cash history | none | none | occurred_at | |
| `recurring_costs` | Recurring costs | active, paused, cancelled | amount | start_date, next_due_date | recurring permissions |
| `recurring_cost_payments` | Recurring payments | none | amount | due_date, paid_on | |
| `recurring_cost_categories` | Recurring categories | is_active | none | created_at | |

### HR, attendance, leave, payroll

| Table | Purpose | Status | Money / quantity | Reporting date | Readers |
|---|---|---|---|---|---|
| `employees` | HR profiles | active, inactive | none for reporting of pay packages here | date_of_joining, created_at | employees.read screens |
| `employee_shifts` | Shifts | is_current | none | effective_from | |
| `employee_statutory` | Statutory and bank refs | applicability flags | basic_salary_ref and related refs exist; values are not reported here | updated_at | statutory permissions |
| `employee_documents` | Employee files | uploaded, verified, rejected, archived | none | uploaded_at | |
| `employee_events` | Employee history | none | none | occurred_at | |
| `attendance_devices` | Punch devices | is_active | none | last_synced_at | attendance.read |
| `attendance_device_users` | Device user map | none | none | created_at | |
| `attendance_punches` | Punches | none | none | punched_at | attendance.read |
| `attendance_daily_summary` | View: first/last punch per employee day | none | punch_count | work_date | |
| `attendance_device_user_daily` | View: punches by device user | none | punch_count | work_date | |
| `attendance_corrections` | Punch corrections | none | none | work_date | |
| `alm_attendance_rules` | Mercy and half-LOP settings | none | none | updated_at | |
| `delivery_attendance_marks` | Driver/Helper selfies | pending, verified, rejected | none | work_date, captured_at | attendance.verify |
| `leave_applications` | Leave | pending, approved, rejected, cancelled | days | from_date, to_date, created_at | |
| `leave_balances` | Leave entitlement | none | entitled, used | year | |
| `holidays` | Holidays | office_working | none | starts_on, ends_on | |
| `payroll_employee_pay` | Pay packages | none | basic, da, hra, travel, food | effective_from | payroll.access |
| `payroll_pay_components` | Pay components | is_active | none | created_at | |
| `payroll_periods` | Pay periods | open, locked | none | period_start, year_month | |
| `payroll_runs` | Payroll runs | open, locked, computed, hr_ok, reviewed, approved, disbursed | gross_total, deduction_total, net_total | created_at | payroll.access |
| `payroll_run_lines` | Per-employee pay lines | none | earnings, lop, commissions, gross, deductions, net | run period | payroll.access |
| `payroll_run_line_items` | Component amounts | none | amount | none | run line |
| `payroll_run_events` | Run history | none | none | occurred_at | |
| `payroll_advances` | Advances | open, settled, cancelled | amount, outstanding | granted_on | |
| `payroll_queries` | Payroll queries | open, acknowledged, closed | none | created_at | |
| `payroll_statutory_policies` | PF/ESI/PT policy | draft, active, retired | rates and ceilings | effective_from | |

### Email, PO, help, statutory

| Table | Purpose | Status | Reporting date |
|---|---|---|---|
| `inbound_emails` | Leftover stored mail. Current inbox reads Gmail and does not query this table | review_status new, reviewed, ignored | received_at |
| `email_order_checks` | Mail order checks | none | checked_at |
| `po_documents` | Extracted purchase orders | extracting, extracted, failed, not_po, unreadable, converted, rejected | received_at, created_at. Money: grand_total |
| `po_lines` | PO lines | none | none. Quantity and rate/amount |
| `po_flags` | PO warnings | none | none |
| `po_email_links` | PO to mail | none | created_at |
| `po_buyer_aliases` | Buyer aliases | none | created_at |
| `po_item_aliases` | Item aliases | none | created_at |
| `helpdesk_requests` | Help requests | open, in_progress, done | created_at |
| `product_hsn_classifications` | HSN versions | status text | effective_from |
| `shop_tax_identities` | Shop tax identity | status text | effective_from |
| `statutory_seller_identities` | Seller identity | status text | effective_from |
| `statutory_policies` | GST policies | status text | effective_from |
| `statutory_operating_ownership` | Ownership versions | status text | effective_from |
| `statutory_config_events` | Statutory history | none | created_at |
| `tax_rate_schedules` | GST rates | draft, submitted, verified, superseded, cancelled | effective_from |
| `statutory_invoices` | Statutory invoices | status text | issued_at, created_at |
| `statutory_invoice_lines` | Statutory lines | none | none. Money and cases |
| `statutory_invoice_tax_components` | Tax components | none | none |
| `statutory_invoice_events` | Invoice events | none | created_at |
| `statutory_invoice_cancellations` | Cancellations | status text | created_at |
| `invoice_number_series` | Number series | none | created_at |
| `invoice_number_allocations` | Allocated numbers | none | allocated_at |
| `invoice_credit_note_number_series` | Credit-note series | none | created_at |
| `invoice_credit_note_number_allocations` | Credit-note numbers | none | allocated_at |
| `invoice_financial_years` | Financial years | draft, verified, superseded, cancelled | starts_on |

Views: `attendance_daily_summary`, `attendance_device_user_daily`.

Local migration `supabase/migrations/20261227090000_tally_invoice_reference.sql` defines `tally_invoice_references` with `invoice_number`, `invoice_date`, `invoice_total`, and snapshots. That table was **Not found** in the live public schema, so it is not in the live catalog below.

### Live SELECT rules

Authenticated SELECT policies queried live. Child rows follow the parent function named here.

| Tables | Live read rule |
|---|---|
| `alm_attendance_rules` | `attendance.read`, `leave.read`, or `leave.apply` |
| `app_configuration` | `stock.adjustment.post`, `stock.adjustment.approve_exceptional`, or `operations.monitor` |
| `attendance_corrections`, `attendance_punches` | `attendance.read` |
| `attendance_devices`, `attendance_device_users` | `attendance.read`. Manage uses `attendance.manage` |
| `audit_logs` | `audit.read` |
| `branches` | `branches.access_all`, `employees.read`, active godown, or own assignment |
| `zones` | Caller can see the parent branch |
| `crates` | Caller can see the parent zone |
| damage tables | `can_view_damage_report` |
| delivery note tables | `can_view_delivery_note` |
| delivery run tables | `can_view_delivery_run` |
| `employees` | `employees.read`, and branch access unless `branches.access_all` |
| `employee_documents` | `employees.read` or `employees.statutory.read` |
| `employee_events` | `employees.read` |
| `employee_shifts` | `employees.read` and branch access |
| `holidays` | `leave.read` |
| `inbound_emails` | `emails.inbox.read` |
| invoice notes, lines, events, tax previews | `can_view_invoice_note` and branch access on the header |
| credit adjustment tables | `can_manage_credit_adjustment` and branch access |
| debit note tables | `can_manage_shop_return_debit_notes` |
| order and order line tables | `can_view_order` |
| shipment tables | `shipment_can_view` |
| payroll tables | `payroll.access`. `payroll_run_events` also allows `payroll.audit` |
| purchasing ticket tables | `pc_can_view_ticket` |
| petty cash tables | `petty_cash_can_read` |
| recurring cost tables | `recurring_costs_can_read` |
| products | `products.manage`, or `products.read` for active products |
| `product_categories` | `products.read` |
| selling prices | `products.price.read` or `products.price.manage` |
| `suppliers` | `suppliers.read` |
| shops and route memberships | `shops.read` plus assign, read-all, or own salesperson assignment |
| `sales_routes` | `shops.read` |
| shop ledger and receipts | `shops.statement.read` and `can_view_shop` |
| `shop_document_dispatches` | `shops.document_send` |
| statutory config tables | `can_read_statutory_config` |
| statutory invoices | `can_view_invoice_note` and branch access |
| stock balances, lot balances, ledger, lots | `stock.read` and branch access. Lots also need `products.read` |
| receipts and receipt lines | own receipt with `receiving.execute`, or `receiving.verify`, or `operations.monitor`, plus godown access |
| daily count tables | `can_view_stock_verification` |
| adjustments | `can_view_stock_adjustment` |
| refill tables | `can_view_refill_at_godown` |
| lot reconciliation tables | `can_view_lot_reconciliation` |
| packing requests | branch access and picking permission. `picking.execute` only sees requests assigned to the caller. `operations.monitor` can read packing rows even though packing routes do not use that permission |
| reservations, packing events, packing exceptions | Caller can see the parent packing request |
| dispatch requests | `dispatch_can_view` |
| delivery returns | `delivery_return_can_view` |
| route-day crew tables | `delivery_runs.manage`, `delivery_notes.schedule`, or `operations.monitor` |
| vehicles | `vehicles.view` |
| leave applications | `leave.read`, and approve/manage or own employee |
| leave balances | `leave.read`, and `leave.manage` or own employee. `leave.approve` alone is not in this SELECT policy |
| sales commission tables | `sales_commission_can_view` |
| `roles`, `permissions` | SELECT true |
| `profiles` | own row or `employees.read` |

RLS is on and no SELECT or ALL policy was found for: `commission_batta_entries`, `commission_batta_settings`, `commission_extra_batta`, `commission_shop_rules`, `delivery_attendance_marks`, `email_order_checks`, `employee_statutory`, `helpdesk_requests`, `po_buyer_aliases`, `po_documents`, `po_email_links`, `po_flags`, `po_item_aliases`, `po_lines`, `stock_lot_aware_applications`. A direct table SELECT by the signed-in role is not granted by a policy. The commission, attendance-selfie, help, and PO screens use RPCs or other server paths. `employee_statutory` holds bank and statutory reference columns; values are not reported.

Views `attendance_daily_summary` and `attendance_device_user_daily` have row security off and no policy.

### Live column catalog

Types are the live `information_schema` types. `timestamptz` means `timestamp with time zone`.

- `alm_attendance_rules`: id smallint, mercy_minutes integer, monthly_mercy_count integer, half_lop_extra_minutes integer, updated_at timestamptz, updated_by uuid
- `app_configuration`: key text, value jsonb, description text, updated_at timestamptz
- `attendance_corrections`: id uuid, employee_id uuid, work_date date, previous_first_punch_at timestamptz, previous_last_punch_at timestamptz, previous_punch_count integer, new_first_punch_at timestamptz, new_last_punch_at timestamptz, reason text, corrected_by uuid, created_at timestamptz
- `attendance_daily_summary` (view): employee_id uuid, work_date date, first_punch_at timestamptz, last_punch_at timestamptz, punch_count bigint
- `attendance_device_user_daily` (view): device_serial text, device_user_id text, work_date date, punch_count bigint, first_punch_at timestamptz, last_punch_at timestamptz, employee_id uuid
- `attendance_device_users`: device_user_id text, employee_id uuid, created_at timestamptz, updated_at timestamptz
- `attendance_devices`: id uuid, serial_number text, device_name text, location text, is_active boolean, sync_cursor timestamptz, last_synced_at timestamptz, last_sync_error text, created_at timestamptz
- `attendance_punches`: id uuid, device_serial text, device_user_id text, employee_id uuid, punched_at timestamptz, punch_state text, verify_mode text, raw jsonb, ingested_at timestamptz
- `audit_logs`: id uuid, occurred_at timestamptz, actor_id uuid, action text, entity_table text, entity_id uuid, metadata jsonb
- `branches`: id uuid, code text, name text, is_active boolean, created_at timestamptz, updated_at timestamptz
- `commission_batta_entries`: id uuid, year_month text, employee_id uuid, profile_id uuid, employee_name text, entry_type text, amount numeric, payable_amount numeric, source_kind text, source_id text, detail text, created_at timestamptz, occurred_on date, party_name text, source_amount numeric, link_path text, occurred_at text. Money: amount, payable_amount, source_amount
- `commission_batta_settings`: id boolean, collection_rate_pct numeric, delivery_full_rate_pct numeric, delivery_supported_rate_pct numeric, ot_grace_minutes integer, ot_driver_hourly numeric, ot_helper_hourly numeric, batta_long_driver numeric, batta_long_helper numeric, batta_short_driver numeric, batta_short_helper numeric, updated_at timestamptz, updated_by uuid
- `commission_extra_batta`: id uuid, employee_id uuid, amount numeric, paid_on date, voucher_ref text, reason text, recorded_by uuid, created_at timestamptz
- `commission_shop_rules`: shop_id uuid, unloading_mode text, route_band text, ot_exempt boolean, updated_at timestamptz, updated_by uuid
- `crates`: id uuid, zone_id uuid, code text, name text, description text, is_active boolean, created_at timestamptz, updated_at timestamptz, location_role text, capacity_cases integer. Quantity: capacity_cases
- `damage_evidence`: id uuid, damage_report_id uuid, storage_path text, uploaded_by uuid, uploaded_at timestamptz, note text, mime_type text, file_size integer, verified_at timestamptz, created_at timestamptz
- `damage_exceptional_requests`: id uuid, damage_report_id uuid, disposition_kind text, status text, version integer, request_reason text, requested_by uuid, requested_at timestamptz, decided_by uuid, decided_at timestamptz, decision_reason text, posted_by uuid, posted_at timestamptz, posted_transaction_id uuid, request_idempotency_key text, post_idempotency_key text, created_at timestamptz
- `damage_report_events`: id uuid, damage_report_id uuid, actor_id uuid, action text, previous_status text, next_status text, metadata jsonb, created_at timestamptz
- `damage_report_lines`: id uuid, damage_report_id uuid, product_id uuid, crate_id uuid, lot_id uuid, receipt_line_id uuid, quantity_cases integer, damage_reason text, notes text, sort_order integer, created_at timestamptz. Quantity: quantity_cases
- `damage_reports`: id uuid, report_number text, scenario text, godown_id uuid, status text, receipt_id uuid, picking_request_id uuid, dispatch_id uuid, order_id uuid, shop_id uuid, reporter_user_id uuid, verifier_user_id uuid, version integer, idempotency_key text, request_fingerprint text, submit_idempotency_key text, notes text, submitted_at timestamptz, submitted_by uuid, returned_at timestamptz, returned_by uuid, return_reason text, verified_at timestamptz, cancelled_at timestamptz, cancelled_by uuid, cancellation_reason text, rejected_at timestamptz, rejected_by uuid, rejection_reason text, created_at timestamptz, updated_at timestamptz, physical_custody_confirmed_at timestamptz, physical_custody_confirmed_by uuid
- `damage_stock_holds`: id uuid, damage_report_id uuid, damage_report_line_id uuid, product_id uuid, crate_id uuid, lot_id uuid, quantity_cases integer, hold_kind text, status text, source_reservation_id uuid, posted_transaction_id uuid, created_at timestamptz, updated_at timestamptz
- `delivery_attendance_marks`: id uuid, employee_id uuid, work_date date, kind text, captured_at timestamptz, latitude double precision, longitude double precision, accuracy_m double precision, place_label text, photo_path text, punch_id uuid, created_at timestamptz, status text, verified_by uuid, verified_at timestamptz, review_note text
- `delivery_note_events`: id uuid, delivery_note_id uuid, event_type text, from_status text, to_status text, actor_id uuid, note text, version integer, idempotency_key text, line_snapshot jsonb, created_at timestamptz
- `delivery_note_lines`: id uuid, delivery_note_id uuid, product_id uuid, requested_cases integer, created_at timestamptz
- `delivery_notes`: id uuid, delivery_note_number text, order_id uuid, shop_id uuid, branch_id uuid, status text, version integer, idempotency_key text, created_by uuid, generated_at timestamptz, generated_by uuid, sent_at timestamptz, sent_by uuid, acknowledged_at timestamptz, acknowledged_by uuid, voided_at timestamptz, voided_by uuid, void_reason text, created_at timestamptz, updated_at timestamptz, delivery_date date, delivery_route_id uuid, delivery_person_id uuid, scheduled_at timestamptz, scheduled_by uuid
- `delivery_run_events`: id uuid, run_id uuid, event_type text, from_status text, to_status text, actor_id uuid, version integer, payload jsonb, idempotency_key text, created_at timestamptz
- `delivery_run_notes`: id uuid, run_id uuid, delivery_note_id uuid, order_id uuid, stop_sequence integer, allocation_status text, allocation_message text, created_at timestamptz
- `delivery_runs`: id uuid, run_number text, branch_id uuid, delivery_date date, delivery_person_id uuid, status text, version integer, created_by uuid, sent_at timestamptz, sent_by uuid, acknowledged_at timestamptz, acknowledged_by uuid, cancelled_at timestamptz, cancelled_by uuid, created_at timestamptz, updated_at timestamptz
- `email_order_checks`: message_id text, rules_version integer, is_order boolean, result jsonb, checked_at timestamptz
- `employee_documents`: id uuid, employee_id uuid, document_type text, storage_path text, file_name text, status text, uploaded_at timestamptz, uploaded_by uuid
- `employee_events`: id uuid, employee_id uuid, actor_id uuid, action text, metadata jsonb, occurred_at timestamptz
- `employee_shifts`: id uuid, employee_id uuid, shift_label text, start_time time, end_time time, break_minutes integer, working_days ARRAY, weekly_off integer, effective_from date, is_current boolean, created_at timestamptz, created_by uuid
- `employee_statutory`: employee_id uuid, pan text, uan text, epf_member_id text, esic_number text, bank_account_number text, bank_ifsc text, bank_name text, pf_applicable boolean, esi_applicable boolean, pt_applicable boolean, pf_enrolled_on date, esi_enrolled_on date, salary_structure_ref text, basic_salary_ref numeric, allowances_notes text, deductions_notes text, updated_at timestamptz, updated_by uuid, da_ref numeric, hra_ref numeric, pf_contribution_ref numeric, esi_contribution_ref numeric. Bank and salary reference values are not reported
- `employees`: id uuid, employee_code text, full_name text, designation text, designation_source text, department text, employment_type text, status text, date_of_birth date, gender text, phone text, email text, address text, emergency_contact_name text, emergency_contact_phone text, branch_id uuid, work_location text, reporting_manager_employee_id uuid, date_of_joining date, date_of_exit date, employment_notes text, photo_path text, auth_user_id uuid, created_at timestamptz, updated_at timestamptz, created_by uuid, updated_by uuid, is_non_phone_user boolean, is_immigrant_worker boolean. Personal values are not reported
- `helpdesk_requests`: id uuid, created_by uuid, sender_name text, sender_email text, sender_roles ARRAY, kind text, subject text, body text, status text, developer_note text, updated_by uuid, created_at timestamptz, updated_at timestamptz
- `holidays`: id uuid, year integer, starts_on date, ends_on date, name text, office_working boolean, notes text, created_by uuid, created_at timestamptz, updated_at timestamptz
- `inbound_emails`: id uuid, provider text, provider_email_id text, message_id text, direction text, from_address text, to_addresses ARRAY, cc_addresses ARRAY, subject text, text_body text, html_body text, received_at timestamptz, attachment_count integer, attachments jsonb, headers jsonb, raw_webhook jsonb, extracted jsonb, review_status text, reviewed_by uuid, reviewed_at timestamptz, review_notes text, created_at timestamptz, updated_at timestamptz
- `invoice_credit_adjustment_events`: id uuid, adjustment_id uuid, event_type text, actor_id uuid, payload jsonb, created_at timestamptz
- `invoice_credit_adjustment_lines`: id uuid, adjustment_id uuid, return_lot_id uuid, invoice_note_line_id uuid, line_no integer, product_id uuid, product_sku text, product_name text, original_shipped_cases integer, credited_cases integer, billing_unit text, billed_units_per_case numeric, billed_quantity numeric, unit_amount numeric, line_subtotal numeric, taxable_value numeric, cgst_rate numeric, sgst_rate numeric, igst_rate numeric, cgst_amount numeric, sgst_amount numeric, igst_amount numeric, tax_amount numeric, line_total numeric
- `invoice_credit_adjustments`: id uuid, adjustment_number text, status text, version integer, idempotency_key text, return_id uuid, dispatch_id uuid, invoice_note_id uuid, invoice_note_version integer, shop_id uuid, branch_id uuid, tax_preview_id uuid, tax_input_fingerprint text, tax_preview_state text, watermark text, credited_cases integer, credited_quantity numeric, subtotal_amount numeric, cgst_amount numeric, sgst_amount numeric, igst_amount numeric, tax_amount numeric, adjustment_total numeric, quantity_fingerprint text, price_fingerprint text, blockers jsonb, legal_credit_note_number text, issued_at timestamptz, statutory_credit_note_id uuid, created_at timestamptz, created_by uuid, updated_at timestamptz, reviewed_at timestamptz, reviewed_by uuid, review_reason text, approved_at timestamptz, approved_by uuid
- `invoice_credit_note_number_allocations`: id uuid, series_id uuid, allocated_number bigint, formatted_number text, is_legal boolean, is_consumed boolean, proof_only boolean, allocated_at timestamptz
- `invoice_credit_note_number_series`: id uuid, financial_year_id uuid, series_code text, prefix text, pad_width integer, next_number bigint, last_allocated_number bigint, uniqueness_scope text, is_synthetic boolean, legal_allocation_enabled boolean, created_at timestamptz, created_by uuid, updated_at timestamptz
- `invoice_financial_years`: id uuid, ownership_code text, code text, label text, starts_on date, ends_on date, status text, legal_allocation_enabled boolean, created_at timestamptz, created_by uuid, updated_at timestamptz
- `invoice_note_events`: id uuid, invoice_note_id uuid, event_type text, actor_id uuid, from_status text, to_status text, note_version integer, payload jsonb, created_at timestamptz
- `invoice_note_lines`: id uuid, invoice_note_id uuid, line_no integer, order_line_id uuid, product_id uuid, lot_id uuid, crate_id uuid, product_sku text, product_name text, shipped_cases integer, billing_unit text, billed_units_per_case numeric, billed_quantity numeric, unit_amount numeric, line_amount numeric, price_id uuid, price_scope text, price_effective_from date, price_effective_to date. Money: unit_amount, line_amount. Quantity: shipped_cases and billed_quantity
- `invoice_notes`: id uuid, note_number text, status text, version integer, idempotency_key text, dispatch_id uuid, order_id uuid, shop_id uuid, branch_id uuid, as_of_date date, dispatch_confirmed_at timestamptz, currency_code text, billed_cases integer, billed_quantity numeric, subtotal_amount numeric, tax_amount numeric, grand_total numeric, quantity_fingerprint text, price_fingerprint text, remarks text, submitted_at timestamptz, submitted_by uuid, reviewed_at timestamptz, reviewed_by uuid, cancelled_at timestamptz, cancelled_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz, cancellation_reason text. Money: grand_total
- `invoice_number_allocations`: id uuid, series_id uuid, allocated_number bigint, formatted_number text, is_legal boolean, is_consumed boolean, proof_only boolean, allocated_at timestamptz
- `invoice_number_series`: id uuid, financial_year_id uuid, series_code text, prefix text, pad_width integer, next_number bigint, last_allocated_number bigint, uniqueness_scope text, is_synthetic boolean, legal_allocation_enabled boolean, created_at timestamptz, created_by uuid, updated_at timestamptz
- `invoice_tax_preview_lines`: id uuid, preview_id uuid, invoice_note_line_id uuid, product_id uuid, hsn_id uuid, hsn_version integer, hsn_sac_code text, schedule_id uuid, schedule_version integer, price_id uuid, price_unit_amount numeric, billed_quantity numeric, line_amount numeric, cgst_rate numeric, sgst_rate numeric, igst_rate numeric, taxable_value numeric, cgst_amount numeric, sgst_amount numeric, igst_amount numeric, tax_amount numeric, line_total numeric
- `invoice_tax_previews`: id uuid, invoice_note_id uuid, invoice_note_version integer, dispatch_id uuid, ownership_code text, is_current boolean, watermark text, pricing_treatment text, place_of_supply_basis text, supply_kind text, seller_state_code text, customer_state_code text, rounding_mode text, rounding_increment numeric, seller_identity_id uuid, seller_identity_version integer, shop_tax_id uuid, shop_tax_version integer, treatment_policy_id uuid, treatment_policy_version integer, place_policy_id uuid, place_policy_version integer, rounding_policy_id uuid, rounding_policy_version integer, component_policy_id uuid, component_policy_version integer, taxable_value numeric, cgst_amount numeric, sgst_amount numeric, igst_amount numeric, tax_amount numeric, invoice_total numeric, input_fingerprint text, calculated_at timestamptz, created_by uuid
- `leave_applications`: id uuid, employee_id uuid, leave_type text, from_date date, to_date date, days numeric, reason text, status text, created_by uuid, created_at timestamptz, updated_at timestamptz, reviewed_by uuid, reviewed_at timestamptz, review_note text
- `leave_balances`: id uuid, employee_id uuid, year integer, leave_type text, entitled integer, used integer, created_at timestamptz, updated_at timestamptz
- `order_events`: id uuid, order_id uuid, event_type text, from_status text, to_status text, actor_id uuid, note text, version integer, idempotency_key text, line_snapshot jsonb, availability_snapshot jsonb, created_at timestamptz
- `order_lines`: id uuid, order_id uuid, product_id uuid, requested_cases integer, created_at timestamptz. Quantity: requested_cases. No money column
- `order_shipment_events`: id uuid, shipment_id uuid, event_type text, from_status text, to_status text, actor_id uuid, shipment_version integer, payload jsonb, idempotency_key text, created_at timestamptz
- `order_shipment_lines`: id uuid, shipment_id uuid, order_line_id uuid, product_id uuid, ordered_cases integer, reserved_cases integer, picked_cases integer, proposed_cases integer, approved_cases integer
- `order_shipment_lots`: id uuid, shipment_id uuid, shipment_line_id uuid, reservation_id uuid, order_line_id uuid, product_id uuid, lot_id uuid, crate_id uuid, reserved_cases integer, picked_cases integer, proposed_cases integer, approved_cases integer, shipped_cases integer, released_cases integer
- `order_shipments`: id uuid, shipment_number text, order_id uuid, picking_request_id uuid, delivery_note_id uuid, dispatch_request_id uuid, backorder_id uuid, branch_id uuid, shop_id uuid, status text, revision integer, version integer, picked_fingerprint text, approval_fingerprint text, created_by uuid, gm_confirmed_by uuid, gm_confirmed_at timestamptz, accounts_approved_by uuid, accounts_approved_at timestamptz, dispatched_by uuid, dispatched_at timestamptz, cancelled_by uuid, cancelled_at timestamptz, cancellation_reason text, create_idempotency_key text, confirm_idempotency_key text, approve_idempotency_key text, cancel_idempotency_key text, created_at timestamptz, updated_at timestamptz
- `orders`: id uuid, order_number text, shop_id uuid, branch_id uuid, source text, source_reference text, notes text, created_by uuid, status text, version integer, idempotency_key text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, held_at timestamptz, held_by uuid, cancelled_at timestamptz, cancelled_by uuid, cancellation_reason text, created_at timestamptz, updated_at timestamptz, parent_order_id uuid, originating_shipment_id uuid, fulfilment_status text, voice_note_path text, cancellation_voice_note_path text. No money column
- `payroll_advances`: id uuid, employee_id uuid, granted_on date, amount numeric, outstanding numeric, note text, status text, created_at timestamptz, created_by uuid, settled_run_id uuid
- `payroll_employee_pay`: id uuid, employee_id uuid, effective_from date, effective_to date, basic numeric, da numeric, hra numeric, travel numeric, food numeric, notes text, created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid. Pay amounts are stored here and are not listed
- `payroll_pay_components`: code text, label text, kind text, calc_mode text, sort_order integer, is_active boolean, created_at timestamptz
- `payroll_periods`: id uuid, year_month text, period_start date, period_end date, status text, created_at timestamptz, created_by uuid, locked_at timestamptz, locked_by uuid
- `payroll_queries`: id uuid, run_id uuid, run_line_id uuid, status text, reason_code text, detail text, created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
- `payroll_run_events`: id uuid, run_id uuid, actor_id uuid, action text, metadata jsonb, occurred_at timestamptz
- `payroll_run_line_items`: id uuid, run_line_id uuid, component_code text, amount numeric, calc_note text
- `payroll_run_lines`: id uuid, run_id uuid, employee_id uuid, employee_code text, full_name text, designation text, branch_id uuid, branch_name text, bank_last4 text, pf_applicable boolean, esi_applicable boolean, pt_applicable boolean, basic numeric, da numeric, hra numeric, travel numeric, food numeric, sales_commission numeric, cleaning numeric, incentive numeric, batta numeric, milk_unloading numeric, lop numeric, advance_request numeric, other_deduction numeric, gross_amount numeric, deduction_amount numeric, net_amount numeric, flags jsonb, notes text, collection_commission numeric, delivery_commission numeric, overtime numeric. Individual amounts are not listed
- `payroll_runs`: id uuid, period_id uuid, branch_id uuid, status text, run_hash text, disbursed_reference text, employee_count integer, gross_total numeric, deduction_total numeric, net_total numeric, version integer, created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid, verifier_user_id uuid, cash_accountant_user_id uuid
- `payroll_statutory_policies`: id uuid, code text, label text, status text, effective_from date, effective_to date, pf_employee_rate numeric, pf_employer_rate numeric, pf_wage_ceiling numeric, esi_employee_rate numeric, esi_employer_rate numeric, esi_wage_ceiling numeric, pt_amount numeric, welfare_amount numeric, rounding text, source_note text, created_at timestamptz, created_by uuid, activated_at timestamptz, activated_by uuid
- `pc_categories`: id uuid, code text, name text, sort_order integer, is_active boolean, created_by uuid, created_at timestamptz, updated_at timestamptz
- `pc_ticket_attachments`: id uuid, ticket_id uuid, storage_path text, file_name text, mime_type text, size_bytes bigint, label text, uploaded_by uuid, created_at timestamptz, finalized_at timestamptz
- `pc_ticket_comments`: id uuid, seq bigint, ticket_id uuid, author_id uuid, body text, created_at timestamptz
- `pc_ticket_events`: id uuid, seq bigint, ticket_id uuid, action text, previous_status text, next_status text, reason text, version integer, actor_id uuid, created_at timestamptz
- `pc_ticket_items`: id uuid, ticket_id uuid, line_no integer, description text, quantity numeric, unit text, estimated_unit_cost numeric, estimated_total numeric. Cost: estimated_unit_cost
- `pc_tickets`: id uuid, ticket_no text, title text, description text, category_id uuid, subcategory text, kind text, scope_kind text, branch_id uuid, requester_id uuid, requester_role_code text, priority text, is_financial boolean, estimated_amount numeric, justification text, required_by date, suggested_payee text, status text, assignee_id uuid, version integer, idempotency_key text, submitted_at timestamptz, created_at timestamptz, updated_at timestamptz, updated_by uuid, approved_amount numeric, decided_at timestamptz, decided_by uuid, decision_notes text
- `permissions`: id uuid, code text, description text, created_at timestamptz
- `petty_cash_accounts`: id uuid, code text, name text, scope_kind text, branch_id uuid, is_active boolean, notes text, created_by uuid, created_at timestamptz, updated_at timestamptz
- `petty_cash_categories`: id uuid, code text, name text, sort_order integer, is_active boolean, created_at timestamptz, updated_at timestamptz
- `petty_cash_entries`: id uuid, account_id uuid, entry_no text, entry_date date, entry_kind text, category_id uuid, particulars text, amount numeric, payment_mode text, cost_branch_id uuid, vehicle_label text, employee_label text, voucher_ref text, bill_ref text, notes text, created_by uuid, created_at timestamptz, category_other text. Money: amount
- `petty_cash_events`: id uuid, account_id uuid, entry_id uuid, actor_id uuid, action text, metadata jsonb, occurred_at timestamptz
- `po_buyer_aliases`: id uuid, alias_kind text, alias_value text, shop_id uuid, created_by uuid, created_at timestamptz
- `po_documents`: id uuid, sha256 text, storage_path text, mime_type text, filename text, byte_size integer, gmail_message_id text, gmail_attachment_id text, gmail_thread_id text, sender_email text, subject text, received_at timestamptz, status text, rejection_reason text, is_purchase_order boolean, legibility text, po_number text, po_date text, delivery_date text, expiry_date text, buyer_name text, buyer_gstin text, buyer_email text, shipping_address text, supplier_gstin text, grand_total numeric, shop_id uuid, shop_match_method text, extraction_json jsonb, model text, order_id uuid, created_by uuid, reviewed_by uuid, created_at timestamptz, updated_at timestamptz, version integer. Money: grand_total. Buyer identity values are not reported
- `po_email_links`: document_id uuid, gmail_message_id text, gmail_attachment_id text, created_at timestamptz
- `po_flags`: id uuid, document_id uuid, line_id uuid, rule_code text, severity text, message text
- `po_item_aliases`: id uuid, buyer_key text, buyer_item_code text, product_id uuid, created_by uuid, created_at timestamptz
- `po_lines`: id uuid, document_id uuid, line_no integer, buyer_item_code text, ean text, hsn text, description text, quantity numeric, uom_raw text, units_per_pack numeric, rate numeric, amount numeric, product_id uuid, product_name text, match_method text, match_score numeric, requested_cases integer, skip_reason text, suggestions jsonb
- `product_categories`: id uuid, name text, description text, is_active boolean, created_at timestamptz, updated_at timestamptz
- `product_hsn_classifications`: id uuid, product_id uuid, version integer, status text, classification_kind text, hsn_sac_code text, effective_from date, effective_to date, fingerprint text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, superseded_at timestamptz, superseded_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz, ownership_code text
- `product_selling_price_events`: id uuid, price_id uuid, event_type text, payload jsonb, created_at timestamptz, created_by uuid
- `product_selling_prices`: id uuid, product_id uuid, shop_id uuid, currency_code text, unit_amount numeric, effective_from date, effective_to date, is_active boolean, created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid. Money: unit_amount
- `products`: id uuid, sku text, name text, supplier_id uuid, category_id uuid, is_active boolean, created_at timestamptz, updated_at timestamptz, expiry_policy text, billing_unit text, billed_units_per_case numeric, image_url text, piece_weight_grams numeric, hsn_sac_code text. No cost-price column
- `profiles`: id uuid, full_name text, employee_code text, is_active boolean, created_at timestamptz, updated_at timestamptz, phone_number text, email text
- `recurring_cost_categories`: id uuid, code text, name text, sort_order integer, is_active boolean, created_at timestamptz, updated_at timestamptz
- `recurring_cost_payments`: id uuid, cost_id uuid, due_date date, paid_on date, amount numeric, payment_mode text, voucher_ref text, notes text, created_by uuid, created_at timestamptz
- `recurring_costs`: id uuid, cost_no text, name text, category_id uuid, category_other text, payee text, amount numeric, frequency text, interval_months integer, start_date date, next_due_date date, end_date date, branch_id uuid, notes text, status text, created_by uuid, created_at timestamptz, updated_at timestamptz
- `role_permissions`: role_id uuid, permission_id uuid, created_at timestamptz
- `roles`: id uuid, code text, name text, description text, created_at timestamptz
- `route_day_crew`: delivery_date date, route_id uuid, vehicle_id uuid, driver_id uuid, updated_by uuid, updated_at timestamptz
- `route_day_crew_helpers`: delivery_date date, route_id uuid, helper_employee_id uuid, sort_order integer
- `route_list_delivery_persons`: route_list text, delivery_person_id uuid, updated_by uuid, updated_at timestamptz
- `sales_commission_clawback_lines`: id uuid, clawback_id uuid, damage_report_line_id uuid, product_id uuid, invoice_note_id uuid, invoice_note_line_id uuid, credit_ledger_id uuid, quantity_cases integer, unit_value numeric, line_value numeric, rate_pct_applied numeric, commission_amount numeric, created_at timestamptz
- `sales_commission_clawbacks`: id uuid, plan_id uuid, salesperson_id uuid, damage_report_id uuid, shop_id uuid, returned_value numeric, clawback_amount numeric, created_at timestamptz
- `sales_commission_clearings`: id uuid, plan_id uuid, salesperson_id uuid, clawback_id uuid, credit_ledger_id uuid, amount numeric, created_at timestamptz
- `sales_commission_ledger`: id uuid, plan_id uuid, salesperson_id uuid, order_id uuid, dispatch_id uuid, invoice_note_id uuid, invoice_amount numeric, rate_pct_applied numeric, commission_amount numeric, progress_before numeric, progress_after numeric, delivered_at timestamptz, credited_at timestamptz
- `sales_commission_ledger_lines`: id uuid, ledger_id uuid, plan_id uuid, product_id uuid, invoice_note_line_id uuid, line_amount numeric, rate_pct_applied numeric, commission_amount numeric, progress_before numeric, progress_after numeric, created_at timestamptz
- `sales_commission_plan_products`: id uuid, plan_id uuid, product_id uuid, target_amount numeric, base_rate_pct numeric, revised_rate_pct numeric, sort_order integer, created_at timestamptz, updated_at timestamptz
- `sales_commission_plans`: id uuid, salesperson_id uuid, period_start date, period_end date, target_amount numeric, base_rate_pct numeric, revised_rate_pct numeric, status text, created_by uuid, created_at timestamptz, updated_at timestamptz
- `sales_routes`: id uuid, code text, name text, weekday text, sort_order integer, is_active boolean, created_at timestamptz, updated_at timestamptz, route_list text
- `shop_document_dispatches`: id uuid, shop_id uuid, source_type text, source_id uuid, channel text, status text, recipient text, subject text, reference_number text, provider text, provider_message_id text, error_message text, requested_by uuid, sent_at timestamptz, created_at timestamptz, updated_at timestamptz
- `shop_financial_events`: id uuid, shop_id uuid, account_id uuid, event_type text, signed_amount numeric, transaction_date date, reference_number text, particulars text, remarks text, source_type text, source_id uuid, receipt_id uuid, actor_id uuid, posted_at timestamptz, idempotency_key text. Money: signed_amount
- `shop_ledger_accounts`: id uuid, shop_id uuid, created_at timestamptz
- `shop_payment_receipts`: id uuid, shop_id uuid, receipt_number text, payment_method text, amount numeric, received_on date, reference_text text, notes text, posted_by uuid, posted_at timestamptz, idempotency_key text. Money: amount
- `shop_return_debit_note_lines`: id uuid, debit_note_id uuid, line_no integer, damage_report_line_id uuid, product_id uuid, product_sku text, product_name text, quantity_cases integer, invoice_note_id uuid, invoice_note_line_id uuid, unit_amount numeric, line_amount numeric, billing_unit text, billed_units_per_case numeric
- `shop_return_debit_notes`: id uuid, note_number text, status text, version integer, idempotency_key text, damage_report_id uuid, shop_id uuid, godown_id uuid, returned_cases integer, subtotal_amount numeric, cgst_amount numeric, sgst_amount numeric, igst_amount numeric, tax_amount numeric, grand_total numeric, notes text, created_by uuid, created_at timestamptz, updated_at timestamptz, issued_by uuid, issued_at timestamptz
- `shop_sales_route_memberships`: id uuid, shop_id uuid, route_id uuid, visit_sequence integer, created_at timestamptz, updated_at timestamptz
- `shop_salesperson_assignments`: id uuid, shop_id uuid, salesperson_id uuid, is_active boolean, assigned_at timestamptz, assigned_by uuid, revoked_at timestamptz, revoked_by uuid
- `shop_tax_identities`: id uuid, shop_id uuid, version integer, status text, billing_name text, billing_address text, shipping_address text, state_name text, state_code text, gstin text, registration_status text, effective_from date, effective_to date, fingerprint text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, superseded_at timestamptz, superseded_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz, ownership_code text
- `shops`: id uuid, name text, phone text, address text, is_active boolean, created_at timestamptz, updated_at timestamptz, email text, preferred_channel text, whatsapp_phone text. Contact values are not reported
- `statutory_config_events`: id uuid, entity_type text, entity_id uuid, event_type text, from_status text, to_status text, payload jsonb, actor_id uuid, created_at timestamptz
- `statutory_invoice_cancellations`: id uuid, statutory_invoice_id uuid, reason text, status text, credit_note_id uuid, actor_id uuid, created_at timestamptz
- `statutory_invoice_events`: id uuid, statutory_invoice_id uuid, event_type text, actor_id uuid, payload jsonb, created_at timestamptz
- `statutory_invoice_lines`: id uuid, statutory_invoice_id uuid, invoice_note_line_id uuid, line_no integer, product_id uuid, product_sku text, product_name text, shipped_cases integer, billed_quantity numeric, billing_unit text, unit_amount numeric, line_amount numeric, hsn_sac_code text, taxable_value numeric, tax_amount numeric, line_total numeric
- `statutory_invoice_tax_components`: id uuid, statutory_invoice_id uuid, statutory_invoice_line_id uuid, component_code text, rate numeric, amount numeric
- `statutory_invoices`: id uuid, invoice_note_id uuid, tax_preview_id uuid, invoice_note_version integer, dispatch_id uuid, quantity_fingerprint text, price_fingerprint text, tax_input_fingerprint text, seller_identity_id uuid, seller_snapshot jsonb, customer_identity_id uuid, customer_snapshot jsonb, financial_year_id uuid, number_allocation_id uuid, formatted_number text, status text, issued_at timestamptz, legal_invoice_number text, created_at timestamptz, created_by uuid
- `statutory_operating_ownership`: id uuid, ownership_code text, version integer, status text, effective_from date, effective_to date, fingerprint text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, superseded_at timestamptz, superseded_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz
- `statutory_policies`: id uuid, policy_kind text, version integer, status text, payload jsonb, effective_from date, effective_to date, fingerprint text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, superseded_at timestamptz, superseded_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz, ownership_code text
- `statutory_seller_identities`: id uuid, ownership_code text, version integer, status text, legal_name text, registered_address text, state_name text, state_code text, gstin text, pan text, fssai_license text, msme_registration text, contact_phone text, contact_email text, bank_account_name text, bank_account_number text, bank_ifsc text, bank_name text, signature_caption text, seal_caption text, signature_storage_path text, seal_storage_path text, effective_from date, effective_to date, fingerprint text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, superseded_at timestamptz, superseded_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz. Identity and bank values are not reported
- `stock_adjustment_events`: id uuid, request_id uuid, event_type text, actor_id uuid, from_status text, to_status text, request_version integer, note text, created_at timestamptz
- `stock_adjustment_line_lot_allocations`: adjustment_line_id uuid, lot_id uuid, quantity integer
- `stock_adjustment_lines`: id uuid, request_id uuid, verification_line_id uuid, crate_id uuid, product_id uuid, variance_cases integer, requested_cases integer, released boolean, created_at timestamptz
- `stock_adjustment_requests`: id uuid, request_number text, godown_id uuid, verification_id uuid, evidence_id uuid, compensates_request_id uuid, status text, exceptional boolean, version integer, reason_code text, note text, requested_by uuid, approved_by uuid, approved_at timestamptz, posted_by uuid, posted_at timestamptz, posted_transaction_id uuid, idempotency_key text, created_at timestamptz, updated_at timestamptz
- `stock_balances`: crate_id uuid, product_id uuid, quantity integer. Quantity: quantity in cases. Current snapshot, no date column
- `stock_delivery_return_events`: id uuid, return_id uuid, event_type text, actor_id uuid, from_status text, to_status text, return_version integer, payload jsonb, created_at timestamptz
- `stock_delivery_return_lots`: id uuid, return_id uuid, order_line_id uuid, product_id uuid, lot_id uuid, source_crate_id uuid, reservation_id uuid, dispatched_cases integer, delivered_cases integer, saleable_cases integer, damaged_cases integer, uncertain_cases integer, missing_cases integer, receiving_crate_id uuid, posted_crate_id uuid
- `stock_delivery_returns`: id uuid, dispatch_id uuid, branch_id uuid, return_number text, status text, version integer, declared_returned_cases integer, handed_back_at timestamptz, handed_back_by uuid, handback_notes text, counted_at timestamptz, counted_by uuid, approved_at timestamptz, approved_by uuid, approval_fingerprint text, posted_at timestamptz, posted_by uuid, posted_transaction_id uuid, closed_at timestamptz, closed_by uuid, cancelled_at timestamptz, cancelled_by uuid, cancellation_reason text, related_damage_report_ids ARRAY, created_at timestamptz, created_by uuid, updated_at timestamptz
- `stock_dispatch_assignments`: id uuid, dispatch_id uuid, assignee uuid, assigned_by uuid, assigned_at timestamptz, unassigned_at timestamptz, unassigned_by uuid, reason text, vehicle_id uuid
- `stock_dispatch_delivery_attempts`: id uuid, dispatch_id uuid, attempt_number integer, outcome text, actor_id uuid, attempted_at timestamptz, reason text, payload jsonb
- `stock_dispatch_events`: id uuid, dispatch_id uuid, event_type text, actor_id uuid, from_status text, to_status text, dispatch_version integer, payload jsonb, idempotency_key text, created_at timestamptz
- `stock_dispatch_outcome_lines`: id uuid, dispatch_id uuid, order_line_id uuid, product_id uuid, dispatched_cases integer, delivered_cases integer, undelivered_cases integer, created_at timestamptz
- `stock_dispatch_pod_assets`: id uuid, dispatch_id uuid, asset_kind text, storage_path text, mime_type text, file_size integer, uploaded_by uuid, uploaded_at timestamptz, verified_at timestamptz
- `stock_dispatch_requests`: id uuid, request_number text, order_id uuid, picking_request_id uuid, delivery_note_id uuid, branch_id uuid, status text, version integer, stock_consumed boolean, posted_transaction_id uuid, dispatched_by uuid, dispatched_at timestamptz, assigned_to uuid, assigned_by uuid, assigned_at timestamptz, in_transit_at timestamptz, delivered_at timestamptz, exception_at timestamptz, cancelled_at timestamptz, cancelled_by uuid, cancellation_reason text, exception_reason text, physical_return_status text, recipient_name text, acknowledgement_notes text, acknowledged_at timestamptz, acknowledged_by uuid, created_by uuid, idempotency_key text, request_fingerprint text, confirm_idempotency_key text, created_at timestamptz, updated_at timestamptz, vehicle_id uuid, delivery_outcome text, proof_reference text, return_required boolean, attempted_at timestamptz, pod_photo_path text, pod_signature_path text, pod_latitude numeric, pod_longitude numeric, pod_geo_accuracy_m numeric, pod_captured_at timestamptz, driver_copy_invoice_note_id uuid, driver_copy_sent_at timestamptz, driver_copy_sent_by uuid, driver_copy_acknowledged_at timestamptz, driver_copy_acknowledged_by uuid, stock_onboarded_at timestamptz, stock_onboarded_by uuid
- `stock_ledger`: id uuid, transaction_id uuid, product_id uuid, crate_id uuid, quantity integer, actor_id uuid, posted_at timestamptz, lot_id uuid. Quantity: signed cases
- `stock_legacy_lot_seeds`: crate_id uuid, product_id uuid, lot_id uuid, quantity integer, seeded_at timestamptz, seeded_by uuid
- `stock_lot_attribution_baselines`: lot_id uuid, crate_id uuid, session_id uuid, quantity integer, created_at timestamptz
- `stock_lot_aware_applications`: transaction_id uuid, delta_fingerprint text, applied_at timestamptz
- `stock_lot_balances`: lot_id uuid, crate_id uuid, quantity integer, updated_at timestamptz
- `stock_lot_reconciliation_attributions`: session_id uuid, crate_id uuid, product_id uuid, source_lot_id uuid, remaining_unattributed integer, attributed_quantity integer, unknown_quantity integer, applied_by uuid, applied_at timestamptz
- `stock_lot_reconciliation_events`: id uuid, session_id uuid, event_type text, actor_id uuid, from_status text, to_status text, session_version integer, idempotency_key text, payload jsonb, created_at timestamptz
- `stock_lot_reconciliation_lines`: id uuid, session_id uuid, crate_id uuid, product_id uuid, expected_quantity integer, counted_quantity integer, counted_by uuid, counted_at timestamptz, is_found_product boolean, created_at timestamptz, updated_at timestamptz
- `stock_lot_reconciliation_lot_entries`: id uuid, line_id uuid, manufacturer_lot_code text, expiry_date date, expiry_unknown boolean, identity_unknown boolean, quantity integer, condition text, created_at timestamptz
- `stock_lot_reconciliation_scope_crates`: id uuid, session_id uuid, crate_id uuid, holds_scope boolean, selected_at timestamptz
- `stock_lot_reconciliations`: id uuid, session_number text, godown_id uuid, status text, version integer, idempotency_key text, notes text, created_by uuid, submitted_by uuid, submitted_at timestamptz, reviewed_by uuid, reviewed_at timestamptz, rejection_reason text, review_notes text, cancelled_by uuid, cancelled_at timestamptz, cancellation_reason text, expected_frozen_at timestamptz, created_at timestamptz, updated_at timestamptz, applied_by uuid, applied_at timestamptz
- `stock_lots`: id uuid, product_id uuid, supplier_id uuid, manufacturer_lot_code text, manufactured_on date, expiry_date date, received_on timestamptz, status text, origin text, source_receipt_line_id uuid, source_transaction_id uuid, notes text, created_at timestamptz, created_by uuid, branch_id uuid
- `stock_picking_events`: id uuid, picking_request_id uuid, event_type text, actor_id uuid, from_status text, to_status text, request_version integer, payload jsonb, idempotency_key text, created_at timestamptz
- `stock_picking_exceptions`: id uuid, picking_request_id uuid, reservation_id uuid, exception_type text, message text, quantity integer, created_by uuid, created_at timestamptz
- `stock_picking_requests`: id uuid, request_number text, order_id uuid, branch_id uuid, status text, version integer, assigned_to uuid, created_by uuid, started_by uuid, started_at timestamptz, completed_by uuid, completed_at timestamptz, handed_off_by uuid, handed_off_at timestamptz, cancelled_by uuid, cancelled_at timestamptz, cancellation_reason text, blocked_reason text, idempotency_key text, created_at timestamptz, updated_at timestamptz, assigned_by uuid, assigned_at timestamptz
- `stock_receipt_line_lot_attributions`: id uuid, receipt_line_id uuid, carton_quantity integer, manufacturer_lot_code text, manufactured_on date, expiry_date date, sort_order integer, created_at timestamptz, created_by uuid
- `stock_receipt_lines`: id uuid, receipt_id uuid, product_id uuid, destination_crate_id uuid, document_cases integer, counted_cases integer, damaged_cases integer, accepted_cases integer, created_at timestamptz, price_per_case numeric, buying_price_per_piece numeric, selling_price_per_piece numeric, billed_units_per_case numeric. Cost price: price_per_case and buying_price_per_piece. Quantity: case columns
- `stock_receipt_receiving_proofs`: id uuid, receipt_id uuid, storage_path text, mime_type text, file_size integer, note text, uploaded_by uuid, uploaded_at timestamptz, verified_at timestamptz, created_at timestamptz
- `stock_receipts`: id uuid, receipt_number text, godown_id uuid, supplier_id uuid, document_reference text, normalized_document_reference text, received_date date, status text, notes text, hold_reason text, created_by uuid, created_at timestamptz, updated_at timestamptz, verified_by uuid, verified_at timestamptz, posted_at timestamptz, cancelled_by uuid, cancelled_at timestamptz, cancellation_reason text, posting_idempotency_key text, posting_fingerprint text, refill_request_id uuid
- `stock_refill_request_events`: id uuid, refill_request_id uuid, actor_id uuid, action text, previous_status text, next_status text, reason text, version integer, created_at timestamptz
- `stock_refill_request_lines`: id uuid, refill_request_id uuid, product_id uuid, requested_cases integer, created_at timestamptz, updated_at timestamptz
- `stock_refill_requests`: id uuid, request_number text, supplier_id uuid, destination_godown_id uuid, status text, notes text, version integer, created_by uuid, created_at timestamptz, updated_by uuid, updated_at timestamptz, submitted_by uuid, submitted_at timestamptz, held_by uuid, held_at timestamptz, hold_reason text, decided_by uuid, decided_at timestamptz, decision_reason text, idempotency_key text, request_fingerprint text, submit_idempotency_key text, decision_idempotency_key text
- `stock_refill_supplier_communications`: id uuid, refill_request_id uuid, supplier_id uuid, destination_godown_id uuid, channel text, communicated_at timestamptz, external_reference text, notes text, recorded_by uuid, recorded_at timestamptz, acknowledgement_status text, acknowledgement_at timestamptz, acknowledgement_reference text, acknowledgement_notes text, acknowledgement_reason text, acknowledged_by uuid, acknowledged_recorded_at timestamptz, send_idempotency_key text, send_fingerprint text, acknowledgement_idempotency_key text, acknowledgement_fingerprint text
- `stock_refill_supplier_dispatches`: id uuid, refill_request_id uuid, supplier_id uuid, destination_godown_id uuid, supplier_dispatch_reference text, dispatched_on date, expected_arrival_on date, transport_provider text, vehicle_reference text, tracking_reference text, notes text, recorded_by uuid, recorded_at timestamptz, updated_by uuid, updated_at timestamptz, idempotency_key text, fingerprint text
- `stock_reservations`: id uuid, picking_request_id uuid, order_id uuid, order_line_id uuid, product_id uuid, crate_id uuid, lot_id uuid, branch_id uuid, reserved_cases integer, picked_cases integer, status text, created_by uuid, created_at timestamptz, updated_at timestamptz
- `stock_transactions`: id uuid, transaction_type text, reference_number text, actor_id uuid, posted_at timestamptz, idempotency_key text, request_fingerprint text, notes text, product_id uuid, source_crate_id uuid, destination_crate_id uuid, quantity integer, receipt_id uuid, receipt_line_id uuid, adjustment_request_id uuid, dispatch_request_id uuid, damage_report_id uuid, damage_posting_kind text, delivery_return_id uuid
- `stock_verification_counts`: id uuid, verification_id uuid, line_id uuid, count_kind text, counted_cases integer, counted_by uuid, counted_at timestamptz, line_version integer
- `stock_verification_evidence`: id uuid, verification_id uuid, verification_line_id uuid, storage_path text, mime_type text, file_size bigint, uploaded_by uuid, uploaded_at timestamptz, note text, verified_at timestamptz, created_at timestamptz
- `stock_verification_lines`: id uuid, verification_id uuid, crate_id uuid, product_id uuid, expected_cases integer, counted_cases integer, recount_cases integer, first_counted_by uuid, first_counted_at timestamptz, recounted_by uuid, recounted_at timestamptz, line_version integer, recount_requested boolean, ledger_movement_cases integer, reconciled_expected_cases integer, final_variance_cases integer, discrepancy_status text, discrepancy_reason text, reviewed_by uuid, reviewed_at timestamptz, acknowledged_ledger_ids ARRAY, inactive_review_reason text, inactive_reviewed_by uuid, inactive_reviewed_at timestamptz, reviewed_product_active boolean, reviewed_crate_active boolean, reviewed_zone_active boolean, created_at timestamptz, updated_at timestamptz, variance_reason_code text, variance_reason_note text
- `stock_verification_scopes`: id uuid, verification_id uuid, zone_id uuid, crate_id uuid, selected_at timestamptz, inactive_review_reason text, inactive_reviewed_by uuid, inactive_reviewed_at timestamptz, reviewed_zone_active boolean, reviewed_crate_active boolean
- `stock_verification_snapshot_entries`: verification_id uuid, ledger_id uuid
- `stock_verifications`: id uuid, verification_number text, godown_id uuid, business_date date, status text, snapshot_at timestamptz, snapshot_ledger_boundary text, started_by uuid, started_at timestamptz, submitted_by uuid, submitted_at timestamptz, reviewed_by uuid, reviewed_at timestamptz, closed_by uuid, closed_at timestamptz, closure_result text, closure_note text, correction_request_status text, created_at timestamptz, updated_at timestamptz, planned_crate_count integer, daily_scope_kind text, manager_return_note text, submission_revision integer, returned_by uuid, returned_at timestamptz
- `suppliers`: id uuid, name text, phone text, email text, is_active boolean, created_at timestamptz, updated_at timestamptz
- `tax_rate_schedules`: id uuid, schedule_code text, version integer, status text, hsn_sac_code text, cgst_rate numeric, sgst_rate numeric, igst_rate numeric, treatment text, effective_from date, effective_to date, fingerprint text, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz, verified_by uuid, superseded_at timestamptz, superseded_by uuid, created_at timestamptz, created_by uuid, updated_at timestamptz, ownership_code text
- `user_branch_assignments`: id uuid, user_id uuid, branch_id uuid, assigned_by uuid, created_at timestamptz
- `user_roles`: id uuid, user_id uuid, role_id uuid, assigned_by uuid, created_at timestamptz
- `vehicle_capacity_events`: id uuid, vehicle_id uuid, previous_capacity_kg numeric, new_capacity_kg numeric, previous_capacity_cases integer, new_capacity_cases integer, previous_status text, new_status text, verification_basis text, actor_id uuid, created_at timestamptz
- `vehicles`: id uuid, branch_id uuid, registration_number text, registration_normalized text, vehicle_type text, display_name text, capacity_cases integer, notes text, is_active boolean, created_by uuid, created_at timestamptz, updated_by uuid, updated_at timestamptz, deactivated_at timestamptz, deactivated_by uuid, capacity_kg numeric, capacity_status text, capacity_verification_basis text, capacity_verified_at timestamptz, capacity_verified_by uuid, capacity_init_key text
- `zones`: id uuid, branch_id uuid, code text, name text, description text, is_active boolean, created_at timestamptz, updated_at timestamptz, location_role text

---

## 4. Business rules

### Order value

Orders do not store money. `order_lines.requested_cases` is the ordered quantity (`src/lib` order APIs and live columns). Rupee value appears later on the invoice note: `invoice_note_lines.line_amount = round(billed_quantity * unit_amount, 2)` and `invoice_notes.grand_total` (`supabase/migrations/20261219040000_invoice_missing_selling_price.sql`). Selling price comes from `product_selling_prices.unit_amount`.

### Delivered value

A dispatch is fully delivered only when status is `delivered`, `delivery_outcome` is `delivered`, `delivered_at` is set, the order is not cancelled, and `fulfilment_status` is `fulfilled` (`app_private.dispatch_is_fully_delivered` in `supabase/migrations/20261222142000_collection_fully_delivered_orders_only.sql`).

Collectible amount for one delivered dispatch prefers the latest open invoice-note `grand_total` (`draft`, `submitted`, or `reviewed`). If none exists, it falls back to catalog pricing of delivered cases (`app_private.delivered_dispatch_collection_amount` in `supabase/migrations/20261222133000_shop_collections.sql`).

### Collections

`app_private.shop_collection_snapshot` (`20261222142000_collection_fully_delivered_orders_only.sql`):

- `delivered_amount`: sum of delivered dispatch collection amounts when every amount is available; otherwise null.
- `collected_amount`: sum of `shop_payment_receipts.amount` for the shop.
- `ledger_balance`: sum of `shop_financial_events.signed_amount`, excluding invoice events whose dispatch is not fully delivered.
- `tab_balance`: ledger balance plus delivered amounts not yet on the ledger.
- `yet_to_collect`: `greatest(tab_balance, 0)`.

Client display rule: missing prices stay unavailable, not zero (`src/lib/collections/rules.ts`).

### Outstanding amount

On Collection, outstanding is `yet_to_collect`. There is no separate owner outstanding card on Overview.

### Commission

Latest month sync definition found in files: `app_private.commission_batta_sync_month` in `supabase/migrations/20261217210000_commission_detail_and_negative.sql`. Later files call that function. The live function body was not re-dumped in full for this report.

- Sales: copies `sales_commission_ledger.commission_amount` for IST delivery dates in the month. Payable amount is commission minus clearings, not below zero.
- Collection: `round(receipt.amount * collection_rate_pct / 100 / salesperson_count, 2)` for posted receipts in the month, split across active shop salespeople.
- Delivery: reviewed invoice `grand_total` times full or supported rate, split across crew. Last crew member gets the rounding remainder. Immigrant crew stay in the split; payable share is zero.
- Overtime: after shift end plus grace minutes, hours times driver or helper hourly rate. Default shift end in that function is 17:30 if no current shift. OT-exempt shops skip overtime for that delivery day.
- Negative: opening uncleared clawback, shop-return clawback, and later clearings.

Display helpers: `src/lib/commission-batta/rules.ts`.

Separate sales-commission plans use invoice value, target, and rate (`sales_commission_plans`, `sales_commission_ledger`). Live ledger row count is 0.

### Batta

`app_private.commission_batta_sync_batta` in `supabase/migrations/20261222190000_commission_batta_rebuild.sql`: once per delivered dispatch in the IST month, each driver and helper gets the short or long route batta from settings. Immigrant payable amount is zero. A rebuild deletes the month's batta lines first so a second sync does not double them.

### Attendance

Day labels (`src/lib/attendance/rules.ts`): Pending punch-in; Waiting for punch-out; Missing out punch; Complete. A valid out needs at least two punches and a last punch at or after shift end minus the valid-out window. Driver and Helper Out selfies may close the day without that early-out rule.

Mercy and LOP (`src/lib/attendance/mercy-rules.ts`): delay inside mercy minutes uses one monthly mercy. After mercies are used, that short delay is half LOP. Delay beyond mercy plus half-LOP extra minutes is full LOP. Missing morning punch-in is full LOP. Missing evening punch-out is half LOP. Two half-LOP sides on one day become full LOP. Defaults: 15 mercy minutes, 2 monthly mercies, 15 half-LOP extra minutes. Live rules are stored in `alm_attendance_rules`.

Delivery selfies count as punches only after Accounts verification (`delivery_attendance_marks.status = verified`).

A holiday with `office_working = true` still expects office attendance. A closed holiday or Sunday is Off/Holiday, not LOP (`src/lib/attendance/staff-calendar.ts`, `src/lib/attendance/overview.ts`).

`attendance_device_user_summary` was created in `supabase/migrations/20261204180000_attendance_alm.sql` and replaced by `attendance_device_user_daily`. The live public schema does not contain `attendance_device_user_summary`.

### Salary

`src/lib/payroll/rules.ts` and `public.payroll_compute_run` (aligned with `supabase/migrations/20261219150000_payroll_salary_statement_compute.sql`):

- Earnings = basic + DA + HRA + travel + food + sales commission + collection commission + delivery commission + cleaning + incentive + overtime + batta + milk unloading.
- Live `app_private.commission_batta_write_payroll` copies sales, collection, delivery, and overtime payable amounts onto the payroll line. It does not write `batta`. Live `commission_batta_apply_payroll` calls that writer. `payroll_save_employee_month_amounts` can still set `batta` by hand. Of 48 live payroll lines, 0 have a non-zero batta amount. Individual amounts are not listed.
- Gross = max(earnings − LOP, 0).
- Permanent PF base = min(max(basic + DA − LOP, 0), ceiling). PF uses the policy rate and rounding.
- ESI employee amount uses ROUNDUP of the ESI base times the rate. ESI base includes basic, DA, HRA, travel, and commissions, minus LOP.
- Temporary staff: no PF, ESI, professional tax, or welfare.
- Net = gross − (PF + ESI + PT + welfare + advance + other deduction).
- LOP amount is stored on the payroll line. Automatic LOP from attendance into payroll was **Not found** as a described automatic writer in the files read; the compute note marks LOP as manual.

Individual package and run amounts are not listed.

### Expenses

Petty cash signed balance: expenses reduce the cash book; `top_up` and `opening` increase it (`app_private.petty_cash_signed_amount`, `supabase/migrations/20261212140000_m9_4_petty_cash_ledger.sql`). Procurement spend uses ticket estimated and approved amounts. Recurring costs store amount, frequency, and payments. Purchasing overview shows no spending totals. A combined owner expense total on Overview was **Not found**.

### Stock on hand, reserved, available

- On hand: `stock_balances.quantity` in cases. Dashboard sums this for authorized crates (`get_operations_dashboard`).
- Lot on hand: `stock_lot_balances.quantity`.
- Reserved: sum of `stock_reservations.reserved_cases` where status is `active`. Dashboard hint: reservations are not stock deductions (`DashboardKpiGrid.tsx`).
- Available to pick: when dual-write is on, sum of `app_private.picking_available_cases(lot, crate)` for available lots. That function returns 0 for a quarantine crate, otherwise `greatest(on_hand − active reserved lot cases − active damage hold lot cases, 0)` (`supabase/migrations/20261026160000_damage_stock_isolation_and_disposition.sql`). Live dashboard function still uses this reserved sum.
- Live flags: dual-write enabled, aggregate-only blocked.

### Expiry and damage

Lots store `expiry_date` and status `available`, `quarantined`, `expired_blocked`, `legacy_unattributed`. Near-expiry warning days live in `app_configuration` key `stock.near_expiry_warning_days`; live value 90. Lot reports use that warning (`src/lib/reports/api.ts`, operational intelligence migration).

Damage quantity is cases on report lines and holds. Verified damage can isolate stock. Overview damage counts come from `get_damage_dashboard`.

---

## 5. Current Overview page

Source: `src/pages/dashboard/DashboardPage.tsx`.

Time zones:

- Snapshot RPCs return `timezone: "UTC"` (`src/lib/reports/api.ts`).
- Period window uses UTC calendar days (`src/features/dashboard/period-window.ts`). Default is last 7 UTC days including today (`use-dashboard-period.ts`). Presets: Today, Last 7 days, Last 30 days. Maximum 93 days. The header select has no custom range even though the period type allows `custom`.
- Header "Refreshed" time uses IST (`formatIst` in `DashboardHeader.tsx`).
- Snapshot KPIs ignore the reporting period. The chip says "Stock and queues stay current".
- Overview calls `getOperationsDashboard(null)` and period metrics with `filter_branch: null`. Godown filter is not on this page.

### Header

Label: Operations Dashboard. Shows signed-in email, role labels, IST refresh time, reporting period, refresh. The period select says `Today`, `Last 7 days`, and `Last 30 days`. The chip beside it uses `periodLabel`, which adds `(UTC)`. Links: none except period and refresh.

### Historical activity

Component: `ActivityTrends` → `PeriodActivityPanel`. Data: `get_operations_dashboard_period`.

| Label | Calculation | Date column | Links |
|---|---|---|---|
| Orders created | Count of orders in the UTC window | `orders.created_at` | none |
| Packing handoffs | Count of picking requests with `handed_off_at` in the window | `handed_off_at` | none |
| Dispatches confirmed | Count of consumed dispatches with `dispatched_at` in the window | `dispatched_at` | none |
| Receipts created | Count of receipts created in the window | `stock_receipts.created_at` | none |
| Damage reports created | Count of damage reports if `damage.read` | `damage_reports.created_at` | none |

The panel prints the total and "N UTC days". It does not draw a line chart. Unauthorized metrics are hidden, not shown as zero. The period RPC comment says it does not return stock snapshots (`supabase/migrations/20261107140000_operations_dashboard_period_metrics.sql`). `PERIOD_EXCLUDED_SNAPSHOT_FIELDS` is defined in `src/features/dashboard/period-metrics.ts` and is used by a unit test. The dashboard UI does not import it.

### Executive snapshot KPIs

`DashboardKpiGrid.tsx`. Snapshot, no date filter.

| Label | Source | Link |
|---|---|---|
| Cartons on hand | `inventory.total_cartons_on_hand` = sum of `stock_balances.quantity` | `/inventory` |
| Available to pick | `inventory.available_to_pick` | `/inventory` |
| Reserved cases | `inventory.active_reserved_cartons` | `/picking` (hidden sidebar route) |
| Verified orders | count of orders with status `verified` | `/orders/verification` |
| Ready for dispatch | count of picking requests `ready_for_dispatch` | `/dispatch` |
| Delivered | `dispatch.delivered`, or assigned `deliveries.delivered` if dispatch is not visible | `/delivery-runs` |

### Attention, chart, availability

Shown together when inventory is visible.

Attention rows (`AttentionQueue.tsx`), only when count > 0:

| Label | Source | Link |
|---|---|---|
| Held orders | `orders.held` | `/orders` |
| Orders awaiting packing | verified orders with no non-cancelled picking request | `/picking` |
| Packing blocked | `picking.blocked` | `/picking/exceptions` |
| Packing exception rows | `picking.exception_rows` | `/picking/exceptions` |
| Delivery exceptions | `dispatch.exception` | `/dispatch` |
| Pending proof of delivery | consumed dispatches in `dispatched` or `in_transit` | `/delivery-runs` |
| Assigned delivery exceptions | driver-assigned exceptions | `/delivery-runs` |
| Pending receiving | receipts in draft, submitted, or held | `/receiving` |
| Open stock adjustments | adjustments in draft, submitted, returned, or approved | `/stock-adjustments` |
| Pending stock counts | verifications not closed | `/stock-verification` |
| Pending physical returns | `operations.pending_physical_returns` | `/delivery-runs` |
| Missing expiry policy | `operations.unclassified_products` | `/inventory` |
| Damage awaiting verification | `damage.totals.pending_verification` | `/damage/verification` |
| Active damage holds | `damage.totals.active_hold_cases` | `/damage/quarantine` |
| Quarantined cases | `damage.totals.quarantined_cases` | `/damage/quarantine` |
| Pending exceptional damage | `damage.totals.pending_exceptional` | `/damage` |

Stock Distribution (`InventoryDistributionChart.tsx`): Recharts bar chart of `inventory.stock_by_godown` carton cases. Snapshot. Bars are display-only on Overview. Inactive flags come from `useStockLocations().branches` (`src/pages/dashboard/DashboardPage.tsx`), not from the dashboard RPC.

Inventory Availability (`InventoryAvailability.tsx`): On hand, Reserved, Available to pick, Lot-attributed. Same snapshot fields as the KPI row. Links: inventory, except Reserved links to `/picking`.

### Order-to-delivery pipeline

`OrderPipeline.tsx`. Counts from different tables. The page says they are not conversion rates.

Steps: Draft, submitted label, Held, Verified (orders); Packing, Ready, Blocked (picking); Preparing, Dispatched, In transit, Delivered, Exception (dispatch). If dispatch is hidden and deliveries are visible: Open runs, Delivered, Exception. Also shows dispatched cartons from DISPATCH ledger quantity when present.

Links follow `DASHBOARD_DESTINATIONS` in `metric-map.ts`.

### Operations by Module

`OperationsModuleGrid.tsx`. Pending and exception counts.

| Card | Pending | Link |
|---|---|---|
| Receiving | pending_receiving | `/receiving?panel=verification` |
| Daily stock verification | pending_verification | `/stock-verification` |
| Adjustments | pending_adjustments | `/stock-adjustments` |
| Stock transfers | no count | `/inventory/transfers` |
| Packing | picking status `picking`; exception = blocked | `/picking` |
| Dispatch | preparing; exception = exception | `/dispatch` |
| Damage management | pending verification; exception = pending exceptional | `/damage` |

### Quick actions and report links

Quick actions shown: Open packing, Review dispatches, Start daily count, Review damage, Open inventory, Review pending receipts. Filtered by permission.

If `reports.read`: links to `/reports/inventory`, `/reports/orders-picking`, `/reports/dispatch`.

### What looks wrong or double-counted

- Cartons on hand appears on the KPI grid and again as On hand in Inventory Availability.
- Reserved cases appears on the KPI grid and again in Inventory Availability. Both link reserved cases to `/picking`, which is off the sidebar.
- Ready for dispatch and Packing cards still appear even though Packing is off the sidebar.
- Verified orders KPI links to Order verification, while the pipeline Verified step uses the same destination. Draft and Held link to `/orders`.
- Delivered appears as a KPI and again in the pipeline.
- Pending proof of delivery counts both `dispatched` and `in_transit`. The pipeline also shows those two statuses separately.
- Historical activity uses UTC days. Attendance and commission use IST. An IST evening event can fall on the next or previous UTC day.
- Period receipts count `created_at`, not `posted_at` or `received_date`.
- Overview has no sales, collection, outstanding, margin, payroll, or expense figure.
- Accounts has `damage.inbound.verify` but not `damage.read`. Period damage counts require `damage.read`, so Accounts may see damage attention from the damage dashboard and still miss the period damage count.
- `GodownPerformanceCards.tsx` exists and is not rendered by `DashboardPage.tsx`. `DashboardFilters.tsx` is an empty marker and is not imported.
- Period chips are labelled `Today (UTC)`, `Last 7 days (UTC)`, and `Last 30 days (UTC)` (`src/features/dashboard/use-dashboard-period.ts`). From 00:00 to 05:29 IST, UTC today is still the previous IST calendar day.
- The Verified orders hint says "Verified, not cancelled", but the count is every order with status `verified`. Order status stays verified after packing, dispatch, and delivery, so the card includes those later states. It links to `/orders/verification`.
- Office Delivered requires `stock_consumed`. The driver-only Delivered count does not.
- Packing exception rows count every `stock_picking_exceptions` row. There is no open-status filter.
- Missing expiry policy is company-wide and is not filtered by godown.
- Pending exceptional damage includes requests in `requested` or `approved`. Quarantined cases are a subset of active or transferred holds, so the same cases can appear in both attention rows.
- Sidebar `/delivery-runs` badge adds `in_transit`, `pending_proof_of_delivery`, and `exception`. Pending proof already includes `in_transit`, so those dispatches are counted twice (`src/lib/notifications/nav-counts.ts`).
- Quick actions Create order and Open order verification are defined and are not in the preferred list, so they do not render (`src/features/dashboard/DashboardQuickActions.tsx`).
- Attention Pending receiving links to `/receiving`. The Receiving module card links to `/receiving?panel=verification`.
- Dispatched cartons on the pipeline is the lifetime sum of DISPATCH `stock_transactions.quantity`. It has no date filter.

---

## 6. Metrics available for the owner

| Metric | Source | Day | Godown | Route | Shop | Item | Staff | Readiness |
|---|---|---|---|---|---|---|---|---|
| Sales value | `invoice_notes.grand_total`, `invoice_note_lines.line_amount` | Yes, `as_of_date` / `reviewed_at` / dispatch confirmed | `branch_id` | Via shop route membership | `shop_id` | `product_id` | Order `created_by` or shop salesperson assignment | Needs a new query. Overview does not show it |
| Delivered sales | Fully delivered dispatches plus invoice or priced delivered cases | `delivered_at` | Dispatch `branch_id` | Delivery note route | Shop | Outcome lines | Driver assignment | Needs a new query |
| Collections | `shop_payment_receipts.amount` | `received_on` | Not stored on the receipt | Via shop route | `shop_id` | No | `posted_by` | Needs a new query |
| Outstanding | Collection `yet_to_collect` / shop tab | As of now, not a daily snapshot table | No | Via shop | Shop | No | Salesperson assignment | Needs a new query. Snapshot function exists per shop |
| Profit margin | Selling `line_amount` minus cost from `stock_receipt_lines.buying_price_per_piece` or `price_per_case` | Possible from invoice and receipt dates | Possible via dispatch branch | Via shop | Shop | Product | Not direct | Needs a new query. No stored margin. Product master has no cost price |
| Orders | `orders`, `order_lines.requested_cases` | `created_at`, `submitted_at`, `verified_at` | `branch_id` | Via shop | `shop_id` | Product | `created_by` | Available now for counts. Cases and rupees need a new query |
| Deliveries | `stock_dispatch_requests.status`, outcome lines | `delivered_at` | `branch_id` | Via delivery note | Via order shop | Product | Assigned driver | Available now as snapshot counts. Value needs a new query |
| Stock on hand | `stock_balances.quantity` | Snapshot only | Via crate → zone → branch | No | No | Product | No | Available now |
| Reserved stock | Active `stock_reservations.reserved_cases` | Snapshot | `branch_id` | No | No | Product | No | Available now |
| Available stock | `picking_available_cases` | Snapshot | Yes | No | No | Lot and product | No | Available now when dual-write is on |
| Expiry | `stock_lots.expiry_date`, lot balances | `expiry_date` | Lot `branch_id` | No | No | Product | No | Needs a new query for an owner expiry card. Lot report exists |
| Damage | `damage_report_lines.quantity_cases`, holds | `created_at`, `verified_at` | `godown_id` | No | `shop_id` when set | Product | Reporter | Available now as queue counts. Cases need a new query |
| Vehicles | `vehicles`, route-day crew | Crew by `delivery_date` | `branch_id` | Route day | No | No | Driver | Needs a new query. No overview vehicle card |
| Attendance | Punches, daily summary, mercy rules | IST `work_date` | Employee branch | No | No | No | Employee | Needs a new query. ALM Dash already has staff KPIs |
| Commission | `commission_batta_entries` | `occurred_on` | No | Via shop | Party/shop name on the entry | No | Employee | Needs a new query. Monthly screen exists |
| Batta | Batta entries and extra batta | `occurred_on`, `paid_on` | No | Route band on shop rule | Shop | No | Employee | Needs a new query |
| Salary | `payroll_runs` totals and run lines | Period `year_month` | Run `branch_id` | No | No | No | Employee lines | Needs a new query. Totals exist on the run. Individual salaries should stay off an owner chart unless the owner asks |
| Expenses | Petty cash, ticket approved amounts, recurring payments | Entry and payment dates | Cost branch / ticket branch | No | No | No | Creator | Needs a new query. No combined expense table |

---

## 7. Data check

Read-only `SELECT` queries against the linked project. Timestamps are as returned by the database (UTC offset on the values). Counts are row counts, not rupee totals.

| Table | Rows | Earliest | Latest | Date column used |
|---|---:|---|---|---|
| orders | 19 | 2026-10-30 13:11:49+00 | 2026-12-29 13:02:23+00 | created_at |
| order_lines | 25 | 2026-10-30 13:11:49+00 | 2026-12-29 13:02:23+00 | created_at |
| invoice_notes | 9 | 2026-11-02 10:10:38+00 | 2026-12-29 13:05:48+00 | created_at |
| shop_payment_receipts | 3 | 2026-12-22 08:11:58+00 | 2026-12-22 11:31:49+00 | posted_at |
| shop_financial_events | 9 | 2026-11-25 07:41:47+00 | 2026-12-29 13:06:28+00 | posted_at |
| stock_dispatch_requests | 12 | 2026-11-02 09:14:24+00 | 2026-12-29 13:05:14+00 | created_at |
| delivery_notes | 14 | 2026-11-02 08:13:19+00 | 2026-12-29 13:03:15+00 | created_at |
| delivery_runs | 5 | 2026-12-18 14:02:38+00 | 2026-12-29 13:03:33+00 | created_at |
| stock_receipts | 17 | 2026-11-02 11:49:50+00 | 2026-12-29 13:25:18+00 | created_at |
| stock_receipt_lines | 19 | Not found | Not found | no date column |
| stock_balances | 23 | Not found | Not found | snapshot, no date |
| stock_ledger | 50 | 2026-11-02 06:26:29+00 | 2026-12-29 13:48:06+00 | posted_at |
| stock_lots | 21 | 2026-11-02 06:26:29+00 | 2026-12-29 13:48:06+00 | created_at |
| stock_lot_balances | 28 | Not found | Not found | no created_at |
| stock_picking_requests | 12 | 2026-11-02 08:37:12+00 | 2026-12-29 13:05:09+00 | created_at |
| stock_reservations | 15 | 2026-11-02 08:37:12+00 | 2026-12-29 13:05:09+00 | created_at |
| order_shipments | 1 | 2026-11-02 08:50:52+00 | 2026-11-02 08:50:52+00 | created_at |
| damage_reports | 19 | 2026-11-02 12:47:28+00 | 2026-12-29 13:47:16+00 | created_at |
| stock_verifications | 9 | 2026-11-05 05:50:33+00 | 2026-12-29 13:31:43+00 | created_at |
| stock_adjustment_requests | 0 | none | none | created_at |
| stock_delivery_returns | 0 | none | none | created_at |
| invoice_credit_adjustments | 0 | none | none | created_at |
| shop_return_debit_notes | 0 | none | none | created_at |
| attendance_punches | 2794 | 2026-12-01 02:44:36+00 | 2026-12-30 12:56:37+00 | punched_at |
| delivery_attendance_marks | 0 | none | none | captured_at |
| leave_applications | 1 | 2026-12-23 11:25:50+00 | 2026-12-23 11:25:50+00 | created_at |
| leave_balances | 54 | Not found | Not found | year only |
| holidays | 1 | 2026-12-25 | 2026-12-25 | starts_on / ends_on |
| payroll_runs | 1 | 2026-12-19 07:17:07+00 | 2026-12-19 07:17:07+00 | created_at |
| payroll_run_lines | 48 | Not found | Not found | no date column |
| commission_batta_entries | 121 | 2026-12-30 07:59:31+00 | 2026-12-30 07:59:31+00 | created_at |
| sales_commission_ledger | 0 | none | none | credited_at |
| petty_cash_entries | 3 | 2026-12-12 09:56:02+00 | 2026-12-15 13:14:49+00 | created_at |
| pc_tickets | 2 | 2026-12-21 09:58:45+00 | 2026-12-24 07:08:51+00 | created_at |
| recurring_costs | 1 | 2026-12-17 07:28:40+00 | 2026-12-17 07:28:40+00 | created_at |
| vehicles | 11 | 2026-10-30 09:11:53+00 | 2026-10-30 09:11:53+00 | created_at |
| shops | 1007 | 2026-10-30 11:04:05+00 | 2026-12-03 12:41:01+00 | created_at |
| products | 108 | 2026-10-30 08:30:33+00 | 2026-11-09 12:15:01+00 | created_at |
| product_selling_prices | 17 | 2026-11-02 10:09:33+00 | 2026-12-27 15:21:16+00 | created_at |
| employees | 53 | 2026-11-13 08:40:15+00 | 2026-12-23 08:56:06+00 | created_at |
| branches | 7 | 2026-10-30 08:20:25+00 | 2026-10-30 08:20:25+00 | created_at |
| inbound_emails | 1 | 2026-12-02 06:57:44+00 | 2026-12-02 06:57:44+00 | received_at |
| po_documents | 1 | 2026-12-19 08:37:59+00 | 2026-12-19 08:37:59+00 | created_at |
| helpdesk_requests | 1 | 2026-12-29 14:13:58+00 | 2026-12-29 14:13:58+00 | created_at |

---

## 8. Design system

| Token | Value | File |
|---|---|---|
| Font | Plus Jakarta Sans 400/500/600/700 | `src/index.css` |
| Navy | `#0e1c33` | `src/index.css` `--color-navy` and `--sidebar` token |
| Visible sidebar | Gradient `#3aa4ea` to `#04326c` | `src/index.css` `.sidebar-shell` |
| Theme colour | `#011b56` | `index.html`, `vite.config.ts` PWA manifest |
| Overview chart bars | `#2f6fe0`, selected `#1e3a5f` | `src/features/dashboard/InventoryDistributionChart.tsx` |
| Brand | `#2f6fe0` | `src/index.css` `--color-brand` |
| Page background | `oklch(0.975 0.006 255)` | `src/index.css` |
| Radius | `0.625rem` | `src/index.css` |
| Success | `#047857` on `#ecfdf5` | `src/index.css` |
| Info | `#1d4ed8` on `#eff6ff` | `src/index.css` |
| Warning | `#b45309` on `#fffbeb` | `src/index.css` |
| Danger | `#b91c1c` on `#fef2f2` | `src/index.css` |
| Quarantine | `#c2410c` on `#fff7ed` | `src/index.css` |
| Chart colours | grayscale oklch tokens `--chart-1` to `--chart-5` | `src/index.css` |

Overview cards: white, `rounded-2xl`, `ring-1 ring-slate-200/80`, padding `p-4`. KPI grid: `gap-3`, 2 columns from `sm`, 3 from `lg`, 6 from `xl` (`DashboardKpiGrid.tsx`).

Shared components: `src/components/shared/MetricCard.tsx`, `PageHeader.tsx`, `EmptyState.tsx`, `StatusBadge.tsx`, `DataTable.tsx`, `RecordTable.tsx`, `FilterBar.tsx`, `CountBadge.tsx`, `AppModal.tsx`, `SegmentedTabs.tsx`, `ModulePage.tsx`, `LoadingState.tsx`. Overview uses `DashboardKpiCard`, not `MetricCard`. UI primitives: `src/components/ui/` (button, card, dialog, sheet, table, input, badge, and others). shadcn style is `radix-nova` with base colour `neutral` (`components.json`).

Dashboard card: `src/features/dashboard/DashboardKpiCard.tsx`. Missing values show an em dash, not zero.

Shell: `src/app/layouts/AppShell.tsx`. Desktop sidebar `src/components/layout/AppSidebar.tsx` is `17.25rem` expanded and `4.75rem` collapsed. Mobile: bottom bar with Overview, Orders, Delivery notes, and a menu sheet (`src/components/layout/MobileNav.tsx`). Top bar menu button is `md:hidden` (`TopBar.tsx`). Main padding leaves room for the bottom bar. Print styles hide the chrome. A `.dark` token block exists in `src/index.css`. A control that adds the `dark` class was **Not found**.

---

## 9. Gaps

### Unfinished or partial

- Overview is an operations queue board. It has no owner money charts.
- Packing, stock adjustments, refill, recurring costs, sales commission, daily register, profile, leave audit, PO intake, and help manual are off the sidebar or hidden.
- Short shipment UI flag is false.
- Statutory tax-invoice issuance stays disabled. Invoice notes carry a non-tax watermark. Help text says the official number comes from Tally.
- Credit adjustments and debit notes have screens and zero live rows.
- Sales commission ledger has zero live rows. Commission & Batta has 121 calculated lines from one sync timestamp.
- Delivery attendance marks count is 0 at query time.
- Help manual still says Godown Manager after that role was removed from the assignable catalog.
- `SHORT_SHIPMENT_OPERATIONAL` and the old workflow note that verify does not check credit or overdue.
- GST setup migration `20261229090000_gst_setup.sql` is present locally and is not in recorded migration history. `products.hsn_sac_code` is present live. The Tally reference table and Tally functions from `20261227090000_tally_invoice_reference.sql` were **Not found** live, and that version is also absent from recorded history.
- Help desk and delivery-attendance tables exist live, while versions `20261229200000`, `20261230013000`, `20261230014500`, and `20261230020000` are absent from recorded migration history.
- Uncommitted Godowns visibility is in the working tree and is not committed.
- `tests/unit/accounts-verification.test.ts` expects `/deliveries` for an Accounts fixture that does not have delivery-note permissions. That failure was already present relative to the Godowns change.
- Profit margin is not calculated anywhere found.
- LOP on payroll is a stored line amount. Automatic attendance-to-payroll LOP was **Not found**.
- Live commission apply does not copy batta onto payroll lines. Payroll compute still adds the stored `batta` column. Live payroll lines with a non-zero batta: 0.
- Packing TypeScript and the board use `pending_allocation`. The live packing-request status check does not include that value. It is a queue label for verified orders.
- ALM Overview `On leave` stays `0` because `buildOverviewKpis` sets `onLeave: 0` and `AlmHubPage.tsx` does not overwrite it. Half LOP and LOP are recalculated on that page.
- Collection board Delivered amount skips shops whose delivered amount is unavailable. Yet to collect still adds those shops.
- Order detail `Outstanding` is case quantity, not rupees.
- Leave status `cancelled` is allowed. A cancel control was **Not found**.
- ALM Overview trend series keep `leave` and `lop` at `0` (`src/lib/attendance/overview.ts`).
- Extra batta can be listed and recorded through API helpers. No screen calls them.
- Payroll audit needs `payroll.audit`. Its action filter omits verify and reject.
- `payroll_activate_policy` is in `src/lib/payroll/api.ts`. A screen that calls it was **Not found**.
- Ticket statuses include `expense_pending` and `financial_verification_pending`. No purchasing screen uses those status strings.
- Allocate currently sends reserved cases to dispatch and skips packing counts. The help manual still describes packing counts.
- Lot stock page copy says cutover is inactive while both live lot flags are true.
- Debit-note cancel, delivery-note void, and damage-report cancel have no frontend caller found.

### Sample or hardcoded data

- No sample order or sample dashboard counts were found on Overview. Unauthorized values are hidden.
- Login figures route exists only in development.
- Commission default rates are coded as fallbacks in settings defaults; live settings were queried separately.
- Attendance default shift and mercy defaults are coded in `src/lib/attendance/rules.ts` and `mercy-rules.ts`.
- Help manual and navigation descriptions are product copy, not live figures.
- `src/lib/invoices/bill-sheet.ts` comments about "sample bills". That is print-template copy. Sample operational rows on Overview were **Not found**.
- `AGENTS.md` still says Phase 1 must not add live dashboard figures. Current Overview loads live RPCs.
- `docs/m4-operational-intelligence.md` says M4 is not deployed and lists no charts library. Live Overview uses `get_operations_dashboard` and Recharts.
- `src/app/navigation.ts` still comments that leave approvals stay limited until that chain ships. `/alm/leave` is a working leave screen.
- `src/lib/leave/rules.ts` still calls Admin leave-approvals nav a placeholder.

### Questions only the owner can answer

- Should the owner dashboard use IST days, matching attendance and commission, or keep the current UTC period window?
- Is sales value the reviewed invoice total, the delivered collection amount, or the Tally invoice?
- Should outstanding be the Collection tab (`yet_to_collect`) or the shop ledger including unposted delivered amounts?
- Which cost should profit use: latest receipt buying price, receipt price per case, or another cost the owner records outside this app?
- Should margin be shown before or after damage, returns, commission, and batta?
- Which godowns, routes, shops, and staff belong on the first owner screen?
- Should payroll totals appear, given individual salaries must stay restricted?
- Should expenses combine petty cash, procurement, and recurring costs?
- Should Packing return to the sidebar before Overview links to `/picking`?
- Is the named field-leave approver still the correct leave owner for field designations?

### Cross-check

Compared with `src/app/navigation.ts`, `src/app/router.tsx`, and `supabase/migrations`:

- Every visible sidebar path has a route.
- Every live public table and both attendance views appear in section 3 (180 objects).
- A second pass compared all 65 `to` paths in `src/app/navigation.ts` and all 147 `path` values in `src/app/router.tsx` with this report. None were missing.
- The live column catalog lists all 180 public tables and views returned by `information_schema`.
- Live SELECT policies were added for tables that have one. Tables with row security and no SELECT policy are named in section 3.

### Addendum after the Overview and ALM source check

These points were confirmed in source after the first draft.

Overview:

- Period chips are `Today (UTC)`, `Last 7 days (UTC)`, and `Last 30 days (UTC)` (`src/features/dashboard/use-dashboard-period.ts`). From 00:00 to 05:29 IST, UTC today is still the previous IST calendar day. The refresh clock is IST.
- `Verified orders` counts `orders.status = 'verified'`. `src/lib/picking/rules.ts` and `src/lib/dispatch/rules.ts` say order status stays verified until cancel, so the card includes orders already packing, dispatched, or delivered. The card links to `/orders/verification`.
- Dispatch `delivered` requires `stock_consumed`. The driver-only `deliveries.delivered` count does not (`supabase/migrations/20261023200000_operational_intelligence.sql`).
- `picking.exception_rows` counts every `stock_picking_exceptions` row on authorized packing requests. There is no open-status filter.
- `Missing expiry policy` counts products with null `expiry_policy` and is not filtered by godown.
- Pending exceptional damage counts exceptional requests in `requested` or `approved` (`supabase/migrations/20261223120000_accounts_verify_inbound_damage.sql`). Quarantined cases are a subset of active or transferred holds, so the same cases can appear in both attention rows.
- Sidebar `/delivery-runs` badge adds `in_transit`, `pending_proof_of_delivery`, and `exception`. Pending proof already includes `in_transit`, so those dispatches are counted twice (`src/lib/notifications/nav-counts.ts`).
- Quick actions Create order and Open order verification are defined in `metric-map.ts` and are not in the preferred list, so they do not render.
- `GodownPerformanceCards.tsx` and `DashboardFilters.tsx` are not imported by Overview.
- Attention Pending receiving links to `/receiving`. The Receiving module card links to `/receiving?panel=verification`.
- Dispatched cartons on the pipeline is the lifetime sum of DISPATCH `stock_transactions.quantity`, not a period count.

Money and attendance:

- Invoice prepare sets `tax_amount = 0` and `grand_total` to the sum of line amounts (`supabase/migrations/20261219040000_invoice_missing_selling_price.sql`).
- If no invoice total exists, delivered pricing uses `round(delivered_cases * billed_units_per_case * unit_price, 2)` and the IST date of delivery (`supabase/migrations/20261222133000_shop_collections.sql`).
- Collection board Delivered amount skips shops whose delivered amount is unavailable. Yet to collect still adds those shops (`src/features/collections/CollectionsPage.tsx`).
- Order detail `Outstanding` is `outstanding_cases`, not a rupee balance (`src/features/orders/OrderDetailPage.tsx`).
- Lot report expiry buckets use the UTC date (`supabase/migrations/20261023200000_operational_intelligence.sql`).
- Default shift is 08:30–17:30. A valid out starts 60 minutes before shift end (`src/lib/attendance/rules.ts`).
- ALM Overview overwrites Half LOP and LOP after `buildOverviewKpis`. `onLeave` stays the helper value `0` (`src/features/alm/AlmHubPage.tsx`, `src/lib/attendance/overview.ts`). The trend caption still says Leave/LOP stay at zero until those modules ship.
- `commission_batta_write_payroll` writes sales, collection, delivery, and overtime payable amounts onto the payroll line. It does not write batta (`supabase/migrations/20261222183000_commission_batta_tabs.sql`).
- Leave status includes `cancelled` in the table check and on Leave audit. A cancel action in `src/lib/leave/api.ts` was **Not found**.

Design:

- Visible sidebar uses `.sidebar-shell` gradient `#3aa4ea` to `#04326c` (`src/index.css`). Overview chart bars are `#2f6fe0`, selected `#1e3a5f`.
- `index.html` and the PWA manifest theme colour are `#011b56`.
- Top bar notifications always say `No notifications right now.` (`src/components/layout/TopBar.tsx`).
- Payroll `Payroll is not available yet` is the query-error empty state, not a blank route (`src/features/payroll/PayrollHomePage.tsx`).
- `ModulePage.tsx` can say a module is not available yet. The router does not import it.
- The verified Overview, batta, leave, and design points above were also written into sections 2, 4, 5, 8, and 9.
- Modules named in the request and found: orders, email inbox, collection, dispatch, delivery runs, invoice notes, credit adjustments, debit notes, delivery notes, delivery plan, damage, receiving, stock, stock verification, vehicles, commission, batta, attendance, payroll, petty cash. A separate Expenses module was **Not found**; spend is under Purchasing & Cost.

Full route list from `src/app/router.tsx`:

- `/login`, `/dev/login-figures` (development only), `/terms`, `/privacy`
- `/` Overview
- `/orders`, `/orders/verification`, `/orders/verification/:orderId`, `/orders/new`, `/orders/:orderId/edit`, `/orders/:orderId`
- `/collections`, `/collections/:shopId`
- `/picking`, `/picking/exceptions`, `/picking/allocate/:orderId`, `/picking/:requestId`
- `/dispatch`, `/dispatch/prepare/:orderId`, `/dispatch/:dispatchId`
- `/delivery-runs`
- `/invoices/day`, `/invoices`, `/invoices/:noteId`, `/invoices/:noteId/preview`
- `/credit-adjustments`, `/credit-adjustments/:adjustmentId`
- `/debit-notes`, `/debit-notes/:debitNoteId`
- `/deliveries`, `/deliveries/day`, `/deliveries/new`, `/deliveries/:noteId/print`, `/deliveries/:noteId`
- `/delivery-plan`, `/delivery-plan/runs/:runId`
- `/damage`, `/damage/reports`, `/damage/quarantine`, `/damage/verification`, `/damage/exceptional`, `/damage/new`, `/damage/:reportId/edit`, `/damage/:reportId`
- `/receiving`, `/receiving/box`, `/receiving/verification`, `/receiving/verification/:receiptId`, `/receiving/new`, `/receiving/:receiptId`
- `/stock-verification`, `/stock-verification/new`, `/stock-verification/:verificationId`
- `/stock-lot-reconciliation`, `/stock-lot-reconciliation/new`, `/stock-lot-reconciliation/:sessionId`
- `/stock-adjustments`, `/stock-adjustments/new`, `/stock-adjustments/:requestId`
- `/refill`, `/refill/new`, `/refill/:requestId/edit`, `/refill/:requestId`
- `/purchasing`, `/purchasing/tickets`, `/purchasing/tickets/new`, `/purchasing/tickets/:ticketId/edit`, `/purchasing/tickets/:ticketId`, `/purchasing/approvals`, `/purchasing/petty-cash`, `/purchasing/recurring`
- `/payroll`, `/payroll/approval`, `/payroll/runs`, `/payroll/runs/:runId`, `/payroll/employees`, `/payroll/employees/:employeeId`, `/payroll/queries`, `/payroll/audit`
- `/commission-batta`, `/commission-batta/config`
- `/inventory`, `/inventory/opening`, `/inventory/transfers`, `/inventory/history`, `/inventory/lots`
- `/masters`, `/masters/products`, `/masters/categories`, `/masters/suppliers`, `/masters/shops`, `/masters/routes`, `/masters/shops/:shopId`, `/masters/locations`, `/masters/prices`, `/masters/vehicles`
- `/reports`, `/reports/inventory`, `/reports/lots`, `/reports/movements`, `/reports/orders-picking`, `/reports/dispatch`, `/reports/exceptions`, `/reports/refill`
- `/sales-intelligence`, `/sales-commission`, `/sales-intelligence/salesperson`, `/sales-intelligence/sku`, `/sales-intelligence/routes`, `/sales-intelligence/shops`, `/sales-intelligence/shop-sku`
- `/emails`, `/emails/:emailId`, `/po-intake`, `/po-intake/:documentId`
- `/settings`, `/help`, `/guide`, `/guide/:topicId`, `/statutory`
- `/alm`, `/alm/punch-attendance`, `/alm/daily-register`, `/alm/profile`, `/alm/leave`, `/alm/leave-approvals`, `/alm/leave-audit`, `/alm/holidays`, `/alm/staff-calendar`, `/alm/attendance-verification`, `/alm/dash`, `/alm/corrections`, `/alm/config`
- `/employees`, `/employees/new`, `/employees/:employeeId`, `/employees/:employeeId/edit`
- `/godowns`, `/godowns/:godownId/zones`, `/godowns/:godownId/zones/planned/:zoneKey`, `/godowns/:godownId/zones/planned/:zoneKey/crates/:slot`, `/godowns/:godownId/zones/:zoneId/crates/preview/:slot`, `/godowns/:godownId/zones/:zoneId/crates`, `/godowns/:godownId/zones/:zoneId/crates/:crateId`
- `/branches` redirects to `/godowns`
- `/users-roles`, `/audit`, `*` not found

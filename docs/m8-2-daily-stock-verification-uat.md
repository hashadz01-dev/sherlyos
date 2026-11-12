# M8.2 Daily Stock Verification — Manual UAT pack

Local Store Keeper–first workflow. Closing a count does **not** post inventory. Adjustments stay on `/stock-adjustments`.

**References:** `docs/references/Daily_Stock_Verification_UI Layout(1).xlsx`, `docs/references/Daily_Stock_Verification_User_Manual(1).docx`

**Do not** claim business UAT passed until real users execute and approve these scenarios.

## Roles

| Role | Account example | Expected |
|---|---|---|
| Store Keeper | `teststorekeeper@gmail.com` | Start, count, recount, evidence, submit |
| Godown Manager | `testgodownmanager@gmail.com` | Pending review, return with remarks, close; may also count and close own submission |
| Godown Manager own count | — | GM submits then closes the same report (no second manager required). SK still cannot close. |

## Migration (local only)

Apply locally when ready: `supabase/migrations/20261112140000_dsv_store_keeper_first_workflow.sql`  
Do **not** apply to the owner cloud database as part of this milestone.

## Scenarios

### UAT-01 — Matching count

1. SK starts verification on an assigned godown; select zones/crates.
2. Enter physical = system for every line; attach photo; submit.
3. GM opens Pending reviews → Close as **matched**.

Expected: Closed matched; no adjustment; balances unchanged.

### UAT-02 — Confirmed shortage

System 50, physical 48, recount 48, reason e.g. Unrecorded Damage → SK submit → GM close as variance/correction requested → optional adjustment on `/stock-adjustments`.

Expected: Short 2 recorded; stock unchanged until authorized post.

### UAT-03 — Confirmed excess

System 10, physical 11, recount 11 → same as UAT-02 with excess.

### UAT-04 — Recount resolves difference

System 48, physical 47, recount 48 → submit → GM close matched.

Expected: No adjustment required.

### UAT-05 — Manager rejects / returns

GM returns submitted report with mandatory remarks and selected lines → SK sees Returned queue + note → recount → resubmit → GM closes.

### UAT-06 — Adjustment rejected

After variance close, create adjustment and reject it.

Expected: No inventory change; rejection retained.

### UAT-07 — Scope is selected crates

Start with a subset of godown crates (no separate planned-target field). Planned crates equals selected crates; scope kind is full for that selection. Completion uses checked / planned for that session.

### UAT-08 — Surplus Godown

Use Godown 7 / reserved surplus site if present. Same start/recount/close controls.

### UAT-09 — Unauthorized approval / GM own close

SK attempts close via UI and direct `close_stock_verification` RPC → Denied.

GM counts, submits, then closes the same report → Allowed (Completed).

### UAT-10 — Duplicate correction post

Post an approved adjustment twice.

Expected: Second post denied; inventory changes once.

## Safety checklist

- [ ] No owner-DB migration applied for this milestone
- [ ] No Git commit/push/deploy performed by the agent
- [ ] Lot cutover / damage hold / short-ship / GST flags unchanged
- [ ] Closing verification leaves `stock_balances` unchanged

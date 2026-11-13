# M2 addendum — FEFO single-lot cover overwrite

Migration: `supabase/migrations/20261113170000_fefo_single_lot_cover.sql`.

Replaces `app_private.picking_line_plan` so ATP, verify, preview, and reserve share the same rule.

## Rule

When the earliest eligible lot cannot cover the full order line alone, prefer the earliest later lot that can cover the whole quantity in one lot. Otherwise keep multi-lot FEFO/FIFO split.

## Planner fields

| Field | Meaning |
|---|---|
| `allocation_mode` | `fefo`, `fefo_split`, `single_lot_cover`, or `blocked` |
| `single_lot_cover` | true when overwrite applied |
| `skipped_head_lot` | head lot that was short |
| `cover_lot` | lot used for the full line |
| `notes` | human-readable overwrite explanation |

## UI

`PickingAllocatePage` shows an amber note when `single_lot_cover` / `notes` are present.
